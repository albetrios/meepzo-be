import type { FastifyInstance } from 'fastify';
import nock from 'nock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { metaGraphCircuit } from '@/infrastructure/resilience/circuit-breaker.js';
import { env } from '@/shared/config/env.config.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { createTestSubscription } from '@/domains/billing/__tests__/factories/subscription.factory.js';
import { CREATOR_PLAN_FEATURES } from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';
import { createTestPlan } from '@/tests/factories/plan.factory.js';
import { MetaGraphApiError } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import {
  META_INSIGHTS_PERMISSION,
  META_REQUIRED_PERMISSIONS,
} from '@/domains/app/sub-domains/channel-connection/channel-connection.constants.js';
import {
  type TestAssignedAccount,
  channelConnectCallbackPath,
  channelReconnectPath,
  connectInstagramAccountsThroughRoutes,
  mockMetaLogin,
  readStateFromLoginUrl,
} from '@/domains/app/sub-domains/channel-connection/__tests__/factories/channel-connection.factory.js';
import { channelAccountPath } from '@/domains/app/sub-domains/channel-account/__tests__/factories/channel-account.factory.js';
import {
  type InstagramTeamFixture,
  createInstagramTeam,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import {
  type InstagramInsightSnapshotReaders,
  type InstagramInsightSnapshotServices,
  runInstagramInsightSnapshotSweepJob,
  takeInstagramInsightSnapshot,
} from '@/domains/app/sub-domains/instagram-account/instagram-insight/workers/instagram-insight-snapshot.processor.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { injectAuthenticated } from '@/tests/helpers/test-http-inject.helper.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const WITH_INSIGHTS = [...META_REQUIRED_PERMISSIONS, META_INSIGHTS_PERMISSION];

let accountSequence = 0;

/** A fresh assigned Instagram account (unique per call). */
function nextAccount(): TestAssignedAccount {
  accountSequence += 1;
  const suffix = `${Date.now()}${accountSequence}`.slice(-11).padStart(11, '0');
  return { id: `17841${suffix}`, username: `insight.${suffix}` };
}

/** A Meta error of one class and code, as the client throws it. */
function metaError(errorClass: 'auth' | 'outage', code: number | null) {
  return new MetaGraphApiError({
    errorClass,
    category: 'unknown',
    httpStatus: 400,
    details: { code, subcode: null, type: null, fbtraceId: null },
    fallbackMessage: 'Instagram error',
  });
}

/** One connected account as these tests use it. */
interface SnapshotAccount {
  assigned: TestAssignedAccount;
  publicId: string;
  channelConnectionPublicId: string;
  clientBusinessId: string;
}

/** The stored permission state of one account and its connection. */
interface ScopesRow {
  scopes: string[] | null;
  scopes_read_at: Date | null;
  connection_scopes: string[];
  connection_status: string;
}

/**
 * The daily insight snapshot against the database (change-instagram-ux-polish routes-final § 2,
 * ROUTE row R2; ISC5): Meta's insights refusal recorded on the account through channel-account's
 * service (IS1) — route 153 then says reconnect (IS2) and the hourly sweep skips it (IS4) — a
 * reconnect clearing it (IS3), code 190 still breaking the account, and the catch-up of the account's
 * missed days (IS5). The services are the app container's; Meta's reads are fakes, the login nock.
 */
describe('Instagram insight snapshot — refusal and catch-up (WC-1–WC-3)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    team = await createInstagramTeam();
  });

  afterEach(async () => {
    nock.cleanAll();
    await metaGraphCircuit.reset();
  });

  function services(): InstagramInsightSnapshotServices {
    const domain = app.appDomain;
    return {
      instagramSendAccessService: domain.instagramSendAccessService,
      channelAccountService: domain.channelAccountService,
      instagramInsightService: domain.instagramInsightService,
      instagramMediaService: domain.instagramMediaService,
      automationService: domain.automationService,
    };
  }

  /** The Creator plan for the team, so one login connects two accounts. */
  async function useCreatorPlan(): Promise<void> {
    const plan = await createTestPlan({
      features: CREATOR_PLAN_FEATURES,
      priceMonthly: '29.00',
      priceYearly: '276.00',
    });
    await createTestSubscription({
      organizationId: team.organization.id,
      planId: plan.id,
      status: 'ACTIVE',
    });
  }

  /** Meta's reads: no posts, no audience, the account's numbers from `readAccountInsights`. */
  function readers(
    readAccountInsights: InstagramInsightSnapshotReaders['readAccountInsights'],
  ): InstagramInsightSnapshotReaders {
    return {
      listMedia: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
      readMediaInsights: vi.fn().mockResolvedValue({}),
      readAccountInsights,
      readAccountDemographics: vi.fn().mockResolvedValue(null),
    } as unknown as InstagramInsightSnapshotReaders;
  }

  async function connect({
    fixture = team,
    grantedPermissions = WITH_INSIGHTS,
    count = 1,
  }: {
    fixture?: InstagramTeamFixture;
    grantedPermissions?: readonly string[];
    count?: number;
  } = {}): Promise<SnapshotAccount[]> {
    const assigned = Array.from({ length: count }, () => nextAccount());
    const { channelConnectionPublicId, clientBusinessId, pick } =
      await connectInstagramAccountsThroughRoutes({
        app,
        token: fixture.ownerToken,
        accounts: assigned,
        grantedPermissions,
      });
    const results = pick.results as Array<{ channel_account: { id: string } | null }>;
    return assigned.map((account, index) => ({
      assigned: account,
      publicId: results[index]?.channel_account?.id ?? '',
      channelConnectionPublicId,
      clientBusinessId,
    }));
  }

  function take(
    account: SnapshotAccount,
    readAccountInsights: InstagramInsightSnapshotReaders['readAccountInsights'],
    fixture: InstagramTeamFixture = team,
  ) {
    return takeInstagramInsightSnapshot({
      organizationPublicId: fixture.organization.public_id,
      channelAccountPublicId: account.publicId,
      requestId: 'insight-snapshot-test',
      runInDatabaseSlot: (callback) => callback(),
      services: services(),
      readers: readers(readAccountInsights),
    });
  }

  async function scopesOf(publicId: string): Promise<ScopesRow> {
    const [row] = await operatorQuery<ScopesRow[]>`
      SELECT account.scopes, account.scopes_read_at, connection.scopes AS connection_scopes,
             account.connection_status
      FROM app.channel_accounts AS account
      JOIN app.channel_connections AS connection
        ON connection.organization_id = account.organization_id
       AND connection.id = account.channel_connection_id
      WHERE account.public_id = ${publicId}`;
    if (row === undefined) throw new Error('channel account not found');
    return row;
  }

  async function insightsFeature(publicId: string) {
    const response = await injectAuthenticated(app, {
      url: `${channelAccountPath(publicId)}/capabilities`,
      token: team.ownerToken,
    });
    expect(response.statusCode, response.body).toBe(200);
    const data = (
      response.json() as {
        data: { scopes_source: string; features: Array<Record<string, unknown>> };
      }
    ).data;
    return {
      scopesSource: data.scopes_source,
      insights: data.features.find((item) => item.feature === 'insights'),
    };
  }

  /** Routes 40 and 2 for the account's connection, Meta granting these permissions. */
  async function reconnect(
    account: SnapshotAccount,
    grantedPermissions: readonly string[],
  ): Promise<void> {
    const start = await injectAuthenticated(app, {
      method: 'POST',
      url: channelReconnectPath(account.channelConnectionPublicId),
      token: team.ownerToken,
    });
    expect(start.statusCode, start.body).toBe(200);
    const state = readStateFromLoginUrl(
      (start.json() as { data: { login_url: string } }).data.login_url,
    );
    mockMetaLogin({
      clientBusinessId: account.clientBusinessId,
      assignedAccounts: [account.assigned],
      grantedPermissions,
    });
    const callback = await injectAuthenticated(app, {
      method: 'POST',
      url: channelConnectCallbackPath(),
      token: team.ownerToken,
      payload: { code: 'AQB-insight-reconnect#_', state },
      headers: { 'x-idempotency-key': `channel-connect:${state}` },
    });
    expect(callback.statusCode, callback.body).toBe(200);
  }

  /** The organization's day `daysBack` days before its today, `YYYY-MM-DD`. */
  async function organizationDay(daysBack: number): Promise<string> {
    const [row] = await operatorQuery<{ day: string }[]>`
      SELECT ((now() AT TIME ZONE timezone)::date - ${daysBack}::int)::text AS day
      FROM tenancy.organizations WHERE id = ${team.organization.id}`;
    if (row === undefined) throw new Error('organization not found');
    return row.day;
  }

  /** That day's start in the organization's time zone, Unix seconds. */
  async function dayStartSeconds(day: string): Promise<number> {
    const [row] = await operatorQuery<{ since: number }[]>`
      SELECT extract(epoch FROM (${day}::date::timestamp AT TIME ZONE timezone))::bigint::int AS since
      FROM tenancy.organizations WHERE id = ${team.organization.id}`;
    return row?.since ?? 0;
  }

  async function storeAccountSnapshot(publicId: string, day: string, reach: number): Promise<void> {
    await operatorQuery`
      INSERT INTO app.instagram_insight_snapshots
        (public_id, organization_id, channel_account_id, subject, instagram_media_id, snapshot_date, metrics)
      SELECT ${`igis_${`a${day.replaceAll('-', '')}`.padEnd(21, '0')}`}, organization_id, id, 'account',
             NULL, ${day}::date, jsonb_build_object('reach', ${reach}::int)
      FROM app.channel_accounts WHERE public_id = ${publicId}`;
  }

  async function storedAccountDays(
    publicId: string,
  ): Promise<Array<{ day: string; reach: number }>> {
    return operatorQuery<Array<{ day: string; reach: number }>>`
      SELECT snapshot.snapshot_date::text AS day, (snapshot.metrics ->> 'reach')::int AS reach
      FROM app.instagram_insight_snapshots AS snapshot
      JOIN app.channel_accounts AS account
        ON account.organization_id = snapshot.organization_id AND account.id = snapshot.channel_account_id
      WHERE account.public_id = ${publicId} AND snapshot.subject = 'account'
      ORDER BY snapshot.snapshot_date`;
  }

  it('records the refusal once on the account and route 153 then says reconnect; a repeat changes nothing (AC-2.1)', async () => {
    const [account] = await connect();
    if (account === undefined) throw new Error('no account');
    expect((await insightsFeature(account.publicId)).insights?.is_allowed).toBe(true);

    const refused = vi.fn().mockRejectedValue(metaError('auth', 10));
    expect(await take(account, refused)).toEqual({
      outcome: 'skipped',
      reason: 'permission_not_granted',
    });

    const after = await scopesOf(account.publicId);
    expect(after.scopes).toEqual(
      after.connection_scopes.filter((scope) => scope !== META_INSIGHTS_PERMISSION),
    );
    expect(after.scopes_read_at).not.toBeNull();
    expect(after.connection_scopes).toContain(META_INSIGHTS_PERMISSION);
    expect(await insightsFeature(account.publicId)).toEqual({
      scopesSource: 'account',
      insights: {
        feature: 'insights',
        is_allowed: false,
        reason: 'permission_not_granted',
        permission: META_INSIGHTS_PERMISSION,
        plan_switch: null,
        fix: 'reconnect',
      },
    });

    // A repeat changes nothing, and the next task makes no Meta call (its feature check refuses).
    const [row] = await operatorQuery<Array<{ id: number }>>`
      SELECT id::int AS id FROM app.channel_accounts WHERE public_id = ${account.publicId}`;
    expect(
      await app.appDomain.channelAccountService.recordFeaturePermissionRefused({
        scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: team.organization.public_id }),
        organizationId: team.organization.id,
        channelAccountId: row?.id ?? 0,
        feature: 'insights',
      }),
    ).toBe(false);
    expect((await scopesOf(account.publicId)).scopes_read_at).toEqual(after.scopes_read_at);
    const again = vi.fn();
    expect(await take(account, again)).toEqual({
      outcome: 'skipped',
      reason: 'permission_not_granted',
    });
    expect(again).not.toHaveBeenCalled();
  });

  it('no longer tasks a refused account in the hourly sweep (AC-2.2)', async () => {
    await useCreatorPlan();
    const [refusedAccount, grantedAccount] = await connect({ count: 2 });
    if (refusedAccount === undefined || grantedAccount === undefined) throw new Error('no account');
    await take(refusedAccount, vi.fn().mockRejectedValue(metaError('auth', 10)));

    const enqueue = vi.fn().mockResolvedValue(undefined);
    const isSendingEnabled = env.SENDING_ENABLED;
    try {
      env.SENDING_ENABLED = true;
      expect(await runInstagramInsightSnapshotSweepJob({ enqueue })).toMatchObject({
        outcome: 'swept',
        listedCount: 1,
        addedCount: 1,
      });
    } finally {
      env.SENDING_ENABLED = isSendingEnabled;
    }
    expect(enqueue.mock.calls.map(([job]) => job.taskInput.channelAccountPublicId)).toEqual([
      grantedAccount.publicId,
    ]);
  });

  it('is cleared by a reconnect: without the permission still reconnect, with it allowed again (AC-2.3)', async () => {
    const [account] = await connect();
    if (account === undefined) throw new Error('no account');
    await take(account, vi.fn().mockRejectedValue(metaError('auth', 10)));

    await reconnect(account, META_REQUIRED_PERMISSIONS);
    expect(await scopesOf(account.publicId)).toMatchObject({
      scopes: null,
      scopes_read_at: null,
    });
    expect(await insightsFeature(account.publicId)).toMatchObject({
      scopesSource: 'connection',
      insights: { is_allowed: false, reason: 'permission_not_granted', fix: 'reconnect' },
    });

    await reconnect(account, WITH_INSIGHTS);
    expect((await scopesOf(account.publicId)).scopes).toBeNull();
    expect((await insightsFeature(account.publicId)).insights).toMatchObject({
      is_allowed: true,
      reason: null,
      fix: null,
    });
  });

  it("still breaks the whole account on code 190 and leaves another organization's account untouched (AC-2.4)", async () => {
    const otherTeam = await createInstagramTeam();
    const [other] = await connect({ fixture: otherTeam });
    await useCreatorPlan();
    const [refused, expired] = await connect({ count: 2 });
    if (other === undefined || refused === undefined || expired === undefined) {
      throw new Error('no account');
    }

    await take(refused, vi.fn().mockRejectedValue(metaError('auth', 10)));
    expect(await take(expired, vi.fn().mockRejectedValue(metaError('auth', 190)))).toEqual({
      outcome: 'broken',
    });

    expect(await scopesOf(expired.publicId)).toMatchObject({
      scopes: null,
      connection_status: 'error',
    });
    expect(await scopesOf(other.publicId)).toMatchObject({ scopes: null, scopes_read_at: null });
    expect((await scopesOf(refused.publicId)).scopes).not.toContain(META_INSIGHTS_PERMISSION);
  });

  it("fills the account's missed days after its first snapshot, within 7 ended days, once a day; an empty answer stores nothing (AC-3.1–AC-3.3)", async () => {
    const [account] = await connect();
    if (account === undefined) throw new Error('no account');
    const day = async (daysBack: number) => organizationDay(daysBack);
    // The account's first snapshot (10 days back, before the window) and one day inside it.
    await storeAccountSnapshot(account.publicId, await day(10), 10);
    await storeAccountSnapshot(account.publicId, await day(4), 40);
    const emptyDayStart = await dayStartSeconds(await day(3));
    const yesterdayStart = await dayStartSeconds(await day(1));
    const reads: number[] = [];
    const readAccountInsights = vi.fn(async ({ since }: { since: number }) => {
      reads.push(since);
      if (since === emptyDayStart) return {};
      return { reach: since === yesterdayStart ? 1 : 100 };
    }) as unknown as InstagramInsightSnapshotReaders['readAccountInsights'];

    const result = await take(account, readAccountInsights);

    expect(result).toMatchObject({
      outcome: 'taken',
      snapshotDate: await day(1),
      filledDayCount: 4,
    });
    // Yesterday, then the window's holes oldest first: 7, 6, 5, 3 (empty) and 2 days back.
    expect(reads).toEqual(
      await Promise.all([1, 7, 6, 5, 3, 2].map(async (back) => dayStartSeconds(await day(back)))),
    );
    expect(await storedAccountDays(account.publicId)).toEqual([
      { day: await day(10), reach: 10 },
      { day: await day(7), reach: 100 },
      { day: await day(6), reach: 100 },
      { day: await day(5), reach: 100 },
      { day: await day(4), reach: 40 },
      { day: await day(2), reach: 100 },
      { day: await day(1), reach: 1 },
    ]);
    const [catchUpRow] = await operatorQuery<Array<{ demographics: unknown }>>`
      SELECT demographics FROM app.instagram_insight_snapshots WHERE snapshot_date = ${await day(7)}::date`;
    expect(catchUpRow?.demographics).toBeNull();

    // The day is taken: a later task of the same day reads nothing, so a day is tried once a day.
    const later = vi.fn();
    expect(await take(account, later)).toEqual({ outcome: 'skipped', reason: 'already_taken' });
    expect(later).not.toHaveBeenCalled();

    // Route 185's chart shows the filled day; the empty one stays "no data" (absent).
    const series = await injectAuthenticated(app, {
      url: testApiPath(`/app/social/instagram/accounts/${account.publicId}/insights`),
      token: team.ownerToken,
    });
    expect(series.statusCode, series.body).toBe(200);
    const days = (
      series.json() as { data: { series: Array<{ snapshot_date: string }> } }
    ).data.series.map((point) => point.snapshot_date);
    expect(days).toContain(await day(7));
    expect(days).not.toContain(await day(3));
  });

  it('reads no past day before the account has a first snapshot (AC-3.3)', async () => {
    const [account] = await connect();
    if (account === undefined) throw new Error('no account');
    const readAccountInsights = vi.fn().mockResolvedValue({ reach: 5 });

    expect(await take(account, readAccountInsights)).toMatchObject({
      outcome: 'taken',
      filledDayCount: 0,
    });
    expect(readAccountInsights).toHaveBeenCalledTimes(1);
  });
});

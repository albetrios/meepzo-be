import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  injectAuthenticated,
  type InjectHttpResult,
} from '@/tests/helpers/test-http-inject.helper.js';
import {
  buildInstagramProfile,
  connectInstagramAccount,
  createInstagramTeam,
  createPersonalOrganizationWithInstagramCodes,
  type InstagramTeamFixture,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';

/** `GET /app/analytics/channel-accounts/{channel_account_id}` (route 182). */
function accountPath(channelAccountPublicId: string): string {
  return testApiPath(`/app/analytics/channel-accounts/${channelAccountPublicId}`);
}

/** A well-formed id no organization has. */
const UNKNOWN = '0'.repeat(21);

/**
 * Routes 182–184 — our own analytics (feat-instagram-insights routes-final § 1, ROUTE row R4) over
 * HTTP: the account's numbers per day with zero days, grouped by week; the Viewer reads; another
 * organization's account and an unknown automation or broadcast refused (404, BOLA); a bad range
 * refused (400). The database, auth and permissions are real; nothing calls Meta.
 */
describe('Instagram analytics routes (182–184)', () => {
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

  async function connectAccount(fixture: InstagramTeamFixture = team): Promise<string> {
    const connected = await connectInstagramAccount({
      app,
      token: fixture.ownerToken,
      profile: buildInstagramProfile(),
    });
    return connected.instagramAccountPublicId;
  }

  function get({ url, token = team.ownerToken }: { url: string; token?: string }) {
    return injectAuthenticated(app, { url, token });
  }

  function errorOf(response: InjectHttpResult): { reason?: string } {
    return (response.json() as { error: Record<string, never> }).error;
  }

  /** The organization's today, as the read computes it. */
  async function organizationToday(): Promise<string> {
    const [row] = await operatorQuery<{ today: string }[]>`
      SELECT (now() AT TIME ZONE timezone)::date::text AS today FROM tenancy.organizations
      WHERE id = ${team.organization.id}`;
    return row?.today ?? '';
  }

  it("reads the account's days with zeros and its week, for the Viewer too", async () => {
    const accountId = await connectAccount();
    const today = await organizationToday();
    await operatorQuery`
      INSERT INTO app.instagram_analytics_day_counts (organization_id, channel_account_id, day_date, slot, dms_sent, responses, response_seconds_total)
      SELECT organization_id, id, ${today}::date, 0, 3, 2, 120 FROM app.channel_accounts WHERE public_id = ${accountId}`;

    const days = await get({ url: `${accountPath(accountId)}?from=${today}&to=${today}` });
    expect(days.statusCode).toBe(200);
    const body = days.json() as {
      data: {
        range: { from: string; group_by: string };
        totals: Record<string, number | null>;
        series: unknown[];
      };
    };
    expect(body.data.range).toMatchObject({ from: today, group_by: 'day' });
    expect(body.data.totals).toMatchObject({
      dms_sent: 3,
      responses: 2,
      average_response_seconds: 60,
    });

    const month = await get({
      url: `${accountPath(accountId)}?group_by=month`,
      token: team.viewerToken,
    });
    expect(month.statusCode).toBe(200);
    expect((month.json() as { data: { totals: { dms_sent: number } } }).data.totals.dms_sent).toBe(
      3,
    );

    const defaultRange = await get({ url: accountPath(accountId) });
    expect((defaultRange.json() as { data: { series: unknown[] } }).data.series).toHaveLength(30);
  });

  it("answers 404 for another organization's account and an unknown automation or broadcast", async () => {
    const other = await createInstagramTeam();
    const otherAccountId = await connectAccount(other);
    const refused = await get({ url: accountPath(otherAccountId) });
    expect(refused.statusCode).toBe(404);
    expect(errorOf(refused).reason).toBe('channel_account_not_found');

    const automation = await get({ url: testApiPath(`/app/analytics/automations/aut_${UNKNOWN}`) });
    expect(automation.statusCode).toBe(404);
    expect(errorOf(automation).reason).toBe('automation_not_found');

    const broadcast = await get({ url: testApiPath(`/app/analytics/broadcasts/brc_${UNKNOWN}`) });
    expect(broadcast.statusCode).toBe(404);
    expect(errorOf(broadcast).reason).toBe('broadcast_not_found');
  });

  it('refuses a range into the future, from after to, past 13 months and an unknown group_by (400)', async () => {
    const accountId = await connectAccount();
    for (const query of [
      'to=2999-01-01',
      'from=2026-11-20&to=2026-11-19',
      'from=2020-01-01',
      'group_by=year',
    ]) {
      const response = await get({ url: `${accountPath(accountId)}?${query}` });
      expect(response.statusCode, query).toBe(400);
      const { errors } = (response.json() as { error: { errors?: unknown[] } }).error;
      expect(errors?.length ?? 0, query).toBeGreaterThan(0);
    }
  });

  /** One day-count row of the account (slot 0), as the operator. */
  async function insertDayCount({
    accountId,
    day,
    automationId = null,
    broadcastId = null,
    dmsSent,
  }: {
    accountId: string;
    day: string;
    automationId?: number | null;
    broadcastId?: number | null;
    dmsSent: number;
  }): Promise<void> {
    await operatorQuery`
      INSERT INTO app.instagram_analytics_day_counts (organization_id, channel_account_id, day_date, automation_id, broadcast_id, slot, dms_sent)
      SELECT organization_id, id, ${day}::date, ${automationId}, ${broadcastId}, 0, ${dmsSent}
      FROM app.channel_accounts WHERE public_id = ${accountId}`;
  }

  /** The account's internal id. */
  async function channelAccountIdOf(accountId: string): Promise<number> {
    const [row] = await operatorQuery<{ id: string }[]>`
      SELECT id FROM app.channel_accounts WHERE public_id = ${accountId}`;
    return Number(row?.id);
  }

  /** A draft broadcast of the account, as the operator. */
  async function insertBroadcast({
    organizationId,
    channelAccountId,
  }: {
    organizationId: number;
    channelAccountId: number;
  }): Promise<{ id: number; publicId: string }> {
    const publicId = `brc_${String(channelAccountId).padStart(21, '0')}`;
    const [row] = await operatorQuery<{ id: string }[]>`
      INSERT INTO app.broadcasts (public_id, organization_id, channel_account_id, name)
      VALUES (${publicId}, ${organizationId}, ${channelAccountId}, 'Drop')
      RETURNING id`;
    return { id: Number(row?.id), publicId };
  }

  it("keeps a revoked account's history readable (§ 1.10)", async () => {
    const accountId = await connectAccount();
    const today = await organizationToday();
    await insertDayCount({ accountId, day: today, dmsSent: 4 });
    await operatorQuery`
      UPDATE app.channel_accounts SET connection_status = 'revoked', disconnected_at = now()
      WHERE public_id = ${accountId}`;

    const response = await get({ url: `${accountPath(accountId)}?from=${today}&to=${today}` });
    expect(response.statusCode).toBe(200);
    expect(
      (response.json() as { data: { totals: { dms_sent: number } } }).data.totals.dms_sent,
    ).toBe(4);
  });

  it("reads one automation's numbers, still after it is deleted, and refuses another organization's (183)", async () => {
    const accountId = await connectAccount();
    const today = await organizationToday();
    const automation = await insertAutomation({
      organizationId: team.organization.id,
      channelAccountId: await channelAccountIdOf(accountId),
    });
    await insertDayCount({ accountId, day: today, automationId: automation.id, dmsSent: 5 });
    await insertDayCount({ accountId, day: today, dmsSent: 9 });
    const url = `${testApiPath(`/app/analytics/automations/${automation.public_id}`)}?from=${today}&to=${today}`;

    const live = await get({ url, token: team.viewerToken });
    expect(live.statusCode).toBe(200);
    expect((live.json() as { data: { totals: { dms_sent: number } } }).data.totals.dms_sent).toBe(
      5,
    );

    await operatorQuery`UPDATE app.automations SET deleted_at = now() WHERE id = ${automation.id}`;
    const deleted = await get({ url });
    expect(deleted.statusCode).toBe(200);

    const other = await createInstagramTeam();
    const otherAccountId = await connectAccount(other);
    const otherAutomation = await insertAutomation({
      organizationId: other.organization.id,
      channelAccountId: await channelAccountIdOf(otherAccountId),
    });
    const refused = await get({
      url: testApiPath(`/app/analytics/automations/${otherAutomation.public_id}`),
    });
    expect(refused.statusCode).toBe(404);
    expect(errorOf(refused).reason).toBe('automation_not_found');
  });

  it("reads one broadcast's numbers, 404 once deleted and for another organization's (184)", async () => {
    const accountId = await connectAccount();
    const today = await organizationToday();
    const broadcast = await insertBroadcast({
      organizationId: team.organization.id,
      channelAccountId: await channelAccountIdOf(accountId),
    });
    await insertDayCount({ accountId, day: today, broadcastId: broadcast.id, dmsSent: 7 });
    const url = `${testApiPath(`/app/analytics/broadcasts/${broadcast.publicId}`)}?from=${today}&to=${today}`;

    const live = await get({ url });
    expect(live.statusCode).toBe(200);
    expect((live.json() as { data: { totals: { dms_sent: number } } }).data.totals.dms_sent).toBe(
      7,
    );

    const other = await createInstagramTeam();
    const otherAccountId = await connectAccount(other);
    const otherBroadcast = await insertBroadcast({
      organizationId: other.organization.id,
      channelAccountId: await channelAccountIdOf(otherAccountId),
    });
    const refused = await get({
      url: testApiPath(`/app/analytics/broadcasts/${otherBroadcast.publicId}`),
    });
    expect(refused.statusCode).toBe(404);
    expect(errorOf(refused).reason).toBe('broadcast_not_found');

    await operatorQuery`UPDATE app.broadcasts SET deleted_at = now() WHERE id = ${broadcast.id}`;
    const deleted = await get({ url });
    expect(deleted.statusCode).toBe(404);
    expect(errorOf(deleted).reason).toBe('broadcast_not_found');
  });

  it('is team-only: a personal organization reads 404 team_organization_required', async () => {
    const personal = await createPersonalOrganizationWithInstagramCodes();
    const response = await get({
      url: accountPath(`cha_${UNKNOWN}`),
      token: personal.token,
    });
    expect(response.statusCode).toBe(404);
    expect(errorOf(response).reason).toBe('team_organization_required');
  });
});

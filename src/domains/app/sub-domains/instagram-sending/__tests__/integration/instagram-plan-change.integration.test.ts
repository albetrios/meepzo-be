import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { runGlobalRetentionWorkerJob } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { env } from '@/shared/config/env.config.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { createTestSubscription } from '@/domains/billing/__tests__/factories/subscription.factory.js';
import { organization_entitlement_overrides } from '@/domains/billing/sub-domains/entitlement/entitlement-override.schema.js';
import { plans } from '@/domains/billing/sub-domains/plan/plan.schema.js';
import {
  CREATOR_PLAN_FEATURES,
  FREE_PLAN_FEATURES,
  STUDIO_PLAN_FEATURES,
} from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';
import { subscriptions } from '@/domains/billing/sub-domains/subscription/subscription.schema.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import {
  insertAutomationBackfill,
  readAutomationBackfillRows,
} from '@/domains/app/sub-domains/automation/automation-backfill/__tests__/factories/automation-backfill.factory.js';
import { BroadcastRepository } from '@/domains/app/sub-domains/broadcast/broadcast.repository.js';
import type { SegmentConditions } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment.dto.js';
import { CHANNEL_ACCOUNT_PLAN_STOP_REASON } from '@/domains/app/sub-domains/channel-account/channel-account.constants.js';
import { createRetentionChannelAccountRepository } from '@/domains/app/sub-domains/channel-account/channel-account.repository.js';
import { insertInstagramAccount } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  type InstagramTeamFixture,
  createInstagramTeam,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import {
  insertLanes,
  readStopRows,
  setMonthCount,
} from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import type { InstagramPlanChangeTaskInput } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-plan-change.job.schema.js';
import { runInstagramPlanChangeTask } from '@/domains/app/sub-domains/instagram-sending/workers/instagram-plan-change.processor.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { createTestPlan } from '@/tests/factories/plan.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createDomainContainers, type DomainContainers } from '@/worker-containers.js';

const DAY = 24 * 60 * 60 * 1000;
type TestAccount = Awaited<ReturnType<typeof insertInstagramAccount>>;

/**
 * feat-instagram-dm-sending ROUTE row R52 — the plan change and the month wake (routes-final § 8
 * BL6, BL8, § 1B CA3, § 6 SN8, SNC7; WC-37, WC-38): the accounts' plan stops against real Postgres
 * and the app's real services, in the organization's job scope — a move down holds no account (no
 * plan caps the accounts, change-flowdm-no-limits CA3; an old job's kept accounts are ignored, IS9)
 * and turns off exactly the switches it lacks (AC-9.11, AC-8.7); an account still held by
 * `plan_downgrade` from before the deploy is released — by a plan change (AC-11.6) or the
 * 15-minute backup (release 1, change-flowdm-no-limits IS12) — and no `plan_limit` is ever
 * re-derived — the month is counted, never limited (change-flowdm-no-limits IS6); a plan that ended
 * stops every account (AC-11.8, AC-11.9) and picking a plan wakes them (AC-11.10); the month wake
 * drains a held `plan_limit` any day of the month (release 1, change-flowdm-no-limits IS6).
 */
describe('Instagram plan change (R52, WC-37, WC-38)', () => {
  let containers: DomainContainers;
  let team: InstagramTeamFixture;
  let creator: { id: number };
  let studio: { id: number };
  let accounts: TestAccount[];
  const readOnlyEnforced = env.LAPSED_PLAN_READ_ONLY_ENABLED;

  beforeAll(() => {
    containers = createDomainContainers();
  });

  afterAll(async () => {
    env.LAPSED_PLAN_READ_ONLY_ENABLED = readOnlyEnforced;
    await cleanupDatabase();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    env.LAPSED_PLAN_READ_ONLY_ENABLED = true;
    await getOperatorDatabase().update(plans).set({ is_active: false });
    await createTestPlan({
      name: `Free ${randomUUID()}`,
      priceMonthly: '0.00',
      priceYearly: '0.00',
      features: FREE_PLAN_FEATURES,
    });
    creator = await createTestPlan({
      name: `Creator ${randomUUID()}`,
      priceMonthly: '29.00',
      priceYearly: '276.00',
      features: CREATOR_PLAN_FEATURES,
    });
    studio = await createTestPlan({
      name: `Studio ${randomUUID()}`,
      priceMonthly: '79.00',
      priceYearly: '756.00',
      features: STUDIO_PLAN_FEATURES,
    });
    team = await createInstagramTeam();
    accounts = [];
    for (let index = 0; index < 3; index += 1) {
      const account = await insertInstagramAccount({ organizationId: team.organization.id });
      await insertLanes({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
      });
      accounts.push(account);
    }
  });

  function run(
    taskInput: Partial<InstagramPlanChangeTaskInput> & Pick<InstagramPlanChangeTaskInput, 'change'>,
  ) {
    const app = containers.appDomain;
    return runInstagramPlanChangeTask({
      services: {
        channelAccountService: app.channelAccountService,
        laneService: app.instagramSendLaneService,
        broadcastService: app.broadcastService,
        automationBackfillService: app.automationBackfillService,
      },
      organizationPublicId: team.organization.public_id,
      taskInput: { keptChannelAccountPublicIds: null, ...taskInput },
      runInDatabaseSlot: (callback) => callback(),
    });
  }

  async function stops(): Promise<Array<string | null>> {
    const rows = await operatorQuery<Array<{ id: string; plan_stop_reason: string | null }>>`
      SELECT id, plan_stop_reason FROM app.channel_accounts
      WHERE organization_id = ${team.organization.id} ORDER BY connected_at, id`;
    return rows.map((row) => row.plan_stop_reason);
  }

  async function setStop(account: TestAccount, reason: string | null, stoppedAt = new Date()) {
    await operatorQuery`
      UPDATE app.channel_accounts SET plan_stop_reason = ${reason},
        plan_stopped_at = ${reason === null ? null : stoppedAt}
      WHERE id = ${account.channel_account_id}`;
  }

  async function subscribe(planId: number, values: { status?: string; periodEnd?: Date } = {}) {
    const row = await createTestSubscription({
      organizationId: team.organization.id,
      planId,
      createdByUserId: team.owner.id,
    });
    const periodEnd = values.periodEnd ?? new Date(Date.now() + 20 * DAY);
    await getOperatorDatabase()
      .update(subscriptions)
      .set({
        status: values.status ?? 'ACTIVE',
        current_period_start: new Date(periodEnd.getTime() - 30 * DAY),
        current_period_end: periodEnd,
      })
      .where(eq(subscriptions.id, row.id));
    return row;
  }

  it('a move down to Free holds no account — three accounts stay live with no stop; a repeat changes nothing (change-flowdm-no-limits CA3)', async () => {
    const result = await run({ change: 'moved_down' });

    expect(result).toMatchObject({ movedCount: 0, wokenCount: 0 });
    expect(await stops()).toEqual([null, null, null]);
    expect(await readStopRows(accounts[1]?.channel_account_id ?? 0)).toEqual([]);
    await expect(run({ change: 'moved_down' })).resolves.toMatchObject({ movedCount: 0 });
  });

  it('an old job carrying kept accounts is accepted and ignored: the move down still holds no account (change-flowdm-no-limits IS9)', async () => {
    const result = await run({
      change: 'moved_down',
      keptChannelAccountPublicIds: [accounts[2]?.public_id ?? ''],
    });
    expect(result).toMatchObject({ movedCount: 0 });
    expect(await stops()).toEqual([null, null, null]);
  });

  it('a move up releases the accounts still held by plan_downgrade from before the deploy, ends their stop rows and wakes them (AC-11.6, change-flowdm-no-limits CA3)', async () => {
    for (const account of [accounts[1], accounts[2]] as TestAccount[]) {
      await setStop(account, 'plan_downgrade');
      await operatorQuery`
        INSERT INTO app.instagram_send_stops (organization_id, channel_account_id, lane, reason)
        VALUES (${team.organization.id}, ${account.channel_account_id}, 'all', 'plan_downgrade')`;
    }
    await subscribe(studio.id);

    const result = await run({ change: 'upgraded' });

    expect(result).toMatchObject({ movedCount: 2, wokenCount: 2 });
    expect(await stops()).toEqual([null, null, null]);
    const history = await readStopRows(accounts[1]?.channel_account_id ?? 0);
    expect(history[0]).toMatchObject({ reason: 'plan_downgrade' });
    expect(history[0]?.ended_at).not.toBeNull();
    await expect(run({ change: 'upgraded' })).resolves.toMatchObject({ movedCount: 0 });
  });

  it('a move up ends a held plan_limit whatever the month count — no plan_limit is re-derived (change-flowdm-no-limits IS6)', async () => {
    // 20 000 this month: far over every old month limit — the month stops nothing now (K6).
    await setMonthCount({ organizationId: team.organization.id, count: 20_000 });
    await setStop(accounts[0] as TestAccount, 'plan_limit');
    await subscribe(creator.id);

    await expect(run({ change: 'upgraded' })).resolves.toMatchObject({
      movedCount: 1,
      wokenCount: 1,
    });
    expect(await stops()).toEqual([null, null, null]);
    await expect(run({ change: 'upgraded' })).resolves.toMatchObject({ movedCount: 0 });
  });

  it('a plan that ended stops every account with plan_ended; picking a plan ends it and no plan_limit comes back, whatever the month count (AC-11.8–AC-11.10, change-flowdm-no-limits IS6)', async () => {
    const row = await subscribe(creator.id, {
      status: 'PAST_DUE',
      periodEnd: new Date(Date.now() - (env.BILLING_DUNNING_GRACE_DAYS + 1) * DAY),
    });
    await setStop(accounts[0] as TestAccount, 'plan_limit');
    await setMonthCount({ organizationId: team.organization.id, count: 999_999 });

    await run({ change: 'plan_ended' });
    expect(await stops()).toEqual(['plan_ended', 'plan_ended', 'plan_ended']);
    const lanes = await operatorQuery<Array<{ state: string }>>`
      SELECT state FROM app.instagram_send_lanes WHERE channel_account_id = ${accounts[1]?.channel_account_id ?? 0}`;
    expect(lanes.every((lane) => lane.state === 'stopped')).toBe(true);

    // The backup's look while the plan has still ended changes nothing.
    await expect(run({ change: 'backup' })).resolves.toMatchObject({ movedCount: 0 });

    await operatorQuery`
      UPDATE billing.subscriptions SET status = 'ACTIVE',
        current_period_start = now() - interval '1 day', current_period_end = now() + interval '29 days'
      WHERE id = ${row.id}`;
    const resumed = await run({ change: 'resumed' });

    // The month count stops nothing (change-flowdm-no-limits CA1): every account goes back to no stop.
    expect(await stops()).toEqual([null, null, null]);
    expect(resumed).toMatchObject({ movedCount: 3, wokenCount: 3 });
    const history = await readStopRows(accounts[1]?.channel_account_id ?? 0);
    expect(history.find((stop) => stop.reason === 'plan_ended')?.ended_at).not.toBeNull();
  });

  it('the backup finds an organization still holding plan_ended and ends it once the plan is live', async () => {
    for (const account of accounts) await setStop(account, 'plan_ended');
    const due = await runGlobalRetentionWorkerJob((databaseHandle) =>
      createRetentionChannelAccountRepository(databaseHandle).listOrganizationsHoldingPlanStop({
        reason: CHANNEL_ACCOUNT_PLAN_STOP_REASON.PLAN_ENDED,
        isMonthTurned: false,
        afterOrganizationId: 0,
        limit: 500,
      }),
    );
    expect(due.map((row) => row.organizationPublicId)).toEqual([team.organization.public_id]);

    await run({ change: 'backup' });
    // Free never ends, and no plan holds an account over a count (change-flowdm-no-limits CA3).
    expect(await stops()).toEqual([null, null, null]);
  });

  it('the backup releases an account held by plan_downgrade, ends its stop row and wakes its lanes; a second run changes nothing (change-flowdm-no-limits IS12, CA7, D27)', async () => {
    await subscribe(creator.id);
    // Held by the old account cap from before the deploy: its stop, its open stop row, its lanes stopped.
    const held = accounts[2] as TestAccount;
    await setStop(held, 'plan_downgrade');
    await operatorQuery`
      INSERT INTO app.instagram_send_stops (organization_id, channel_account_id, lane, reason)
      VALUES (${team.organization.id}, ${held.channel_account_id}, 'all', 'plan_downgrade')`;
    await operatorQuery`
      UPDATE app.instagram_send_lanes SET state = 'stopped', wait_reason = 'stop', next_run_at = NULL
      WHERE channel_account_id = ${held.channel_account_id}`;
    // The 15-minute backup's second listing (release 1 only) finds the organization.
    const listDowngradeHolders = () =>
      runGlobalRetentionWorkerJob((databaseHandle) =>
        createRetentionChannelAccountRepository(databaseHandle).listOrganizationsHoldingPlanStop({
          reason: CHANNEL_ACCOUNT_PLAN_STOP_REASON.PLAN_DOWNGRADE,
          isMonthTurned: false,
          afterOrganizationId: 0,
          limit: 500,
        }),
      );
    expect((await listDowngradeHolders()).map((row) => row.organizationPublicId)).toEqual([
      team.organization.public_id,
    ]);

    await expect(run({ change: 'backup' })).resolves.toMatchObject({
      movedCount: 1,
      wokenCount: 1,
    });

    expect(await stops()).toEqual([null, null, null]);
    const history = await readStopRows(held.channel_account_id);
    expect(history[0]).toMatchObject({ reason: 'plan_downgrade' });
    expect(history[0]?.ended_at).not.toBeNull();
    const lanes = await operatorQuery<Array<{ state: string }>>`
      SELECT state FROM app.instagram_send_lanes WHERE channel_account_id = ${held.channel_account_id}`;
    expect(lanes).toHaveLength(4);
    expect(lanes.every((lane) => lane.state !== 'stopped')).toBe(true);

    // Nothing is left for the next backup, and a second run changes nothing.
    expect(await listDowngradeHolders()).toEqual([]);
    await expect(run({ change: 'backup' })).resolves.toMatchObject({
      movedCount: 0,
      wokenCount: 0,
    });
  });

  it('a held `plan_limit` ends at the next wake run, any day of the month, and the lanes wake (change-flowdm-no-limits IS6)', async () => {
    await subscribe(studio.id);
    // Stopped this month: release 1's wake run drains it whatever the day (isMonthTurned false).
    for (const account of accounts) await setStop(account, 'plan_limit');
    await operatorQuery`
      UPDATE app.instagram_send_lanes SET state = 'stopped', wait_reason = 'stop', next_run_at = NULL
      WHERE organization_id = ${team.organization.id} AND lane IN ('slow', 'fast', 'broadcast')`;

    const due = await runGlobalRetentionWorkerJob((databaseHandle) =>
      createRetentionChannelAccountRepository(databaseHandle).listOrganizationsHoldingPlanStop({
        reason: CHANNEL_ACCOUNT_PLAN_STOP_REASON.PLAN_LIMIT,
        isMonthTurned: false,
        afterOrganizationId: 0,
        limit: 500,
      }),
    );
    expect(due.map((row) => row.organizationPublicId)).toEqual([team.organization.public_id]);

    const woken = await run({ change: 'month_wake' });
    expect(woken).toMatchObject({ movedCount: 3, wokenCount: 3 });
    expect(await stops()).toEqual([null, null, null]);
    const lanes = await operatorQuery<Array<{ state: string }>>`
      SELECT state FROM app.instagram_send_lanes WHERE organization_id = ${team.organization.id}`;
    expect(lanes).toHaveLength(12);
    expect(lanes.every((lane) => lane.state !== 'stopped')).toBe(true);
    await expect(run({ change: 'month_wake' })).resolves.toMatchObject({ movedCount: 0 });
  });

  /** A scheduled broadcast, a draft and an unfinished past-comments read on the first account. */
  async function insertBroadcastsAndRead(): Promise<{
    scheduledId: number;
    draftId: number;
    automationId: number;
    backfillId: number;
  }> {
    const account = accounts[0] as TestAccount;
    const automation = await insertAutomation({
      organizationId: team.organization.id,
      channelAccountId: account.channel_account_id,
    } as Parameters<typeof insertAutomation>[0]);
    const backfill = await insertAutomationBackfill({
      organizationId: team.organization.id,
      channelAccountId: account.channel_account_id,
      automationId: automation.id,
    });
    const conditions: SegmentConditions = {
      op: 'and',
      items: [{ field: 'tags', match: 'any', values: ['vip'] }],
    };
    const [scheduledId, draftId] = await withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: team.organization.public_id }),
      callback: async (databaseHandle) => {
        const repository = new BroadcastRepository(databaseHandle as RequestScopedPostgresDatabase);
        const insert = (name: string) =>
          repository.insert({
            organizationId: team.organization.id,
            channelAccount: { id: account.channel_account_id, channel: 'instagram' },
            name,
            values: { conditions, messages: [{ kind: 'text', wait_minutes: 0, text: 'Hello' }] },
            createdByUserId: null,
          });
        const scheduled = await insert('Spring drop');
        const draft = await insert('Draft');
        await repository.markSent({
          organizationId: team.organization.id,
          broadcastId: scheduled.id,
          values: {
            status: 'scheduled',
            mode: 'scheduled',
            conditions,
            scheduledAt: new Date(Date.now() + DAY),
            endsAt: null,
            isStarted: false,
          },
          updatedByUserId: null,
        });
        return [scheduled.id, draft.id];
      },
    });
    return { scheduledId, draftId, automationId: automation.id, backfillId: backfill.id };
  }

  /** The organization's broadcasts' status and cancel reason, by id. */
  async function readBroadcasts(): Promise<
    Array<{ id: string; status: string; cancel_reason: string | null }>
  > {
    return operatorQuery<Array<{ id: string; status: string; cancel_reason: string | null }>>`
      SELECT id, status, cancel_reason FROM app.broadcasts WHERE organization_id = ${team.organization.id} ORDER BY id`;
  }

  it('a move down turns off exactly the lost switches: on Free broadcasts and past-comments reads stay (change-plan-gates P13, change-flowdm-no-limits PL1)', async () => {
    const { scheduledId, draftId, automationId, backfillId } = await insertBroadcastsAndRead();

    const result = await run({ change: 'moved_down' });

    expect(result).toMatchObject({ cancelledBroadcastCount: 0, failedBackfillCount: 0 });
    const broadcasts = await readBroadcasts();
    expect(broadcasts.find((row) => Number(row.id) === scheduledId)).toMatchObject({
      status: 'scheduled',
      cancel_reason: null,
    });
    expect(broadcasts.find((row) => Number(row.id) === draftId)?.status).toBe('draft');
    const [read] = await readAutomationBackfillRows(automationId);
    expect(read).toMatchObject({ id: backfillId, status: 'queued', fail_reason: null });
  });

  it('a move down with the broadcasts switch off (an override, P19) cancels the scheduled broadcasts and keeps drafts (AC-9.11)', async () => {
    const { scheduledId, draftId } = await insertBroadcastsAndRead();
    await getOperatorDatabase()
      .insert(organization_entitlement_overrides)
      .values({
        public_id: generatePublicId('organizationEntitlementOverride'),
        organization_id: team.organization.id,
        key: 'broadcasts',
        value: false,
        expires_at: null,
        reason: 'Broadcasts held',
      });

    const result = await run({ change: 'moved_down' });

    expect(result).toMatchObject({ cancelledBroadcastCount: 1 });
    const broadcasts = await readBroadcasts();
    expect(broadcasts.find((row) => Number(row.id) === scheduledId)).toMatchObject({
      status: 'cancelled',
      cancel_reason: 'plan_feature_off',
    });
    expect(broadcasts.find((row) => Number(row.id) === draftId)?.status).toBe('draft');
  });

  it('a move up or a plan end leaves broadcasts and reads alone', async () => {
    await subscribe(studio.id);
    await expect(run({ change: 'upgraded' })).resolves.toMatchObject({
      cancelledBroadcastCount: 0,
      failedBackfillCount: 0,
    });
  });
});

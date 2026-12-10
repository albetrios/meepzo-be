import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '@/shared/config/env.config.js';

const listCalls = vi.hoisted(() => [] as Array<Record<string, unknown>>);
/** The organizations each plan stop reason's listing finds, by organization id. */
const holders = vi.hoisted(
  () => ({}) as Record<string, Array<{ organizationId: number; organizationPublicId: string }>>,
);
const enqueued = vi.hoisted(() => [] as Array<Record<string, unknown>>);

vi.mock(
  '@/infrastructure/queue/worker-runtime/worker-processor.util.js',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    runGlobalRetentionWorkerJob: (callback: (handle: unknown) => unknown) => callback({}),
  }),
);

vi.mock(
  '@/domains/app/sub-domains/channel-account/channel-account.repository.js',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    createRetentionChannelAccountRepository: () => ({
      listOrganizationsHoldingPlanStop: async (input: {
        reason: string;
        afterOrganizationId: number;
        limit: number;
      }) => {
        listCalls.push(input);
        return (holders[input.reason] ?? [])
          .filter((row) => row.organizationId > input.afterOrganizationId)
          .slice(0, input.limit)
          .map((row) => ({ ...row, month: '2026-12' }));
      },
    }),
  }),
);

vi.mock(
  '@/domains/app/sub-domains/instagram-sending/queues/instagram-database-tasks.queue.js',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    enqueueInstagramDatabaseTask: async (input: Record<string, unknown>) => {
      enqueued.push(input);
    },
  }),
);

// Two organizations a page, so each reason's keyset paging shows.
vi.mock(
  '@/domains/app/sub-domains/instagram-sending/workers/instagram-sending-repair.constants.js',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    INSTAGRAM_REPAIR_PAGE_SIZE: 2,
  }),
);

const { runInstagramSendingRepairDuty } = await import(
  '@/domains/app/sub-domains/instagram-sending/workers/instagram-sending-repair.processor.js'
);
const {
  INSTAGRAM_REPAIR_BUDGET_MILLISECONDS,
  INSTAGRAM_REPAIR_MONTH_WAKE_JOB_NAME,
  INSTAGRAM_REPAIR_PLAN_STOPS_JOB_NAME,
} = await import(
  '@/domains/app/sub-domains/instagram-sending/workers/instagram-sending-repair.constants.js'
);

beforeEach(() => {
  listCalls.length = 0;
  enqueued.length = 0;
  for (const reason of Object.keys(holders)) delete holders[reason];
});

/**
 * The month-wake duty in release 1 (change-flowdm-no-limits IS6, ISC6; D14, D27): it drains every
 * held `plan_limit` — nothing writes one any more — so it lists every holder whatever the counting
 * mode (`isMonthTurned: false`), any day of the month.
 */
describe('the month-wake duty drains plan_limit in release 1 (change-flowdm-no-limits IS6)', () => {
  const enabled = env.BILLING_PERIOD_COUNTERS_ENABLED;
  afterEach(() => {
    env.BILLING_PERIOD_COUNTERS_ENABLED = enabled;
  });

  it.each([
    ['off', false],
    ['on', true],
  ])(
    'hands every plan_limit holder to the wake task with the billing-period count %s',
    async (_mode, isBillingPeriodCounting) => {
      env.BILLING_PERIOD_COUNTERS_ENABLED = isBillingPeriodCounting;
      await runInstagramSendingRepairDuty({ duty: INSTAGRAM_REPAIR_MONTH_WAKE_JOB_NAME });
      expect(listCalls[0]).toMatchObject({ reason: 'plan_limit', isMonthTurned: false });
    },
  );
});

/**
 * The plan-stop backup in release 1 (change-flowdm-no-limits IS12, ISC11; D14, D27): it lists the
 * `plan_ended` holders, then the `plan_downgrade` ones — the old account cap's holds — each reason
 * its own keyset pages inside one budget, and hands each organization one `plan-change` (`backup`)
 * task.
 */
describe('the plan-stop backup also releases plan_downgrade in release 1 (change-flowdm-no-limits IS12)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads plan_ended, then plan_downgrade, each from the first organization, page by page', async () => {
    holders.plan_ended = [
      { organizationId: 1, organizationPublicId: 'org_ended_one' },
      { organizationId: 2, organizationPublicId: 'org_both' },
      { organizationId: 3, organizationPublicId: 'org_ended_three' },
    ];
    holders.plan_downgrade = [
      { organizationId: 2, organizationPublicId: 'org_both' },
      { organizationId: 5, organizationPublicId: 'org_downgrade_five' },
    ];

    const result = await runInstagramSendingRepairDuty({
      duty: INSTAGRAM_REPAIR_PLAN_STOPS_JOB_NAME,
    });

    expect(
      listCalls.map(({ reason, afterOrganizationId, isMonthTurned }) => ({
        reason,
        afterOrganizationId,
        isMonthTurned,
      })),
    ).toEqual([
      { reason: 'plan_ended', afterOrganizationId: 0, isMonthTurned: false },
      { reason: 'plan_ended', afterOrganizationId: 2, isMonthTurned: false },
      { reason: 'plan_downgrade', afterOrganizationId: 0, isMonthTurned: false },
      { reason: 'plan_downgrade', afterOrganizationId: 5, isMonthTurned: false },
    ]);
    expect(result).toMatchObject({
      duty: INSTAGRAM_REPAIR_PLAN_STOPS_JOB_NAME,
      isBudgetSpent: false,
    });
  });

  it('adds one plan-change (backup) task per organization — one holding both reasons gets one job id', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-08T10:05:00Z'));
    holders.plan_ended = [{ organizationId: 1, organizationPublicId: 'org_both' }];
    holders.plan_downgrade = [
      { organizationId: 1, organizationPublicId: 'org_both' },
      { organizationId: 4, organizationPublicId: 'org_downgrade_only' },
    ];

    await runInstagramSendingRepairDuty({ duty: INSTAGRAM_REPAIR_PLAN_STOPS_JOB_NAME });

    expect(enqueued.map((add) => add.organizationPublicId)).toEqual([
      'org_both',
      'org_both',
      'org_downgrade_only',
    ]);
    for (const add of enqueued) {
      expect(add).toMatchObject({
        jobName: 'plan-change',
        taskInput: { change: 'backup', keptChannelAccountPublicIds: null },
      });
    }
    // The 15-minute slot's job id: the second add for the same organization is the same task.
    expect(new Set(enqueued.map((add) => add.jobId)).size).toBe(2);
  });

  it('shares one budget: once it is spent on plan_ended, plan_downgrade waits for the next run', async () => {
    holders.plan_ended = [{ organizationId: 1, organizationPublicId: 'org_ended_one' }];
    holders.plan_downgrade = [{ organizationId: 2, organizationPublicId: 'org_downgrade_two' }];
    // The start and the plan_ended page's check; after them the budget is gone.
    const moments = [0, 0];
    const now = () => moments.shift() ?? INSTAGRAM_REPAIR_BUDGET_MILLISECONDS;

    const result = await runInstagramSendingRepairDuty({
      duty: INSTAGRAM_REPAIR_PLAN_STOPS_JOB_NAME,
      now,
    });

    expect(listCalls.map((call) => call.reason)).toEqual(['plan_ended']);
    expect(result).toMatchObject({ addedCount: 1, isBudgetSpent: true });
  });
});

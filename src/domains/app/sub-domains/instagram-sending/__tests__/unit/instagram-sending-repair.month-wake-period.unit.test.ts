import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '@/shared/config/env.config.js';

const listCalls = vi.hoisted(() => [] as Array<Record<string, unknown>>);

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
      listOrganizationsHoldingPlanStop: async (input: Record<string, unknown>) => {
        listCalls.push(input);
        return [];
      },
    }),
  }),
);

const { runInstagramSendingRepairDuty } = await import(
  '@/domains/app/sub-domains/instagram-sending/workers/instagram-sending-repair.processor.js'
);
const { INSTAGRAM_REPAIR_MONTH_WAKE_JOB_NAME } = await import(
  '@/domains/app/sub-domains/instagram-sending/workers/instagram-sending-repair.constants.js'
);

/**
 * The month-wake duty in release 1 (change-flowdm-no-limits IS6, ISC6; D14, D27): it drains every
 * held `plan_limit` — nothing writes one any more — so it lists every holder whatever the counting
 * mode (`isMonthTurned: false`), any day of the month.
 */
describe('the month-wake duty drains plan_limit in release 1 (change-flowdm-no-limits IS6)', () => {
  const enabled = env.BILLING_PERIOD_COUNTERS_ENABLED;
  beforeEach(() => {
    listCalls.length = 0;
  });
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

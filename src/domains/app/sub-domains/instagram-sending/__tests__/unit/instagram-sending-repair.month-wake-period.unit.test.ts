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

describe('the month-wake duty in period mode (fix-dm-engine-hardening R4)', () => {
  const enabled = env.BILLING_PERIOD_COUNTERS_ENABLED;
  beforeEach(() => {
    listCalls.length = 0;
  });
  afterEach(() => {
    env.BILLING_PERIOD_COUNTERS_ENABLED = enabled;
  });

  it('lists only holders whose calendar month turned while the billing-period count is off', async () => {
    env.BILLING_PERIOD_COUNTERS_ENABLED = false;
    await runInstagramSendingRepairDuty({ duty: INSTAGRAM_REPAIR_MONTH_WAKE_JOB_NAME });
    expect(listCalls[0]).toMatchObject({ reason: 'plan_limit', isMonthTurned: true });
  });

  it('hands every plan_limit holder to the wake task while it is on (the task reads its period)', async () => {
    env.BILLING_PERIOD_COUNTERS_ENABLED = true;
    await runInstagramSendingRepairDuty({ duty: INSTAGRAM_REPAIR_MONTH_WAKE_JOB_NAME });
    expect(listCalls[0]).toMatchObject({ reason: 'plan_limit', isMonthTurned: false });
  });
});

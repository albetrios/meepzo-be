import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from '@/shared/config/env.config.js';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { MessageMonthCountService } from '@/domains/app/sub-domains/instagram-sending/message-month-count.service.js';
import type { MessageMonthCountRepository } from '@/domains/app/sub-domains/instagram-sending/message-month-count.repository.js';

const scope = PRINCIPAL_SCOPE.JOB({ organizationPublicId: 'org_monthperiodtest00000' });
const unusedRepository = {} as MessageMonthCountRepository;
const unusedEntitlement = { resolve: vi.fn() };

function reader(
  start: string,
  end: string,
  {
    source = 'subscription',
    hadSubscription = true,
  }: { source?: 'subscription' | 'signup'; hadSubscription?: boolean } = {},
) {
  return {
    readQuotaPeriod: vi.fn(async (_scope: unknown) => ({
      start: new Date(start),
      end: new Date(end),
      source,
      hadSubscription,
    })),
  };
}

describe('MessageMonthCountService.readMonthPeriod (fix-dm-engine-hardening R4)', () => {
  const enabled = env.BILLING_PERIOD_COUNTERS_ENABLED;
  afterEach(() => {
    env.BILLING_PERIOD_COUNTERS_ENABLED = enabled;
  });

  it('answers the calendar month (undefined) with the flag off', async () => {
    env.BILLING_PERIOD_COUNTERS_ENABLED = false;
    const periodReader = reader('2026-11-17T09:30:00Z', '2026-12-17T09:30:00Z');
    const service = new MessageMonthCountService(unusedRepository, unusedEntitlement, periodReader);
    expect(await service.readMonthPeriod(scope)).toBeUndefined();
    expect(periodReader.readQuotaPeriod).not.toHaveBeenCalled();
  });

  it('answers the calendar month (undefined) without a billing reader', async () => {
    env.BILLING_PERIOD_COUNTERS_ENABLED = true;
    const service = new MessageMonthCountService(unusedRepository, unusedEntitlement);
    expect(await service.readMonthPeriod(scope)).toBeUndefined();
  });

  it("keys the period by its UTC dates and reads billing once while it's cached", async () => {
    env.BILLING_PERIOD_COUNTERS_ENABLED = true;
    const periodReader = reader('2026-11-17T09:30:00Z', '2099-12-17T09:30:00Z');
    const service = new MessageMonthCountService(unusedRepository, unusedEntitlement, periodReader);
    const first = await service.readMonthPeriod(scope);
    const second = await service.readMonthPeriod(scope);
    expect(first).toEqual({
      startDate: '2026-11-17',
      endDate: '2099-12-17',
      carry: 'previous_period',
    });
    expect(second).toEqual(first);
    expect(periodReader.readQuotaPeriod).toHaveBeenCalledTimes(1);
    // Billing reads in the caller's own scope — it mints none from the bare id.
    expect(periodReader.readQuotaPeriod).toHaveBeenCalledWith(scope);
  });

  it('reads billing again once the cached period has ended', async () => {
    env.BILLING_PERIOD_COUNTERS_ENABLED = true;
    const periodReader = reader('2000-01-01T00:00:00Z', '2000-02-01T00:00:00Z');
    const service = new MessageMonthCountService(unusedRepository, unusedEntitlement, periodReader);
    await service.readMonthPeriod(scope);
    await service.readMonthPeriod(scope);
    expect(periodReader.readQuotaPeriod).toHaveBeenCalledTimes(2);
  });

  it('picks the carry from the period kind (BP3, D8, D68)', async () => {
    env.BILLING_PERIOD_COUNTERS_ENABLED = true;
    const carryOf = async (options: {
      source: 'subscription' | 'signup';
      hadSubscription: boolean;
    }) => {
      const service = new MessageMonthCountService(
        unusedRepository,
        unusedEntitlement,
        reader('2026-11-17T09:30:00Z', '2099-12-17T09:30:00Z', options),
      );
      return (await service.readMonthPeriod(scope))?.carry;
    };
    expect(await carryOf({ source: 'subscription', hadSubscription: true })).toBe(
      'previous_period',
    );
    expect(await carryOf({ source: 'signup', hadSubscription: false })).toBe('calendar_month');
    expect(await carryOf({ source: 'signup', hadSubscription: true })).toBe('none');
  });
});

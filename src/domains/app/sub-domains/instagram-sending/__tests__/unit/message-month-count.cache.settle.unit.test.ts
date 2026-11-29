import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const invalidateTombstonedCacheEntry = vi.fn(async () => undefined);
vi.mock('@/infrastructure/cache/redis-tombstone-cache.util.js', () => ({
  invalidateTombstonedCacheEntry: (...args: unknown[]) =>
    invalidateTombstonedCacheEntry(...(args as [])),
  populateTombstonedCacheEntry: vi.fn(),
  readTombstonedCacheEntry: vi.fn(),
}));

const { settleCachedMessageMonthCountAfterWrite } = await import(
  '@/domains/app/sub-domains/instagram-sending/message-month-count.cache.js'
);
const { env } = await import('@/shared/config/env.config.js');

describe('settleCachedMessageMonthCountAfterWrite (fix-dm-engine-hardening R6, SN5, D45)', () => {
  const enabled = env.BILLING_PERIOD_COUNTERS_ENABLED;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterAll(() => {
    env.BILLING_PERIOD_COUNTERS_ENABLED = enabled;
  });

  it('tombstones the copy while the flag is off', async () => {
    env.BILLING_PERIOD_COUNTERS_ENABLED = false;
    await settleCachedMessageMonthCountAfterWrite('org_aaaaaaaaaaaaaaaaaaaaa');
    expect(invalidateTombstonedCacheEntry).toHaveBeenCalledOnce();
  });

  it('leaves the copy to its 10 s TTL once the flag is on', async () => {
    env.BILLING_PERIOD_COUNTERS_ENABLED = true;
    await settleCachedMessageMonthCountAfterWrite('org_aaaaaaaaaaaaaaaaaaaaa');
    expect(invalidateTombstonedCacheEntry).not.toHaveBeenCalled();
  });
});

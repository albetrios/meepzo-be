import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ChannelConnectionUsageEntry,
  ChannelConnectionUsageStore,
  ChannelConnectionUsageTarget,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-usage.types.js';
import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';

/**
 * An in-memory Redis with `NX` and the two versioned scripts: the write-through (newer version
 * wins) and the populate (`NX` first, then the version stamped unless a newer one is stored — K10).
 */
const redisValues = new Map<string, string>();
const redisSet = vi.fn(async (key: string, value: string, ...flags: unknown[]) => {
  if (flags.includes('NX') && redisValues.has(key)) return null;
  redisValues.set(key, value);
  return 'OK';
});
const redisEval = vi.fn(
  async (
    script: string,
    _keyCount: number,
    key: string,
    versionKey: string,
    value: string,
    version: string,
  ) => {
    const isPopulate = script.includes("'EXISTS'");
    if (isPopulate && redisValues.has(key)) return 0;
    const current = redisValues.get(versionKey);
    if (current !== undefined) {
      const isRefused = isPopulate
        ? Number(current) > Number(version)
        : Number(current) >= Number(version);
      if (isRefused) return 0;
    }
    redisValues.set(key, value);
    redisValues.set(versionKey, version);
    return 1;
  },
);

vi.mock('@/infrastructure/cache/redis.client.js', () => ({
  redisConnection: {
    get: async (key: string) => redisValues.get(key) ?? null,
    set: (key: string, value: string, ...flags: unknown[]) => redisSet(key, value, ...flags),
    eval: (...args: Parameters<typeof redisEval>) => redisEval(...args),
  },
}));
vi.mock('@/infrastructure/observability/metrics/prometheus-metrics.js', () => ({
  recordReadCacheRequest: vi.fn(),
  recordMetaUsageReading: vi.fn(),
}));

const { createChannelConnectionUsageService } = await import(
  '@/domains/app/sub-domains/channel-connection/channel-connection-usage.service.js'
);
const { ChannelConnectionUsageMeter } = await import(
  '@/domains/app/sub-domains/channel-connection/channel-connection-usage-meter.js'
);
const { env } = await import('@/shared/config/env.config.js');

const NOW = new Date('2026-11-27T10:00:00.000Z');
const ORGANIZATION = 'org_aaaaaaaaaaaaaaaaaaaaa';
const OTHER_ORGANIZATION = 'org_bbbbbbbbbbbbbbbbbbbbb';
const CONNECTION = 'chc_ccccccccccccccccccccc';
const CACHE_KEY = `app:meta_usage:${ORGANIZATION}:${CONNECTION}`;

function targetOf(organizationPublicId: string): ChannelConnectionUsageTarget {
  return {
    scope: { organizationPublicId } as OrganizationPrincipalDatabaseScope,
    channelConnectionPublicId: CONNECTION,
  };
}

function buildStore() {
  const rows = new Map<string, ChannelConnectionUsageEntry[]>();
  const keyOf = (target: ChannelConnectionUsageTarget) =>
    `${target.scope.organizationPublicId}:${target.channelConnectionPublicId}`;
  const store: ChannelConnectionUsageStore = {
    readConnectionUsageEntries: vi.fn(async (target) => rows.get(keyOf(target)) ?? []),
    writeConnectionUsageEntries: vi.fn(async ({ entries, ...target }) => {
      rows.set(keyOf(target), [...entries]);
    }),
  };
  return { store, rows, keyOf };
}

const reading = (usagePercent: number, readAt: Date) => ({
  readAt,
  appUsagePercent: null,
  businessUseCases: [{ assetId: '1784001', type: 'instagram', usagePercent, waitUntil: null }],
});

const billingPeriodCounters = env.BILLING_PERIOD_COUNTERS_ENABLED;
beforeAll(() => {
  env.BILLING_PERIOD_COUNTERS_ENABLED = true;
});
afterAll(() => {
  env.BILLING_PERIOD_COUNTERS_ENABLED = billingPeriodCounters;
});
beforeEach(() => {
  redisValues.clear();
  vi.clearAllMocks();
});

describe('the metered recorder (fix-dm-engine-hardening R6, CC5, K10)', () => {
  it('writes the first reading through the cache, versioned by its time — no tombstone', async () => {
    const { store } = buildStore();
    const service = createChannelConnectionUsageService({ usageStore: store });
    await service.buildUsageRecorder(targetOf(ORGANIZATION))(reading(40, NOW));
    expect(store.writeConnectionUsageEntries).toHaveBeenCalledOnce();
    expect(redisValues.get(`${CACHE_KEY}:version`)).toBe(String(NOW.getTime()));
    expect(redisSet).not.toHaveBeenCalledWith(
      CACHE_KEY,
      expect.any(String),
      'EX',
      expect.any(Number),
    );
    const usage = await service.readConnectionUsage({ ...targetOf(ORGANIZATION), now: NOW });
    expect(usage.entries[0]?.usagePercent).toBe(40);
    expect(store.readConnectionUsageEntries).toHaveBeenCalledOnce(); // the write-through's read only
  });

  it('skips Postgres for a quiet climb within 10 s, yet this process reads its own newest reading', async () => {
    const { store } = buildStore();
    const service = createChannelConnectionUsageService({ usageStore: store });
    const record = service.buildUsageRecorder(targetOf(ORGANIZATION));
    await record(reading(40, NOW));
    await record(reading(60, new Date(NOW.getTime() + 2_000)));
    expect(store.writeConnectionUsageEntries).toHaveBeenCalledOnce();
    const usage = await service.readConnectionUsage({ ...targetOf(ORGANIZATION), now: NOW });
    expect(usage.entries[0]?.usagePercent).toBe(60);
  });

  it('writes at once when a reading crosses 80 %, and the pace slows', async () => {
    const { store } = buildStore();
    const service = createChannelConnectionUsageService({ usageStore: store });
    const record = service.buildUsageRecorder(targetOf(ORGANIZATION));
    await record(reading(40, NOW));
    await record(reading(85, new Date(NOW.getTime() + 1_000)));
    expect(store.writeConnectionUsageEntries).toHaveBeenCalledTimes(2);
    const usage = await service.readConnectionUsage({ ...targetOf(ORGANIZATION), now: NOW });
    expect(usage.pace).toBe('slow');
  });

  it("an older reading landing last never overwrites the cache's newer one", async () => {
    const { store } = buildStore();
    const service = createChannelConnectionUsageService({ usageStore: store });
    await service.buildUsageRecorder(targetOf(ORGANIZATION))(reading(85, NOW));
    const slower = createChannelConnectionUsageService({ usageStore: store });
    await slower.buildUsageRecorder(targetOf(ORGANIZATION))(
      reading(10, new Date(NOW.getTime() - 5_000)),
    );
    expect(redisValues.get(`${CACHE_KEY}:version`)).toBe(String(NOW.getTime()));
  });

  it('a populated reading is versioned too: an older reading written through after it never replaces it (K10)', async () => {
    const { store, rows, keyOf } = buildStore();
    // Another process wrote the newer reading to Postgres; this cache is cold.
    rows.set(keyOf(targetOf(ORGANIZATION)), [
      { assetId: '1784001', type: 'instagram', usagePercent: 85, waitUntil: null, readAt: NOW },
    ]);
    const reader = createChannelConnectionUsageService({ usageStore: store });
    await reader.readConnectionUsage({ ...targetOf(ORGANIZATION), now: NOW });
    expect(redisValues.get(`${CACHE_KEY}:version`)).toBe(String(NOW.getTime()));

    const slower = createChannelConnectionUsageService({ usageStore: store });
    await slower.buildUsageRecorder(targetOf(ORGANIZATION))(
      reading(10, new Date(NOW.getTime() - 5_000)),
    );

    expect(redisValues.get(`${CACHE_KEY}:version`)).toBe(String(NOW.getTime()));
    const fresh = createChannelConnectionUsageService({ usageStore: store });
    const usage = await fresh.readConnectionUsage({ ...targetOf(ORGANIZATION), now: NOW });
    expect(usage.entries[0]?.usagePercent).toBe(85);
  });

  it('writes the app-wide usage on its own flush rule, always remembering it locally', async () => {
    const { store } = buildStore();
    const appUsageStore = { writeAppUsage: vi.fn(async () => undefined) };
    const usageMeter = new ChannelConnectionUsageMeter();
    const service = createChannelConnectionUsageService({
      usageStore: store,
      appUsageStore,
      usageMeter,
    });
    const record = service.buildUsageRecorder(targetOf(ORGANIZATION));
    await record({ readAt: NOW, appUsagePercent: 30, businessUseCases: [] });
    await record({
      readAt: new Date(NOW.getTime() + 1_000),
      appUsagePercent: 35,
      businessUseCases: [],
    });
    expect(appUsageStore.writeAppUsage).toHaveBeenCalledOnce();
    expect(usageMeter.readAppUsage()).toBe(35);
  });
});

describe('the top-caller brake on reads (CC6)', () => {
  it('slows the heaviest organization from 80 % app usage and leaves a light one at normal', async () => {
    const { store } = buildStore();
    const service = createChannelConnectionUsageService({ usageStore: store });
    for (let call = 0; call < 9; call += 1) {
      await service.buildUsageRecorder(targetOf(ORGANIZATION))({
        readAt: NOW,
        appUsagePercent: 85,
        businessUseCases: [],
      });
    }
    await service.buildUsageRecorder(targetOf(OTHER_ORGANIZATION))({
      readAt: NOW,
      appUsagePercent: 85,
      businessUseCases: [],
    });
    const heavy = await service.readConnectionUsage({ ...targetOf(ORGANIZATION), now: NOW });
    const light = await service.readConnectionUsage({ ...targetOf(OTHER_ORGANIZATION), now: NOW });
    expect(heavy.pace).toBe('slow');
    expect(light.pace).toBe('normal');
  });
});

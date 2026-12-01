import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetEnvCacheForTests } from '@/shared/config/env.config.js';
import { resetMetricsRegistryForTests } from '@/infrastructure/observability/metrics/metrics-registry.js';

/**
 * The pipeline wait series (fix-instagram-pipeline-tuning T1, P-D5, WC-3):
 * `bullmq_queue_oldest_waiting_seconds{queue}`, `worker_database_slot_wait_seconds{limiter,class}`,
 * `worker_database_slot_given_back_total{limiter,queue}`, `meta_usage_percent_max` and
 * `meta_usage_connections{band}` — on `/metrics` when metrics are on, no-ops when off, and no
 * organization, username or connection in any label.
 */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const NOW = Date.parse('2026-12-01T10:00:00Z');
const ORGANIZATION = 'org_acmeshop0000000000001';

async function loadEnabledMetrics() {
  process.env.METRICS_ENABLED = 'true';
  resetEnvCacheForTests();
  const { getMetricsRegistry } = await import(
    '@/infrastructure/observability/metrics/metrics-registry.js'
  );
  const prometheus = await import('@/infrastructure/observability/metrics/prometheus-metrics.js');
  const { renderMetrics } = await import('@/infrastructure/observability/metrics/metrics.js');
  prometheus.ensurePrometheusMetricsRegistered(getMetricsRegistry());
  prometheus.resetMetaUsageReadingsForTests();
  return { prometheus, renderMetrics };
}

describe('pipeline wait metrics (fix-instagram-pipeline-tuning T1)', () => {
  const originalMetricsEnabled = process.env.METRICS_ENABLED;

  beforeEach(() => {
    vi.resetModules();
    resetEnvCacheForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.resetModules();
    if (originalMetricsEnabled === undefined) {
      delete process.env.METRICS_ENABLED;
    } else {
      process.env.METRICS_ENABLED = originalMetricsEnabled;
    }
    resetEnvCacheForTests();
    resetMetricsRegistryForTests();
  });

  it('exposes the oldest waiting age per queue', async () => {
    const { prometheus, renderMetrics } = await loadEnabledMetrics();

    prometheus.setBullMQQueueOldestWaitingSeconds({ queueName: 'instagram-webhook', seconds: 75 });

    expect(await renderMetrics()).toMatch(
      /bullmq_queue_oldest_waiting_seconds\{[^}]*queue="instagram-webhook"[^}]*\} 75/,
    );
  });

  it('exposes the slot wait histogram by limiter and class and the give-back counter by limiter and queue', async () => {
    const { prometheus, renderMetrics } = await loadEnabledMetrics();

    prometheus.recordWorkerDatabaseSlotWait({
      limiterName: 'instagram-sending',
      slotClass: 'repair',
      waitedSeconds: 0.3,
    });
    prometheus.recordWorkerDatabaseSlotWait({
      limiterName: 'instagram-sending',
      slotClass: 'repair',
      waitedSeconds: 2,
    });
    prometheus.recordWorkerDatabaseSlotGivenBack({
      limiterName: 'instagram-sending',
      queueName: 'instagram-send-fast',
    });

    const text = await renderMetrics();
    expect(text).toMatch(
      /worker_database_slot_wait_seconds_count\{[^}]*limiter="instagram-sending"[^}]*class="repair"[^}]*\} 2/,
    );
    expect(text).toMatch(
      /worker_database_slot_wait_seconds_bucket\{le="0.5",[^}]*limiter="instagram-sending"[^}]*class="repair"[^}]*\} 1/,
    );
    expect(text).toMatch(
      /worker_database_slot_given_back_total\{[^}]*limiter="instagram-sending"[^}]*queue="instagram-send-fast"[^}]*\} 1/,
    );
  });

  it('reports Meta usage as the highest percent and a count of connections per band', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    const { prometheus, renderMetrics } = await loadEnabledMetrics();
    const read = (connection: string, entries: { assetId: string; usagePercent: number }[]) =>
      prometheus.recordMetaUsageReading({
        connectionKey: `${ORGANIZATION}:${connection}`,
        entries: entries.map((entry) => ({ ...entry, type: 'instagram' })),
        readAtMilliseconds: NOW - 60_000,
      });

    read('chc_normal', [{ assetId: '1', usagePercent: 40 }]);
    // The connection's highest asset decides its band: 82 → slow.
    read('chc_slow', [
      { assetId: '1', usagePercent: 10 },
      { assetId: '2', usagePercent: 82 },
    ]);
    read('chc_edge', [{ assetId: '1', usagePercent: 94 }]);
    read('chc_wait', [{ assetId: '1', usagePercent: 97 }]);

    expect(prometheus.readMetaUsageSummary({ nowMilliseconds: NOW })).toEqual({
      percentMax: 97,
      connectionsByBand: { normal: 1, slow: 2, wait: 1 },
    });
    const text = await renderMetrics();
    expect(text).toMatch(/meta_usage_percent_max(\{[^}]*\})? 97/);
    expect(text).toMatch(/meta_usage_connections\{[^}]*band="normal"[^}]*\} 1/);
    expect(text).toMatch(/meta_usage_connections\{[^}]*band="slow"[^}]*\} 2/);
    expect(text).toMatch(/meta_usage_connections\{[^}]*band="wait"[^}]*\} 1/);
    // No organization, connection or asset in any label.
    expect(text).not.toContain(ORGANIZATION);
    expect(text).not.toContain('chc_');
  });

  it('expires a reading 15 minutes after it was read, or at Meta’s regain time when that comes first (P-D13)', async () => {
    const { prometheus } = await loadEnabledMetrics();
    prometheus.recordMetaUsageReading({
      connectionKey: `${ORGANIZATION}:chc_capped`,
      entries: [{ assetId: '1', type: 'instagram', usagePercent: 85, waitUntil: null }],
      readAtMilliseconds: NOW,
    });
    // Meta named a regain time 5 minutes out: the 97 stops counting then, not at the cap.
    prometheus.recordMetaUsageReading({
      connectionKey: `${ORGANIZATION}:chc_regain`,
      entries: [
        {
          assetId: '1',
          type: 'instagram',
          usagePercent: 97,
          waitUntil: new Date(NOW + 5 * MINUTE),
        },
      ],
      readAtMilliseconds: NOW,
    });
    // A regain time past the cap never keeps a reading longer than 15 minutes.
    prometheus.recordMetaUsageReading({
      connectionKey: `${ORGANIZATION}:chc_late_regain`,
      entries: [
        { assetId: '1', type: 'instagram', usagePercent: 99, waitUntil: new Date(NOW + HOUR) },
      ],
      readAtMilliseconds: NOW,
    });

    expect(prometheus.readMetaUsageSummary({ nowMilliseconds: NOW + 5 * MINUTE - 1 })).toEqual({
      percentMax: 99,
      connectionsByBand: { normal: 0, slow: 1, wait: 2 },
    });
    expect(prometheus.readMetaUsageSummary({ nowMilliseconds: NOW + 5 * MINUTE })).toEqual({
      percentMax: 99,
      connectionsByBand: { normal: 0, slow: 1, wait: 1 },
    });
    expect(prometheus.readMetaUsageSummary({ nowMilliseconds: NOW + 15 * MINUTE - 1 })).toEqual({
      percentMax: 99,
      connectionsByBand: { normal: 0, slow: 1, wait: 1 },
    });
    expect(prometheus.readMetaUsageSummary({ nowMilliseconds: NOW + 15 * MINUTE })).toEqual({
      percentMax: 0,
      connectionsByBand: { normal: 0, slow: 0, wait: 0 },
    });
  });

  it('keeps the newest figure per asset and drops a connection 15 minutes after its last Meta answer', async () => {
    const { prometheus } = await loadEnabledMetrics();
    const connectionKey = `${ORGANIZATION}:chc_one`;

    prometheus.recordMetaUsageReading({
      connectionKey,
      entries: [{ assetId: '1', type: 'instagram', usagePercent: 96 }],
      readAtMilliseconds: NOW,
    });
    // An older answer arriving late never replaces the newer figure.
    prometheus.recordMetaUsageReading({
      connectionKey,
      entries: [{ assetId: '1', type: 'instagram', usagePercent: 20 }],
      readAtMilliseconds: NOW - 1_000,
    });
    expect(prometheus.readMetaUsageSummary({ nowMilliseconds: NOW }).percentMax).toBe(96);

    // A newer answer brings it back down.
    prometheus.recordMetaUsageReading({
      connectionKey,
      entries: [{ assetId: '1', type: 'instagram', usagePercent: 30 }],
      readAtMilliseconds: NOW + 1_000,
    });
    expect(prometheus.readMetaUsageSummary({ nowMilliseconds: NOW + 1_000 })).toEqual({
      percentMax: 30,
      connectionsByBand: { normal: 1, slow: 0, wait: 0 },
    });

    expect(prometheus.readMetaUsageSummary({ nowMilliseconds: NOW + 15 * MINUTE + 1_000 })).toEqual(
      {
        percentMax: 0,
        connectionsByBand: { normal: 0, slow: 0, wait: 0 },
      },
    );
  });

  it('records nothing when metrics are disabled', async () => {
    process.env.METRICS_ENABLED = 'false';
    resetEnvCacheForTests();
    const prometheus = await import('@/infrastructure/observability/metrics/prometheus-metrics.js');
    const { renderMetrics } = await import('@/infrastructure/observability/metrics/metrics.js');

    expect(() => {
      prometheus.setBullMQQueueOldestWaitingSeconds({ queueName: 'mail', seconds: 1 });
      prometheus.recordWorkerDatabaseSlotWait({
        limiterName: 'instagram-sending',
        slotClass: 'claim',
        waitedSeconds: 1,
      });
      prometheus.recordWorkerDatabaseSlotGivenBack({
        limiterName: 'instagram-sending',
        queueName: 'instagram-send-fast',
      });
      prometheus.recordMetaUsageReading({
        connectionKey: `${ORGANIZATION}:chc_one`,
        entries: [{ assetId: '1', type: 'instagram', usagePercent: 99 }],
        readAtMilliseconds: NOW,
      });
    }).not.toThrow();
    expect(prometheus.readMetaUsageSummary({ nowMilliseconds: NOW }).percentMax).toBe(0);
    expect(await renderMetrics()).toBe('');
  });
});

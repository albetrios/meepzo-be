import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetEnvCacheForTests } from '@/shared/config/env.config.js';
import { resetMetricsRegistryForTests } from '@/infrastructure/observability/metrics/metrics-registry.js';

/**
 * `repair_duty_seconds_behind{duty}` on the `/metrics` page (fix-dm-engine-hardening R1, D14): the
 * value is computed when the page is rendered, so a round that hangs shows its growing lag without
 * ever finishing — the D14 tiered alerts and the k6 sweep-load scenario read this name and label.
 */
describe('repair_duty_seconds_behind (scrape)', () => {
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

  it('grows at each scrape while a round runs, and reads 0 once a round catches up', async () => {
    process.env.METRICS_ENABLED = 'true';
    resetEnvCacheForTests();
    vi.useFakeTimers({ now: 1_000_000 });

    const { getMetricsRegistry } = await import(
      '@/infrastructure/observability/metrics/metrics-registry.js'
    );
    const { ensurePrometheusMetricsRegistered, recordRepairDutyRound, startRepairDutyRound } =
      await import('@/infrastructure/observability/metrics/prometheus-metrics.js');
    const { renderMetrics } = await import('@/infrastructure/observability/metrics/metrics.js');

    ensurePrometheusMetricsRegistered(getMetricsRegistry());
    startRepairDutyRound({ duty: 'repair-stuck-sends' });
    vi.setSystemTime(1_000_000 + 150_000);

    expect(await renderMetrics()).toMatch(
      /repair_duty_seconds_behind\{duty="repair-stuck-sends"[^}]*\} 150\n/,
    );

    recordRepairDutyRound({ duty: 'repair-stuck-sends', roundSeconds: 150, backlog: 0 });
    vi.setSystemTime(1_000_000 + 400_000);

    expect(await renderMetrics()).toMatch(
      /repair_duty_seconds_behind\{duty="repair-stuck-sends"[^}]*\} 0\n/,
    );
  });
});

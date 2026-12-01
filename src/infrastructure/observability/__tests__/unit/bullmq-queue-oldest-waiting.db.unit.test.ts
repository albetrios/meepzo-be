import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  getBullMQConnectionOptions,
  getBullMQKeyPrefix,
} from '@/infrastructure/queue/connection.js';
import { resetEnvCacheForTests } from '@/shared/config/env.config.js';
import { resetMetricsRegistryForTests } from '@/infrastructure/observability/metrics/metrics-registry.js';
import type * as BullMQMetricsModule from '@/infrastructure/observability/metrics/bullmq-metrics.js';
import type * as MetricsModule from '@/infrastructure/observability/metrics/metrics.js';
import type * as LoggerModule from '@/shared/utils/infrastructure/logger.util.js';

/**
 * `bullmq_queue_oldest_waiting_seconds{queue}` (fix-instagram-pipeline-tuning T1, WC-3) against
 * the real Redis in this worker's namespace: the age of the oldest job waiting in the `wait` list or
 * any priority level of the `prioritized` set (a `lifo` raise included), never a delayed job; the
 * metrics refresh sets it per queue, and a failed read is logged and drops the queue's series.
 */

const SECOND = 1_000;
const originalMetricsEnabled = process.env.METRICS_ENABLED;

let bullmqMetrics: typeof BullMQMetricsModule;
let metrics: typeof MetricsModule;
let logger: typeof LoggerModule.logger;
const queues: Queue[] = [];

function newQueue(name = `test-oldest-waiting-${randomUUID()}`): Queue {
  const queue = new Queue(name, {
    connection: getBullMQConnectionOptions(),
    prefix: getBullMQKeyPrefix(),
  });
  queues.push(queue);
  return queue;
}

describe('bullmq_queue_oldest_waiting_seconds (fix-instagram-pipeline-tuning T1)', () => {
  beforeAll(async () => {
    process.env.METRICS_ENABLED = 'true';
    resetEnvCacheForTests();
    vi.resetModules();
    bullmqMetrics = await import('@/infrastructure/observability/metrics/bullmq-metrics.js');
    metrics = await import('@/infrastructure/observability/metrics/metrics.js');
    ({ logger } = await import('@/shared/utils/infrastructure/logger.util.js'));
  });

  afterAll(async () => {
    for (const queue of queues) {
      await queue.obliterate({ force: true });
      await queue.close();
    }
    await bullmqMetrics.closeBullMQMetricsQueues();
    if (originalMetricsEnabled === undefined) delete process.env.METRICS_ENABLED;
    else process.env.METRICS_ENABLED = originalMetricsEnabled;
    resetEnvCacheForTests();
    resetMetricsRegistryForTests();
  });

  it('is 0 for a queue with nothing waiting, a delayed job included', async () => {
    const queue = newQueue();
    const now = Date.now();
    await queue.add('later', {}, { delay: 60 * SECOND, timestamp: now - 600 * SECOND });

    expect(await bullmqMetrics.readQueueOldestWaitingSeconds({ queue, nowMilliseconds: now })).toBe(
      0,
    );
  });

  it('reads the oldest job of the wait list', async () => {
    const queue = newQueue();
    const now = Date.now();
    await queue.add('old', {}, { timestamp: now - 90 * SECOND });
    await queue.add('new', {}, { timestamp: now - 30 * SECOND });

    expect(await bullmqMetrics.readQueueOldestWaitingSeconds({ queue, nowMilliseconds: now })).toBe(
      90,
    );
  });

  it('finds the oldest job behind higher priorities, at the head of its own level', async () => {
    const queue = newQueue();
    const now = Date.now();
    await queue.add('dm', {}, { priority: 1, timestamp: now - 10 * SECOND });
    await queue.add('comment', {}, { priority: 5, timestamp: now - 200 * SECOND });
    await queue.add('flooded', {}, { priority: 10, timestamp: now - 500 * SECOND });
    await queue.add('flooded-newer', {}, { priority: 10, timestamp: now - 40 * SECOND });

    expect(await bullmqMetrics.readQueueOldestWaitingSeconds({ queue, nowMilliseconds: now })).toBe(
      500,
    );
  });

  it('still sees a job raised to the head of priority 1 with lifo', async () => {
    const queue = newQueue();
    const now = Date.now();
    await queue.add('dm', {}, { priority: 1, timestamp: now - 20 * SECOND });
    const raised = await queue.add('comment', {}, { priority: 5, timestamp: now - 300 * SECOND });
    await raised.changePriority({ priority: 1, lifo: true });

    expect(await bullmqMetrics.readQueueOldestWaitingSeconds({ queue, nowMilliseconds: now })).toBe(
      300,
    );
  });

  it('sets the gauge on the metrics refresh; a failed read is logged and drops the series (P-D13)', async () => {
    const queue = bullmqMetrics.getOrCreateQueueClient('instagram-webhook');
    // Suites before this one in the worker can leave jobs on the shared test queue.
    await queue.drain(true);
    await queue.add('intake-comments', {}, { priority: 5, timestamp: Date.now() - 120 * SECOND });

    await metrics.refreshMetricsBeforeScrape();
    const readAge = async () => {
      const match =
        /bullmq_queue_oldest_waiting_seconds\{[^}]*queue="instagram-webhook"[^}]*\} ([\d.]+)/.exec(
          await metrics.renderMetrics(),
        );
      return match === null ? null : Number(match[1]);
    };
    const firstAge = await readAge();
    expect(firstAge).toBeGreaterThanOrEqual(120);
    expect(firstAge).toBeLessThan(180);

    // The read asks the queue's backend first; the counts' read after it is left alone.
    const getBackend = vi.spyOn(queue, 'getBackend').mockImplementationOnce(() => {
      throw new Error('redis down');
    });
    const warn = vi.spyOn(logger, 'warn');
    await metrics.refreshMetricsBeforeScrape();

    // No stale age left to alert on (or to keep an alert quiet); the counts still set.
    expect(await readAge()).toBeNull();
    expect(await metrics.renderMetrics()).toMatch(
      /bullmq_queue_waiting\{[^}]*queue="instagram-webhook"[^}]*\} \d+/,
    );
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ queueName: 'instagram-webhook' }),
      'metrics.bullmq.queue_oldest_waiting.failed',
    );
    getBackend.mockRestore();
    warn.mockRestore();

    // The next good read brings the series back.
    await metrics.refreshMetricsBeforeScrape();
    expect(await readAge()).toBeGreaterThanOrEqual(120);
    await queue.drain(true);
  });
});

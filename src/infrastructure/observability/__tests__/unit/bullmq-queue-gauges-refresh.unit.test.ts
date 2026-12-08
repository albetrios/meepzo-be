import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `refreshBullMQQueueGauges` per queue (fix-instagram-pipeline-tuning P-D13): a queue whose pooled
 * client cannot be opened, or whose oldest-waiting age cannot be read, is logged and drops its age
 * series — it never fails the pass (so never the scrape), and every other queue is still read.
 */

const { prometheus, warn, brokenQueueName } = vi.hoisted(() => ({
  prometheus: {
    clearBullMQQueueOldestWaitingSeconds: vi.fn(),
    recordBullMQJobDuration: vi.fn(),
    setBullMQQueueCounts: vi.fn(),
    setBullMQQueueOldestWaitingSeconds: vi.fn(),
  },
  warn: vi.fn(),
  brokenQueueName: 'instagram-webhook',
}));

vi.mock('bullmq', () => ({
  // The broken queue's client throws while opening; every other one opens, fails its age read
  // (no backend) and answers its counts.
  Queue: vi.fn(function queueStandIn(this: Record<string, unknown>, name: string) {
    if (name === brokenQueueName) throw new Error('no client');
    this.name = name;
    this.getBackend = () => {
      throw new Error('redis down');
    };
    this.getJobCounts = async () => ({ waiting: 2, active: 1, delayed: 0, failed: 0 });
  }),
}));
vi.mock('@/infrastructure/observability/metrics/prometheus-metrics.js', () => prometheus);
vi.mock('@/infrastructure/observability/metrics/metrics-registry.js', () => ({
  isMetricsEnabled: () => true,
}));
vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({
  logger: { info: vi.fn(), warn, error: vi.fn(), debug: vi.fn() },
}));

import { refreshBullMQQueueGauges } from '@/infrastructure/observability/metrics/bullmq-metrics.js';
import { WORKER_QUEUE_NAMES } from '@/infrastructure/queue/queue-catalog.js';

describe('refreshBullMQQueueGauges — one queue failing (P-D13)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('logs a queue whose client cannot open, drops its age series, and still reads every other queue', async () => {
    expect(WORKER_QUEUE_NAMES).toContain(brokenQueueName);

    await expect(refreshBullMQQueueGauges()).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ queueName: brokenQueueName }),
      'metrics.bullmq.queue_oldest_waiting.failed',
    );
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ queueName: brokenQueueName }),
      'metrics.bullmq.queue_counts.failed',
    );
    const countedQueues = prometheus.setBullMQQueueCounts.mock.calls.map(
      ([input]) => (input as { queueName: string }).queueName,
    );
    expect(countedQueues).not.toContain(brokenQueueName);
    expect(countedQueues).toHaveLength(WORKER_QUEUE_NAMES.length - 1);
  });

  it('drops the age series of every queue whose age read failed — never a stale value kept', async () => {
    await refreshBullMQQueueGauges();

    expect(prometheus.setBullMQQueueOldestWaitingSeconds).not.toHaveBeenCalled();
    const clearedQueues = prometheus.clearBullMQQueueOldestWaitingSeconds.mock.calls.map(
      ([input]) => (input as { queueName: string }).queueName,
    );
    expect(new Set(clearedQueues)).toEqual(new Set(WORKER_QUEUE_NAMES));
  });
});

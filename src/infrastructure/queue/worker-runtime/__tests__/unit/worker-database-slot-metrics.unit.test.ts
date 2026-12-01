import { DelayedError, type Job } from 'bullmq';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const recordWorkerDatabaseSlotWait = vi.fn();
const recordWorkerDatabaseSlotGivenBack = vi.fn();

vi.mock('@/infrastructure/observability/metrics/prometheus-metrics.js', () => ({
  recordWorkerDatabaseSlotWait: (...args: unknown[]) => recordWorkerDatabaseSlotWait(...args),
  recordWorkerDatabaseSlotGivenBack: (...args: unknown[]) =>
    recordWorkerDatabaseSlotGivenBack(...args),
}));
vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const {
  runWithDatabaseSlotTicketReturn,
  WorkerDatabaseSlotLimiter,
  WorkerDatabaseSlotUnavailableError,
} = await import('@/infrastructure/queue/worker-runtime/worker-database-slot-limiter.js');

/**
 * The database-slot series (fix-instagram-pipeline-tuning T1): every unit's wait for a slot goes to
 * `worker_database_slot_wait_seconds{limiter,class}` — a unit that found none too — and a ticket
 * given back for lack of a slot to `worker_database_slot_given_back_total{limiter,queue}`, once its
 * move to `delayed` succeeded.
 */
describe('worker database-slot metrics (fix-instagram-pipeline-tuning T1)', () => {
  beforeEach(() => {
    recordWorkerDatabaseSlotWait.mockClear();
    recordWorkerDatabaseSlotGivenBack.mockClear();
  });

  it('observes a unit that took a free slot at once, with its limiter and class', async () => {
    const limiter = new WorkerDatabaseSlotLimiter('test-metrics-free', 2);

    await limiter.runInSlot({ priority: 'intake', callback: async () => undefined });

    expect(recordWorkerDatabaseSlotWait).toHaveBeenCalledOnce();
    const [observation] = recordWorkerDatabaseSlotWait.mock.calls[0] as [
      { limiterName: string; slotClass: string; waitedSeconds: number },
    ];
    expect(observation.limiterName).toBe('test-metrics-free');
    expect(observation.slotClass).toBe('intake');
    expect(observation.waitedSeconds).toBeGreaterThanOrEqual(0);
    expect(observation.waitedSeconds).toBeLessThan(0.5);
  });

  it('observes the time a unit waited in line for a released slot', async () => {
    const limiter = new WorkerDatabaseSlotLimiter('test-metrics-line', 1);
    let release: () => void = () => {};
    const holder = limiter.runInSlot({
      priority: 'repair',
      callback: () => new Promise<void>((resolve) => (release = resolve)),
    });
    const waiter = limiter.runInSlot({ callback: async () => undefined });
    await new Promise((resolve) => setTimeout(resolve, 60));
    release();
    await Promise.all([holder, waiter]);

    const waits = recordWorkerDatabaseSlotWait.mock.calls.map(
      ([observation]) => observation as { slotClass: string; waitedSeconds: number },
    );
    expect(waits.map((wait) => wait.slotClass)).toEqual(['repair', 'claim']);
    expect(waits[1]?.waitedSeconds).toBeGreaterThanOrEqual(0.05);
  });

  it('observes a unit that found no slot within its wait', async () => {
    const limiter = new WorkerDatabaseSlotLimiter('test-metrics-full', 1);
    let release: () => void = () => {};
    const holder = limiter.runInSlot({
      callback: () => new Promise<void>((resolve) => (release = resolve)),
    });

    await expect(
      limiter.runInSlot({
        waitMilliseconds: 30,
        priority: 'result',
        callback: async () => undefined,
      }),
    ).rejects.toBeInstanceOf(WorkerDatabaseSlotUnavailableError);
    release();
    await holder;

    const timedOut = recordWorkerDatabaseSlotWait.mock.calls
      .map(([observation]) => observation as { slotClass: string; waitedSeconds: number })
      .find((wait) => wait.slotClass === 'result');
    expect(timedOut?.waitedSeconds).toBeGreaterThanOrEqual(0.025);
  });

  it('counts a ticket given back for lack of a slot once its move succeeded', async () => {
    const job = { id: 'job-1', moveToDelayed: vi.fn(async () => undefined) } as unknown as Job;

    await expect(
      runWithDatabaseSlotTicketReturn({
        job,
        token: 'token',
        queueName: 'instagram-send-fast',
        callback: async () => {
          throw new WorkerDatabaseSlotUnavailableError('instagram-sending', 2_000);
        },
      }),
    ).rejects.toBeInstanceOf(DelayedError);

    expect(recordWorkerDatabaseSlotGivenBack).toHaveBeenCalledExactlyOnceWith({
      limiterName: 'instagram-sending',
      queueName: 'instagram-send-fast',
    });
  });

  it('does not count a give-back whose move failed, nor any other error', async () => {
    const job = {
      id: 'job-2',
      moveToDelayed: vi.fn(async () => {
        throw new Error('redis down');
      }),
    } as unknown as Job;

    await expect(
      runWithDatabaseSlotTicketReturn({
        job,
        token: 'token',
        queueName: 'instagram-send-fast',
        callback: async () => {
          throw new WorkerDatabaseSlotUnavailableError('instagram-sending', 2_000);
        },
      }),
    ).rejects.toThrow('redis down');
    await expect(
      runWithDatabaseSlotTicketReturn({
        job,
        token: 'token',
        queueName: 'instagram-send-fast',
        callback: async () => {
          throw new Error('meta down');
        },
      }),
    ).rejects.toThrow('meta down');

    expect(recordWorkerDatabaseSlotGivenBack).not.toHaveBeenCalled();
  });
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Worker } from 'bullmq';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import type { WorkerHandle } from '@/infrastructure/queue/bootstrap.js';
import {
  getShutdownTimeoutMs,
  resetShutdownBudgetForTests,
  startShutdownBudget,
} from '@/infrastructure/queue/worker-runtime/shutdown-timing.util.js';
import { drainWorkerHandles } from '@/infrastructure/queue/worker-runtime/worker-close.util.js';
import {
  awaitStartedWork,
  countStartedWork,
  resetStartedWorkForTests,
  startWorkUnlessDraining,
} from '@/infrastructure/queue/worker-runtime/worker-drain.util.js';

/** A promise and the hand that settles it. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/** A worker handle whose BullMQ close resolves when `closed` does, recording it in `events`. */
function fakeHandle({
  events,
  closed = Promise.resolve(),
}: {
  events: string[];
  closed?: Promise<void>;
}): WorkerHandle & { worker: { close: ReturnType<typeof vi.fn> } } {
  const close = vi.fn(async () => {
    events.push('worker.close called');
    await closed;
    events.push('worker closed');
  });
  return {
    worker: { close, name: 'q' } as unknown as Worker & { close: ReturnType<typeof vi.fn> },
    queueName: 'q',
    close: async () => {},
  } as unknown as WorkerHandle & { worker: { close: ReturnType<typeof vi.fn> } };
}

/**
 * The deploy drain (fix-dm-engine-hardening K6, SNM8, WC-10, A5; AC-7): once shutdown begins no
 * new started work runs, started work is awaited within the one 15 s budget, and the pools close
 * after the drain.
 */
describe('the worker drain', () => {
  beforeEach(() => {
    resetShutdownBudgetForTests();
    resetStartedWorkForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    resetShutdownBudgetForTests();
    resetStartedWorkForTests();
  });

  it('starts work and keeps it in the registry until it settles, rejections included', async () => {
    const first = deferred();
    const started = startWorkUnlessDraining(async () => {
      await first.promise;
      return 'sent';
    });
    const failing = startWorkUnlessDraining(async () => {
      throw new Error('meta down');
    });
    expect(started).not.toBeNull();
    await expect(failing).rejects.toThrow('meta down');
    expect(countStartedWork()).toBe(1);
    first.resolve();
    await expect(started).resolves.toBe('sent');
    await Promise.resolve();
    expect(countStartedWork()).toBe(0);
  });

  it('takes no new work once shutdown began: the work never runs (unstarted work is put back by its caller)', () => {
    startShutdownBudget();
    const work = vi.fn(async () => 'sent');
    expect(startWorkUnlessDraining(work)).toBeNull();
    expect(work).not.toHaveBeenCalled();
    expect(countStartedWork()).toBe(0);
  });

  it('awaits the started work, and stops waiting at its budget with the unfinished count', async () => {
    vi.useFakeTimers();
    const finishing = deferred();
    startWorkUnlessDraining(() => finishing.promise);
    startWorkUnlessDraining(() => new Promise<void>(() => {}));
    const waited = awaitStartedWork({ timeoutMilliseconds: 15_000 });
    finishing.resolve();
    await vi.advanceTimersByTimeAsync(14_999);
    let answer: { startedCount: number; unfinishedCount: number } | undefined;
    void waited.then((value) => {
      answer = value;
    });
    await Promise.resolve();
    expect(answer).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(await waited).toEqual({ startedCount: 2, unfinishedCount: 1 });
  });

  it('answers at once when nothing started', async () => {
    expect(await awaitStartedWork({ timeoutMilliseconds: 15_000 })).toEqual({
      startedCount: 0,
      unfinishedCount: 0,
    });
  });

  it('drains in order: every worker stops taking jobs, the started call and its save finish, then the pools close', async () => {
    const events: string[] = [];
    const call = deferred();
    startWorkUnlessDraining(async () => {
      events.push('call started');
      await call.promise;
      events.push('call saved');
    });
    const workerClosed = deferred();
    const handles = [fakeHandle({ events, closed: workerClosed.promise }), fakeHandle({ events })];
    startShutdownBudget();
    const drained = drainWorkerHandles(handles).then(() => events.push('pools closed'));
    await Promise.resolve();
    // Both workers were told to close (BullMQ takes no new job) before anything finished.
    expect(handles.every((handle) => handle.worker.close.mock.calls.length === 1)).toBe(true);
    expect(startWorkUnlessDraining(async () => events.push('late call'))).toBeNull();
    call.resolve();
    await Promise.resolve();
    expect(events).not.toContain('pools closed');
    workerClosed.resolve();
    await drained;
    expect(events.indexOf('call saved')).toBeLessThan(events.indexOf('pools closed'));
    expect(events.lastIndexOf('worker closed')).toBeLessThan(events.indexOf('pools closed'));
    expect(events).not.toContain('late call');
  });

  it('keeps to the one shutdown budget: a call that never ends is left after the 15 s budget', async () => {
    vi.useFakeTimers();
    startWorkUnlessDraining(() => new Promise<void>(() => {}));
    startShutdownBudget();
    let isDrained = false;
    const drained = drainWorkerHandles([fakeHandle({ events: [] })]).then(() => {
      isDrained = true;
    });
    await vi.advanceTimersByTimeAsync(getShutdownTimeoutMs() - 1);
    expect(isDrained).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await drained;
    expect(isDrained).toBe(true);
  });

  it('the worker process drains before it closes any queue or pool', () => {
    const source = readFileSync(join(process.cwd(), 'src/worker.ts'), 'utf8');
    const drainAt = source.indexOf('await drainWorkerHandles(workers)');
    expect(drainAt).toBeGreaterThan(-1);
    for (const close of ['closeDeadLetterQueues()', 'closeRedis()', 'closeDatabase()']) {
      expect(source.indexOf(close, drainAt)).toBeGreaterThan(drainAt);
    }
  });
});

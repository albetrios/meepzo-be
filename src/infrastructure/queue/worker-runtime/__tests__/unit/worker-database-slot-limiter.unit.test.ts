import { DelayedError, type Job } from 'bullmq';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  getWorkerDatabaseSlotLimiter,
  runWithDatabaseSlotTicketReturn,
  WorkerDatabaseSlotLimiter,
  WorkerDatabaseSlotUnavailableError,
} from '@/infrastructure/queue/worker-runtime/worker-database-slot-limiter.js';

/** A promise and the function that settles it — a unit of work the test finishes by hand. */
function deferred(): { promise: Promise<void>; finish: () => void } {
  let finish: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return { promise, finish };
}

describe('WorkerDatabaseSlotLimiter (SN24, P91)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('never lets more units of work hold a slot than its size', async () => {
    const limiter = new WorkerDatabaseSlotLimiter('test-cap', 2);
    let holding = 0;
    let peak = 0;
    const unit = () =>
      limiter.runInSlot({
        waitMilliseconds: 1_000,
        // A repair unit may use every slot; claims keep the last one free (K5, below).
        priority: 'repair',
        callback: async () => {
          holding += 1;
          peak = Math.max(peak, holding);
          await new Promise((resolve) => setTimeout(resolve, 10));
          holding -= 1;
        },
      });
    await Promise.all(Array.from({ length: 10 }, unit));
    expect(peak).toBe(2);
    expect(limiter.inUse).toBe(0);
    expect(limiter.waiting).toBe(0);
  });

  it('hands a released slot to the oldest waiter first', async () => {
    const limiter = new WorkerDatabaseSlotLimiter('test-order', 1);
    const first = deferred();
    const order: string[] = [];
    const holder = limiter.runInSlot({ callback: () => first.promise });
    const second = limiter.runInSlot({ callback: async () => void order.push('second') });
    const third = limiter.runInSlot({ callback: async () => void order.push('third') });
    expect(limiter.waiting).toBe(2);
    first.finish();
    await Promise.all([holder, second, third]);
    expect(order).toEqual(['second', 'third']);
  });

  it('gives up after the wait, leaves the line, and the held slot is unaffected', async () => {
    vi.useFakeTimers();
    const limiter = new WorkerDatabaseSlotLimiter('test-wait', 1);
    const first = deferred();
    const holder = limiter.runInSlot({ callback: () => first.promise });
    const waiting = limiter.runInSlot({ callback: async () => 'never' });
    const outcome = expect(waiting).rejects.toBeInstanceOf(WorkerDatabaseSlotUnavailableError);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(limiter.waiting).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await outcome;
    expect(limiter.waiting).toBe(0);
    expect(limiter.inUse).toBe(1);
    first.finish();
    await holder;
    expect(limiter.inUse).toBe(0);
  });

  it('releases the slot when the unit of work fails', async () => {
    const limiter = new WorkerDatabaseSlotLimiter('test-failure', 1);
    await expect(
      limiter.runInSlot({
        callback: async () => {
          throw new Error('database down');
        },
      }),
    ).rejects.toThrow('database down');
    expect(limiter.inUse).toBe(0);
  });

  it('keeps one limiter per name in a process', () => {
    const first = getWorkerDatabaseSlotLimiter({ name: 'test-shared', size: 4 });
    expect(getWorkerDatabaseSlotLimiter({ name: 'test-shared', size: 4 })).toBe(first);
    expect(getWorkerDatabaseSlotLimiter({ name: 'test-shared', size: 9 }).size).toBe(4);
    expect(() => new WorkerDatabaseSlotLimiter('test-zero', 0)).toThrow();
  });

  it('keeps the first organization limit and logs a later call that asks for another, as it does a size', async () => {
    const { logger } = await import('@/shared/utils/infrastructure/logger.util.js');
    const warn = vi.mocked(logger.warn);
    warn.mockClear();
    const first = getWorkerDatabaseSlotLimiter({
      name: 'test-organization-limit',
      size: 4,
      organizationLimit: 2,
    });
    expect(
      getWorkerDatabaseSlotLimiter({
        name: 'test-organization-limit',
        size: 4,
        organizationLimit: 2,
      }),
    ).toBe(first);
    expect(warn).not.toHaveBeenCalled();

    const later = getWorkerDatabaseSlotLimiter({
      name: 'test-organization-limit',
      size: 4,
      organizationLimit: 3,
    });
    expect(later).toBe(first);
    expect(later.organizationLimit).toBe(2);
    expect(warn).toHaveBeenCalledWith(
      {
        limiterName: 'test-organization-limit',
        organizationLimit: 2,
        requestedOrganizationLimit: 3,
      },
      'worker.database_slot_limiter.organization_limit_mismatch',
    );

    warn.mockClear();
    getWorkerDatabaseSlotLimiter({ name: 'test-organization-limit', size: 4 });
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ organizationLimit: 2, requestedOrganizationLimit: null }),
      'worker.database_slot_limiter.organization_limit_mismatch',
    );
  });
});

/**
 * fix-dm-engine-hardening K5 (`FAIR_SENDING_ENABLED`, on in the harness): strict priority classes
 * (result › repair › claim › intake), round-robin by organization inside a class, and the last
 * slot kept for repair.
 */
describe('WorkerDatabaseSlotLimiter priority classes (K5)', () => {
  it('a released slot goes to the highest class waiting, whatever came first', async () => {
    const limiter = new WorkerDatabaseSlotLimiter('test-priority', 1);
    const first = deferred();
    const order: string[] = [];
    const holder = limiter.runInSlot({ priority: 'result', callback: () => first.promise });
    const run = (priority: 'result' | 'repair' | 'claim' | 'intake') =>
      limiter.runInSlot({ priority, callback: async () => void order.push(priority) });
    const units = [run('intake'), run('claim'), run('repair'), run('result')];
    first.finish();
    await Promise.all([holder, ...units]);
    expect(order).toEqual(['result', 'repair', 'claim', 'intake']);
  });

  it('inside a class, organizations take turns — one burst never holds another back', async () => {
    const limiter = new WorkerDatabaseSlotLimiter('test-round-robin', 1);
    const first = deferred();
    const order: string[] = [];
    const holder = limiter.runInSlot({ priority: 'result', callback: () => first.promise });
    const run = (organizationKey: string) =>
      limiter.runInSlot({
        priority: 'claim',
        organizationKey,
        callback: async () => void order.push(organizationKey),
      });
    const units = [run('a'), run('a'), run('a'), run('b'), run('c')];
    first.finish();
    await Promise.all([holder, ...units]);
    expect(order).toEqual(['a', 'b', 'c', 'a', 'a']);
  });

  it('claims and intake never take the last free slot; a repair unit does', async () => {
    const limiter = new WorkerDatabaseSlotLimiter('test-reserve', 2);
    const first = deferred();
    const holder = limiter.runInSlot({ priority: 'claim', callback: () => first.promise });
    const claim = limiter.runInSlot({
      priority: 'claim',
      waitMilliseconds: 1_000,
      callback: async () => 'claim',
    });
    expect(limiter.waiting).toBe(1);
    expect(await limiter.runInSlot({ priority: 'repair', callback: async () => 'repair' })).toBe(
      'repair',
    );
    expect(limiter.waiting).toBe(1);
    first.finish();
    expect(await claim).toBe('claim');
    await holder;
    expect(limiter.inUse).toBe(0);
  });
});

/**
 * fix-dm-engine-hardening WH3, D20 (`FAIR_SENDING_ENABLED`, on in the harness): a limiter built
 * with an `organizationLimit` never lets one organization hold more slots at once; the others go
 * past its waiting units.
 */
describe('WorkerDatabaseSlotLimiter organization limit (WH3)', () => {
  it('one organization holds at most its limit; another organization takes the free slots at once', async () => {
    const limiter = new WorkerDatabaseSlotLimiter('test-organization-limit', 4, {
      organizationLimit: 2,
    });
    const viral = deferred();
    let viralHolding = 0;
    let viralPeak = 0;
    const viralUnit = () =>
      limiter.runInSlot({
        priority: 'result',
        organizationKey: 'viral',
        waitMilliseconds: 1_000,
        callback: async () => {
          viralHolding += 1;
          viralPeak = Math.max(viralPeak, viralHolding);
          await viral.promise;
          viralHolding -= 1;
        },
      });
    const viralUnits = Array.from({ length: 6 }, viralUnit);
    expect(limiter.inUse).toBe(2);
    expect(limiter.waiting).toBe(4);
    // Two slots stay free for everyone else, past the viral organization's line.
    const quiet = await Promise.all([
      limiter.runInSlot({
        priority: 'result',
        organizationKey: 'quiet',
        callback: async () => 'a',
      }),
      limiter.runInSlot({
        priority: 'result',
        organizationKey: 'other',
        callback: async () => 'b',
      }),
    ]);
    expect(quiet).toEqual(['a', 'b']);
    viral.finish();
    await Promise.all(viralUnits);
    expect(viralPeak).toBe(2);
    expect(limiter.inUse).toBe(0);
    expect(limiter.waiting).toBe(0);
  });

  it("a unit over its organization's limit waits out its time and fails — never takes another's slot", async () => {
    vi.useFakeTimers();
    const limiter = new WorkerDatabaseSlotLimiter('test-organization-limit-wait', 8, {
      organizationLimit: 2,
    });
    const held = deferred();
    const holders = [0, 1].map(() =>
      limiter.runInSlot({
        priority: 'result',
        organizationKey: 'viral',
        callback: () => held.promise,
      }),
    );
    const third = limiter.runInSlot({
      priority: 'result',
      organizationKey: 'viral',
      waitMilliseconds: 2_000,
      callback: async () => 'third',
    });
    const outcome = expect(third).rejects.toBeInstanceOf(WorkerDatabaseSlotUnavailableError);
    await vi.advanceTimersByTimeAsync(2_000);
    await outcome;
    expect(limiter.inUse).toBe(2);
    held.finish();
    await Promise.all(holders);
    expect(limiter.inUse).toBe(0);
  });

  it('a slot of the organization coming free goes to its own oldest waiter', async () => {
    const limiter = new WorkerDatabaseSlotLimiter('test-organization-limit-handover', 3, {
      organizationLimit: 1,
    });
    const first = deferred();
    const order: string[] = [];
    const holder = limiter.runInSlot({
      priority: 'result',
      organizationKey: 'a',
      callback: () => first.promise,
    });
    const run = (label: string) =>
      limiter.runInSlot({
        priority: 'result',
        organizationKey: 'a',
        callback: async () => void order.push(label),
      });
    const units = [run('second'), run('third')];
    expect(limiter.waiting).toBe(2);
    first.finish();
    await Promise.all([holder, ...units]);
    expect(order).toEqual(['second', 'third']);
  });

  it('without the flag there is no organization limit (today: first come)', async () => {
    const { getEnv } = await import('@/shared/config/env.config.js');
    const environment = getEnv();
    const saved = environment.FAIR_SENDING_ENABLED;
    environment.FAIR_SENDING_ENABLED = false;
    try {
      const limiter = new WorkerDatabaseSlotLimiter('test-organization-limit-off', 3, {
        organizationLimit: 1,
      });
      const held = deferred();
      const units = [0, 1, 2].map(() =>
        limiter.runInSlot({ organizationKey: 'viral', callback: () => held.promise }),
      );
      expect(limiter.inUse).toBe(3);
      held.finish();
      await Promise.all(units);
    } finally {
      environment.FAIR_SENDING_ENABLED = saved;
    }
  });

  it('refuses an organization limit below 1', () => {
    expect(
      () =>
        new WorkerDatabaseSlotLimiter('test-organization-limit-zero', 2, { organizationLimit: 0 }),
    ).toThrow();
  });
});

describe('runWithDatabaseSlotTicketReturn (AC-17.20)', () => {
  function fakeJob(): Job & { moveToDelayed: ReturnType<typeof vi.fn> } {
    return { id: 'ticket-1', moveToDelayed: vi.fn(async () => {}) } as unknown as Job & {
      moveToDelayed: ReturnType<typeof vi.fn>;
    };
  }

  it('puts the ticket back, delayed, with no try used, when no slot came free', async () => {
    const job = fakeJob();
    const before = Date.now();
    await expect(
      runWithDatabaseSlotTicketReturn({
        job,
        token: 'lock-token',
        queueName: 'instagram-send-slow',
        retryDelayMilliseconds: 5_000,
        callback: async () => {
          throw new WorkerDatabaseSlotUnavailableError('instagram-database', 2_000);
        },
      }),
    ).rejects.toBeInstanceOf(DelayedError);
    expect(job.moveToDelayed).toHaveBeenCalledTimes(1);
    const [delayedUntil, token] = job.moveToDelayed.mock.calls[0] as [number, string];
    expect(token).toBe('lock-token');
    expect(delayedUntil).toBeGreaterThanOrEqual(before + 5_000);
  });

  it('lets every other error through unchanged', async () => {
    const job = fakeJob();
    await expect(
      runWithDatabaseSlotTicketReturn({
        job,
        token: 'lock-token',
        queueName: 'instagram-send-slow',
        callback: async () => {
          throw new Error('meta refused');
        },
      }),
    ).rejects.toThrow('meta refused');
    expect(job.moveToDelayed).not.toHaveBeenCalled();
  });
});

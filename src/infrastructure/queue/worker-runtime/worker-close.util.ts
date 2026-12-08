import type { Worker } from 'bullmq';
import type { WorkerHandle } from '@/infrastructure/queue/bootstrap.js';
import { getRemainingShutdownBudgetMs } from '@/infrastructure/queue/worker-runtime/shutdown-timing.util.js';
import { awaitStartedWork } from '@/infrastructure/queue/worker-runtime/worker-drain.util.js';
import { sanitizeWorkerFailures } from '@/infrastructure/queue/worker-runtime/worker-failure-sanitizer.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';

/** Bounded close for bootstrap handles; falls back to handle.close() for scheduler-only handles. */
export async function closeWorkerHandle(handle: WorkerHandle): Promise<void> {
  if (handle.worker !== undefined && handle.queueName !== undefined) {
    await closeWorkerWithTimeout({
      worker: handle.worker,
      options: { queueName: handle.queueName },
    });
    return;
  }
  await handle.close();
}

/**
 * Drains this process's workers on shutdown (fix-dm-engine-hardening K6, SNM8, WC-10): every
 * handle closes — BullMQ takes no new job and waits for its active ones — while the started work
 * of `startWorkUnlessDraining` (a provider call and its save) is awaited, both within what is
 * left of the one shutdown budget. The caller closes its queues and pools after this returns.
 *
 * @remarks
 * - **Algorithm:** {@link closeWorkerHandle} for each handle and {@link awaitStartedWork} with
 *   {@link getRemainingShutdownBudgetMs}, all at once; settles when every part has.
 * - **Failure modes:** none — a handle whose close fails or times out is logged by
 *   {@link closeWorkerWithTimeout}; started work still running at the deadline is logged here and
 *   cut by the pool close that follows.
 * - **Side effects:** the closes; a `worker.shutdown.started_work` log line when started work was
 *   running.
 * - **Notes:** work that was claimed but not started yet sees the shutdown and puts itself back
 *   (the send core's drain, A5), so only started work holds the budget.
 */
export async function drainWorkerHandles(handles: readonly WorkerHandle[]): Promise<void> {
  const [, startedWork] = await Promise.all([
    Promise.allSettled(handles.map((handle) => closeWorkerHandle(handle))),
    awaitStartedWork({ timeoutMilliseconds: getRemainingShutdownBudgetMs() }),
  ]);
  if (startedWork.startedCount > 0) {
    const fields = { started: startedWork.startedCount, unfinished: startedWork.unfinishedCount };
    if (startedWork.unfinishedCount > 0) logger.warn(fields, 'worker.shutdown.started_work');
    else logger.info(fields, 'worker.shutdown.started_work');
  }
}

/**
 * Awaits `worker.close()` but rejects after {@link getShutdownTimeoutMs} so a stuck
 * processor (long external IO, network split) cannot stall the whole shutdown sequence.
 * Logs `worker.shutdown.timeout` on deadline expiry and `worker.close.timeout_or_error`
 * for any other rejection before rethrowing so the parent shutdown can decide whether to
 * force-exit. The pending timeout handle is always cleared in `finally` to avoid leaking
 * timers.
 */
export async function closeWorkerWithTimeout({
  worker,
  options,
}: {
  worker: Worker;
  options?: { timeoutMs?: number; queueName?: string } | undefined;
}): Promise<void> {
  const timeoutMs = options?.timeoutMs ?? getRemainingShutdownBudgetMs();
  const queueName = options?.queueName ?? worker.name;

  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      worker.close(),
      new Promise<never>((_resolve, reject) => {
        timeoutHandle = setTimeout(() => {
          reject(new Error(`worker.close exceeded ${String(timeoutMs)}ms for queue ${queueName}`));
        }, timeoutMs);
      }),
    ]);
  } catch (error) {
    const isTimeout = error instanceof Error && error.message.includes('worker.close exceeded');
    if (isTimeout) {
      logger.warn({ queueName, timeoutMs, error }, 'worker.shutdown.timeout');
    } else {
      logger.warn({ queueName, timeoutMs, error }, 'worker.close.timeout_or_error');
    }
    throw error;
  } finally {
    if (timeoutHandle !== undefined) {
      clearTimeout(timeoutHandle);
    }
  }
}

/**
 * Wraps a freshly constructed BullMQ {@link Worker} in the {@link WorkerHandle} contract
 * that bootstrap returns: `close()` delegates to {@link closeWorkerWithTimeout} so every
 * domain worker shuts down with the same bounded drain semantics, and the worker records a
 * database failure only in its sanitized form ({@link sanitizeWorkerFailures}, C-1) — so no bound
 * value reaches a failed job's `failedReason` or `stacktrace` in Redis.
 */
export function buildWorkerHandle({
  worker,
  queueName,
}: {
  worker: Worker;
  queueName: string;
}): WorkerHandle {
  sanitizeWorkerFailures(worker);
  return {
    worker,
    queueName,
    close: async () => closeWorkerWithTimeout({ worker, options: { queueName } }),
  };
}

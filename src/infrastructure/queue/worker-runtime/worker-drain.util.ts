import { hasShutdownStarted } from '@/infrastructure/queue/worker-runtime/shutdown-timing.util.js';

/**
 * The started work of this process (fix-dm-engine-hardening K6, SNM8): each entry settles when its
 * work ends, and removes itself then.
 */
const startedWork = new Set<Promise<void>>();

/**
 * Runs `work` as started work this process must let finish before its pools close
 * (fix-dm-engine-hardening K6, SNM8, WC-10) — or answers `null`, without running it, once
 * shutdown has begun.
 *
 * @remarks
 * - **Algorithm:** {@link hasShutdownStarted} → `null`; else `work()` runs and its promise is kept
 *   in the registry (entered before it runs) until it settles. The check and the registration
 *   happen in one synchronous step, so no work can start after {@link awaitStartedWork} has taken
 *   its look.
 * - **Failure modes:** `work`'s rejection reaches the caller as it is; the registry only waits.
 * - **Side effects:** the registry entry, removed when the work settles.
 * - **Notes:** for work that cannot be taken back once begun (a provider call and the save of its
 *   answer). A caller that gets `null` puts its claimed work back instead of starting it.
 */
export function startWorkUnlessDraining<T>(work: () => Promise<T>): Promise<T> | null {
  if (hasShutdownStarted()) return null;
  // Registered before the work runs, so a shutdown that begins inside its first step still sees it.
  let finish: () => void = () => {};
  const settled = new Promise<void>((resolve) => {
    finish = resolve;
  });
  startedWork.add(settled);
  void settled.then(() => {
    startedWork.delete(settled);
  });
  const running = runAsPromise(work);
  running.then(finish, finish);
  return running;
}

/**
 * Calls `work` now and answers its promise — a synchronous throw comes back as that promise's
 * rejection, the thrown value as it is, so the registry entry always settles.
 */
async function runAsPromise<T>(work: () => Promise<T>): Promise<T> {
  return await work();
}

/**
 * How many pieces of started work are still running in this process.
 *
 * @remarks
 * Algorithm: the registry's size. Failure modes: none. Side effects: none.
 */
export function countStartedWork(): number {
  return startedWork.size;
}

/**
 * Waits for the started work of this process to finish, at most `timeoutMilliseconds`
 * (fix-dm-engine-hardening K6, A5: within the existing shutdown budget).
 *
 * @remarks
 * - **Algorithm:** takes the registry as it is now, then races all of it against the timeout.
 *   Answers how many were running and how many were still running when it returned.
 * - **Failure modes:** none — a piece of work that rejects counts as finished.
 * - **Side effects:** a timer, always cleared.
 * - **Notes:** the shutdown sequence calls it with what is left of its budget, before the pools
 *   close; work still running at the deadline is cut by the pool close (its message ends `unknown`
 *   through the repair, as before).
 */
export async function awaitStartedWork({
  timeoutMilliseconds,
}: {
  timeoutMilliseconds: number;
}): Promise<{ startedCount: number; unfinishedCount: number }> {
  const running = [...startedWork];
  if (running.length === 0) return { startedCount: 0, unfinishedCount: 0 };
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.all(running),
      new Promise<void>((resolve) => {
        timeoutHandle = setTimeout(resolve, timeoutMilliseconds);
      }),
    ]);
  } finally {
    if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);
  }
  const unfinishedCount = running.filter((entry) => startedWork.has(entry)).length;
  return { startedCount: running.length, unfinishedCount };
}

/**
 * Test-only: forget the started work (a test's never-ending call would otherwise stay listed).
 *
 * @remarks
 * Algorithm: clears the registry. Failure modes: none. Side effects: the registry.
 */
export function resetStartedWorkForTests(): void {
  startedWork.clear();
}

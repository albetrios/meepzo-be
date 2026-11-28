import { randomInt } from 'node:crypto';

const DEFAULT_JITTER_RATIO = 0.2;

/**
 * How a backoff delay is spread (fix-dm-engine-hardening K4): `{ ratio }` adds up to `ratio` of the
 * exponential delay on top of it (the default, 20 %); `'full'` draws the whole delay at random
 * between 0 and the exponential delay ("full jitter"), so many callers that failed together never
 * come back together.
 */
export type BackoffJitter = 'full' | { ratio: number };

/**
 * Knobs for {@link retryWithBackoff}. `maxDelayMs` caps exponential growth (defaults to
 * `baseDelayMs * 8`); `jitterRatio` adds proportional randomness so synchronized clients
 * do not retry in lockstep (`jitter: 'full'` draws the whole delay instead); `deadlineAt` (epoch
 * ms) caps every delay at the time left and stops retrying once it has passed; `shouldRetry`
 * decides per-error whether to keep going (default retries everything).
 */
export interface RetryWithBackoffOptions {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs?: number;
  jitterRatio?: number;
  jitter?: BackoffJitter;
  deadlineAt?: number;
  shouldRetry?: (error: unknown) => boolean;
}

/**
 * The wait before retry number `attempt` (1 = the first retry): `baseDelayMs · 2^(attempt − 1)`,
 * capped at `maxDelayMs`, spread by `jitter`, and never past `deadlineAt` (fix-dm-engine-hardening
 * K4, SN8 — the one backoff formula; {@link retryWithBackoff} and a ticket's put-back both read it).
 *
 * @remarks
 * - **Algorithm:** the exponential step, capped; `{ ratio }` adds `randomInt(step · ratio)`, `'full'`
 *   draws `randomInt(0 … step)`; then `min(delay, deadlineAt − now)`, never below 0.
 * - **Failure modes:** none — a non-positive base reads as 0.
 * - **Side effects:** none but the random draw.
 * - **Notes:** a deadline already passed answers 0: the caller acts at once (the sending fallback
 *   past the chat window's margin).
 */
export function computeBackoffDelayMilliseconds({
  attempt,
  baseDelayMs,
  maxDelayMs = baseDelayMs * 8,
  jitter = { ratio: DEFAULT_JITTER_RATIO },
  deadlineAt,
  now = Date.now(),
}: {
  attempt: number;
  baseDelayMs: number;
  maxDelayMs?: number | undefined;
  jitter?: BackoffJitter | undefined;
  deadlineAt?: number | undefined;
  now?: number | undefined;
}): number {
  const step = Math.max(
    0,
    Math.min(Math.max(baseDelayMs, 0) * 2 ** Math.max(attempt - 1, 0), maxDelayMs),
  );
  const delay =
    jitter === 'full'
      ? randomInt(Math.floor(step) + 1)
      : step + randomInt(Math.max(1, Math.floor(step * jitter.ratio)));
  if (deadlineAt === undefined) return delay;
  return Math.max(0, Math.min(delay, deadlineAt - now));
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

/**
 * Retries an async operation with exponential backoff and jitter
 * ({@link computeBackoffDelayMilliseconds}); with `deadlineAt` no wait runs past it and no retry
 * starts at or after it — checked before the wait and again after it, since a wait capped at the
 * deadline ends exactly on it (the last error is thrown). The full retry loop should run inside a
 * single circuit-breaker `execute()` call.
 */
export async function retryWithBackoff<T>({
  operation,
  options,
}: {
  operation: () => Promise<T>;
  options: RetryWithBackoffOptions;
}): Promise<T> {
  const {
    maxAttempts,
    baseDelayMs,
    maxDelayMs = baseDelayMs * 8,
    jitterRatio = DEFAULT_JITTER_RATIO,
    jitter = { ratio: jitterRatio },
    deadlineAt,
    shouldRetry = () => true,
  } = options;

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      const isPastDeadline = deadlineAt !== undefined && Date.now() >= deadlineAt;
      if (attempt >= maxAttempts || isPastDeadline || !shouldRetry(error)) {
        throw error;
      }
      await sleep(
        computeBackoffDelayMilliseconds({ attempt, baseDelayMs, maxDelayMs, jitter, deadlineAt }),
      );
      // The wait is capped at the deadline, so it can end exactly on it: no retry starts then.
      if (deadlineAt !== undefined && Date.now() >= deadlineAt) throw error;
    }
  }
  throw lastError;
}

/**
 * Heuristic for "this error is probably worth retrying": matches `AbortError`/`TimeoutError`
 * names plus common substring fingerprints for fetch failures, socket resets, DNS
 * timeouts, and generic timeouts. Used as the default `shouldRetry` predicate by
 * outbound integrations.
 */
export function isTransientNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'AbortError' || error.name === 'TimeoutError') return true;
  const message = error.message.toLowerCase();
  return (
    message.includes('fetch failed') ||
    message.includes('network') ||
    message.includes('econnreset') ||
    message.includes('etimedout') ||
    message.includes('socket') ||
    message.includes('timeout')
  );
}

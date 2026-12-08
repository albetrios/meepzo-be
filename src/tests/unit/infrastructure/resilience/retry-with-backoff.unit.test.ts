import { describe, it, expect, vi } from 'vitest';
import {
  computeBackoffDelayMilliseconds,
  isTransientNetworkError,
  retryWithBackoff,
} from '@/infrastructure/resilience/retry-with-backoff.util.js';

describe('retryWithBackoff', () => {
  it('should retry transient failures then succeed', async () => {
    const operation = vi
      .fn()
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockResolvedValueOnce('ok');

    const result = await retryWithBackoff({
      operation,
      options: {
        maxAttempts: 3,
        baseDelayMs: 1,
      },
    });

    expect(result).toBe('ok');
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it('should not retry when shouldRetry returns false', async () => {
    const operation = vi.fn().mockRejectedValue(new Error('validation'));

    await expect(
      retryWithBackoff({
        operation,
        options: {
          maxAttempts: 3,
          baseDelayMs: 1,
          shouldRetry: () => false,
        },
      }),
    ).rejects.toThrow('validation');
    expect(operation).toHaveBeenCalledTimes(1);
  });
});

describe('isTransientNetworkError', () => {
  it('should detect common network error messages', () => {
    expect(isTransientNetworkError(new Error('fetch failed'))).toBe(true);
    expect(isTransientNetworkError(new Error('ECONNRESET'))).toBe(true);
    const timeoutError = new Error('timed out');
    timeoutError.name = 'TimeoutError';
    expect(isTransientNetworkError(timeoutError)).toBe(true);
    expect(isTransientNetworkError(new Error('invalid email'))).toBe(false);
  });
});

/** fix-dm-engine-hardening K4, SN8: the one backoff formula, with full jitter and a deadline. */
describe('computeBackoffDelayMilliseconds', () => {
  it('full jitter draws between 0 and the capped exponential step', () => {
    for (let attempt = 1; attempt <= 12; attempt += 1) {
      const delay = computeBackoffDelayMilliseconds({
        attempt,
        baseDelayMs: 5_000,
        maxDelayMs: 600_000,
        jitter: 'full',
      });
      expect(delay).toBeGreaterThanOrEqual(0);
      expect(delay).toBeLessThanOrEqual(Math.min(5_000 * 2 ** (attempt - 1), 600_000));
    }
  });

  it('full jitter spreads callers that failed together', () => {
    const delays = new Set(
      Array.from({ length: 50 }, () =>
        computeBackoffDelayMilliseconds({ attempt: 6, baseDelayMs: 5_000, jitter: 'full' }),
      ),
    );
    expect(delays.size).toBeGreaterThan(10);
  });

  it('the deadline caps the delay, and a passed deadline answers 0', () => {
    const now = 1_000_000;
    expect(
      computeBackoffDelayMilliseconds({
        attempt: 10,
        baseDelayMs: 5_000,
        maxDelayMs: 600_000,
        jitter: { ratio: 0 },
        deadlineAt: now + 1_234,
        now,
      }),
    ).toBeLessThanOrEqual(1_234);
    expect(
      computeBackoffDelayMilliseconds({
        attempt: 1,
        baseDelayMs: 5_000,
        deadlineAt: now - 1,
        now,
      }),
    ).toBe(0);
  });

  it('retryWithBackoff stops at a passed deadline', async () => {
    const operation = vi.fn().mockRejectedValue(new Error('fetch failed'));
    await expect(
      retryWithBackoff({
        operation,
        options: { maxAttempts: 5, baseDelayMs: 1, deadlineAt: Date.now() - 1 },
      }),
    ).rejects.toThrow('fetch failed');
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('retryWithBackoff starts no retry when the wait capped at the deadline ends exactly on it', async () => {
    vi.useFakeTimers({ now: 10_000 });
    try {
      const operation = vi.fn().mockRejectedValue(new Error('fetch failed'));
      const outcome = retryWithBackoff({
        operation,
        // The first backoff (1 s, plus jitter) is capped at the 500 ms left, so the wait ends at
        // the deadline itself.
        options: { maxAttempts: 5, baseDelayMs: 1_000, deadlineAt: 10_500 },
      }).then(
        () => null,
        (error: unknown) => error,
      );
      await vi.advanceTimersByTimeAsync(500);
      expect(Date.now()).toBe(10_500);
      expect(await outcome).toEqual(new Error('fetch failed'));
      expect(operation).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('retryWithBackoff still retries when the wait ends before the deadline', async () => {
    vi.useFakeTimers({ now: 10_000 });
    try {
      const operation = vi
        .fn()
        .mockRejectedValueOnce(new Error('fetch failed'))
        .mockResolvedValueOnce('ok');
      const outcome = retryWithBackoff({
        operation,
        options: { maxAttempts: 5, baseDelayMs: 100, jitter: { ratio: 0 }, deadlineAt: 20_000 },
      });
      await vi.advanceTimersByTimeAsync(100);
      expect(await outcome).toBe('ok');
      expect(operation).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

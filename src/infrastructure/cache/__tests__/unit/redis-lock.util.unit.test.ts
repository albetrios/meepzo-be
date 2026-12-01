import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('@/infrastructure/cache/redis.client.js', () => ({
  redisConnection: {
    set: vi.fn(),
    eval: vi.fn(),
  },
}));

vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { redisConnection } from '@/infrastructure/cache/redis.client.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { mockedRedisSet } from '@/tests/helpers/redis-mock.helper.js';
import {
  RedisLockUnavailableError,
  withRedisLock,
} from '@/infrastructure/cache/redis-lock.util.js';

describe('withRedisLock', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(redisConnection.eval).mockResolvedValue(1 as never);
  });

  it('acquires the lock, runs fn, and releases via the nonce-guarded Lua', async () => {
    mockedRedisSet(redisConnection.set).mockResolvedValue('OK');

    const result = await withRedisLock({
      options: { key: 'lock:a', ttlSeconds: 10 },
      fn: async () => 'value',
    });

    expect(result).toBe('value');
    const setArgs = mockedRedisSet(redisConnection.set).mock.calls[0]!;
    expect(setArgs[0]).toBe('lock:a');
    expect(setArgs[2]).toBe('EX');
    expect(setArgs[3]).toBe(10);
    expect(setArgs[4]).toBe('NX');
    // Release runs the compare-and-del Lua with the same nonce written on acquire.
    const evalArgs = vi.mocked(redisConnection.eval).mock.calls[0]!;
    expect(String(evalArgs[0])).toContain("redis.call('DEL', KEYS[1])");
    expect(evalArgs[2]).toBe('lock:a');
    expect(evalArgs[3]).toBe(setArgs[1]); // nonce round-trips
  });

  it('releases the lock even when fn throws', async () => {
    mockedRedisSet(redisConnection.set).mockResolvedValue('OK');

    await expect(
      withRedisLock({
        options: { key: 'lock:b', ttlSeconds: 10 },
        fn: async () => {
          throw new Error('boom');
        },
      }),
    ).rejects.toThrow('boom');

    expect(redisConnection.eval).toHaveBeenCalledTimes(1);
  });

  it('fails fast with RedisLockUnavailableError on contention when waitTimeoutMs is 0', async () => {
    mockedRedisSet(redisConnection.set).mockResolvedValue(null); // NX fails — lock held

    await expect(
      withRedisLock({ options: { key: 'lock:c', ttlSeconds: 10 }, fn: async () => 'never' }),
    ).rejects.toBeInstanceOf(RedisLockUnavailableError);
    // fn never runs, so no release either.
    expect(redisConnection.eval).not.toHaveBeenCalled();
  });

  it('waits and acquires once the lock frees within waitTimeoutMs', async () => {
    mockedRedisSet(redisConnection.set).mockResolvedValueOnce(null).mockResolvedValue('OK');

    const result = await withRedisLock({
      options: { key: 'lock:d', ttlSeconds: 10, waitTimeoutMs: 200, pollIntervalMs: 10 },
      fn: async () => 'acquired',
    });

    expect(result).toBe('acquired');
    expect(mockedRedisSet(redisConnection.set).mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('propagates a Redis error while acquiring by default', async () => {
    mockedRedisSet(redisConnection.set).mockRejectedValue(new Error('redis down'));
    const fn = vi.fn(async () => 'value');

    await expect(withRedisLock({ options: { key: 'lock:e', ttlSeconds: 10 }, fn })).rejects.toThrow(
      'redis down',
    );
    expect(fn).not.toHaveBeenCalled();
  });

  it('with failOpen, runs fn without the lock when Redis fails while acquiring — logged, then the compare-and-del tried after fn (P-D13)', async () => {
    mockedRedisSet(redisConnection.set).mockRejectedValue(new Error('redis timeout'));
    const fn = vi.fn(async () => {
      expect(redisConnection.eval).not.toHaveBeenCalled();
      return 'value';
    });

    const result = await withRedisLock({
      options: { key: 'lock:f', ttlSeconds: 10, failOpen: true },
      fn,
    });

    expect(result).toBe('value');
    expect(fn).toHaveBeenCalledOnce();
    expect(logger.warn).toHaveBeenCalledWith(
      { key: 'lock:f', errorName: 'Error' },
      'redis-lock.acquire.failed_open',
    );
    // The SET may have landed before its reply was lost: released by the same nonce, best-effort.
    const setArgs = mockedRedisSet(redisConnection.set).mock.calls[0]!;
    const evalArgs = vi.mocked(redisConnection.eval).mock.calls[0]!;
    expect(redisConnection.eval).toHaveBeenCalledOnce();
    expect(evalArgs[2]).toBe('lock:f');
    expect(evalArgs[3]).toBe(setArgs[1]);
  });

  it('with failOpen, a failing best-effort release is logged and never masks fn’s result or error (P-D13)', async () => {
    mockedRedisSet(redisConnection.set).mockRejectedValue(new Error('redis timeout'));
    vi.mocked(redisConnection.eval).mockRejectedValue(new Error('redis timeout'));

    const result = await withRedisLock({
      options: { key: 'lock:h', ttlSeconds: 10, failOpen: true },
      fn: async () => 'value',
    });
    expect(result).toBe('value');
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'lock:h' }),
      'redis-lock.release.failed',
    );

    await expect(
      withRedisLock({
        options: { key: 'lock:h', ttlSeconds: 10, failOpen: true },
        fn: async () => {
          throw new Error('boom');
        },
      }),
    ).rejects.toThrow('boom');
    expect(redisConnection.eval).toHaveBeenCalledTimes(2);
  });

  it('with failOpen, still refuses on contention and lets fn errors through', async () => {
    mockedRedisSet(redisConnection.set).mockResolvedValueOnce(null);
    await expect(
      withRedisLock({
        options: { key: 'lock:g', ttlSeconds: 10, failOpen: true },
        fn: async () => 'value',
      }),
    ).rejects.toBeInstanceOf(RedisLockUnavailableError);

    mockedRedisSet(redisConnection.set).mockResolvedValueOnce('OK');
    await expect(
      withRedisLock({
        options: { key: 'lock:g', ttlSeconds: 10, failOpen: true },
        fn: async () => {
          throw new Error('boom');
        },
      }),
    ).rejects.toThrow('boom');
    expect(redisConnection.eval).toHaveBeenCalledTimes(1);
  });
});

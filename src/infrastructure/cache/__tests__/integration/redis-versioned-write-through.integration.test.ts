import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp } from '@/tests/helpers/test-app.js';
import {
  invalidateTombstonedCacheEntry,
  readTombstonedCacheEntry,
  writeThroughVersionedCacheEntry,
} from '@/infrastructure/cache/redis-tombstone-cache.util.js';

describe('writeThroughVersionedCacheEntry — integration (fix-dm-engine-hardening K10)', () => {
  let app: FastifyInstance;

  // The app connects the shared Redis client.
  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  const write = (key: string, value: string, version: number) =>
    writeThroughVersionedCacheEntry({ key, value, version, ttlSeconds: 30, metricName: 'test' });
  const read = (key: string) => readTombstonedCacheEntry({ key, metricName: 'test' });

  it('writes a first value and reads it back', async () => {
    const key = `test:versioned:${randomUUID()}`;
    expect(await write(key, 'one', 100)).toBe(true);
    expect(await read(key)).toBe('one');
  });

  it('keeps the newer value when an older writer lands last', async () => {
    const key = `test:versioned:${randomUUID()}`;
    expect(await write(key, 'newer', 200)).toBe(true);
    expect(await write(key, 'older', 150)).toBe(false);
    expect(await write(key, 'same', 200)).toBe(false);
    expect(await read(key)).toBe('newer');
  });

  it('replaces a tombstone with a newer version', async () => {
    const key = `test:versioned:${randomUUID()}`;
    await write(key, 'first', 1);
    await invalidateTombstonedCacheEntry({ key, ttlSeconds: 30, metricName: 'test' });
    expect(await read(key)).toBeNull();
    expect(await write(key, 'second', 2)).toBe(true);
    expect(await read(key)).toBe('second');
  });
});

import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp } from '@/tests/helpers/test-app.js';
import {
  invalidateTombstonedCacheEntry,
  populateTombstonedCacheEntry,
  readTombstonedCacheEntry,
  writeThroughVersionedCacheEntry,
} from '@/infrastructure/cache/redis-tombstone-cache.util.js';

describe('writeThroughVersionedCacheEntry and the versioned populate — integration (fix-dm-engine-hardening K10)', () => {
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

  const populate = (key: string, value: string, version: number) =>
    populateTombstonedCacheEntry({ key, value, version, ttlSeconds: 30, metricName: 'test' });

  it('a versioned populate stamps its version: an older write-through after it is refused, a newer one wins', async () => {
    const key = `test:versioned:${randomUUID()}`;
    await populate(key, 'populated', 300);
    expect(await read(key)).toBe('populated');
    expect(await write(key, 'older', 250)).toBe(false);
    expect(await read(key)).toBe('populated');
    expect(await write(key, 'newer', 301)).toBe(true);
    expect(await read(key)).toBe('newer');
  });

  it('a versioned populate is still NX: it never replaces a value or a tombstone', async () => {
    const present = `test:versioned:${randomUUID()}`;
    await write(present, 'written', 100);
    await populate(present, 'populated', 500);
    expect(await read(present)).toBe('written');

    const tombstoned = `test:versioned:${randomUUID()}`;
    await invalidateTombstonedCacheEntry({ key: tombstoned, ttlSeconds: 30, metricName: 'test' });
    await populate(tombstoned, 'stale', 500);
    expect(await read(tombstoned)).toBeNull();
  });

  it('a versioned populate older than the stored version writes nothing', async () => {
    const key = `test:versioned:${randomUUID()}`;
    await write(key, 'newer', 400);
    await invalidateTombstonedCacheEntry({ key, ttlSeconds: 1, metricName: 'test' });
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    // The tombstone is gone; the version key of the newer write is still there.
    await populate(key, 'older', 350);
    expect(await read(key)).toBeNull();
    await populate(key, 'same', 400);
    expect(await read(key)).toBe('same');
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

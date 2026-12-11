import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestApp } from '@/tests/helpers/test-app.js';
import {
  countSegmentOnce,
  getCachedSegmentCount,
} from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-count.cache.js';
import type { SegmentAudienceCount } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment.types.js';

describe('countSegmentOnce — integration (fix-dm-engine-hardening R6, BC4)', () => {
  let app: FastifyInstance;

  // The app connects the shared Redis client.
  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  const keyOf = () => ({
    organizationPublicId: `org_${randomUUID().replaceAll('-', '').slice(0, 21)}`,
    channelAccountPublicId: 'cha_aaaaaaaaaaaaaaaaaaaaa',
    conditionsHash: 'a'.repeat(64),
  });
  const counted: SegmentAudienceCount = {
    matched: 12,
    canReceiveNow: 3,
    skippedInAutomation: 1,
    countedAt: new Date('2026-11-27T10:00:00.000Z'),
  };

  it('lets one viewer count while the others are told it is counting, then keeps the result', async () => {
    const key = keyOf();
    let release: () => void = () => undefined;
    const slowCount = vi.fn(
      () =>
        new Promise<SegmentAudienceCount>((resolve) => {
          release = () => resolve(counted);
        }),
    );
    const first = countSegmentOnce({ key, count: slowCount });
    await vi.waitFor(() => expect(slowCount).toHaveBeenCalledOnce());
    await expect(countSegmentOnce({ key, count: slowCount })).resolves.toBeNull();
    release();
    await expect(first).resolves.toEqual(counted);
    expect(slowCount).toHaveBeenCalledOnce();
    await expect(getCachedSegmentCount(key)).resolves.toEqual(counted);
  });

  it('frees the lease when the count fails, so the next viewer counts', async () => {
    const key = keyOf();
    await expect(
      countSegmentOnce({ key, count: async () => Promise.reject(new Error('timeout')) }),
    ).rejects.toThrow('timeout');
    await expect(countSegmentOnce({ key, count: async () => counted })).resolves.toEqual(counted);
  });
});

import { describe, expect, it } from 'vitest';
import { serializeSavedReply } from '@/domains/app/sub-domains/saved-reply/saved-reply.serializer.js';

/** The Saved reply object (feat-instagram-inbox routes-final § 3.6): public id only, ISO times. */
describe('serializeSavedReply', () => {
  it('answers the public id, the texts, the use and the times — never the internal ids', () => {
    const answer = serializeSavedReply({
      public_id: 'svr_a1b2c3d4e5f6g7h8i9j0k',
      title: 'Shipping',
      text: 'We ship in 2 days.',
      use_count: 3,
      last_used_at: new Date('2026-11-27T10:00:00.000Z'),
      created_at: new Date('2026-11-20T10:00:00.000Z'),
      updated_at: new Date('2026-11-21T10:00:00.000Z'),
    });
    expect(answer).toEqual({
      id: 'svr_a1b2c3d4e5f6g7h8i9j0k',
      title: 'Shipping',
      text: 'We ship in 2 days.',
      use_count: 3,
      last_used_at: '2026-11-27T10:00:00.000Z',
      created_at: '2026-11-20T10:00:00.000Z',
      updated_at: '2026-11-21T10:00:00.000Z',
    });
  });

  it('answers null for a reply never used', () => {
    const answer = serializeSavedReply({
      public_id: 'svr_a1b2c3d4e5f6g7h8i9j0k',
      title: 'Shipping',
      text: 'Hi',
      use_count: 0,
      last_used_at: null,
      created_at: new Date('2026-11-20T10:00:00.000Z'),
      updated_at: new Date('2026-11-20T10:00:00.000Z'),
    });
    expect(answer.last_used_at).toBeNull();
  });
});

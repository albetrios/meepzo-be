import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type InstagramCommentNamedRow,
  serializeInstagramComment,
} from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.serializer.js';

const at = new Date('2026-11-27T10:00:00.000Z');

/** A comment view row, any column overridden. */
function row(overrides: Partial<InstagramCommentNamedRow> = {}): InstagramCommentNamedRow {
  return {
    id: 1,
    public_id: 'igco_m3n5p7q9r2s4t6v8w1x3y',
    organization_id: 7,
    channel_account_id: 3,
    instagram_media_id: '17900000000000001',
    instagram_comment_id: '17800000000000001',
    parent_instagram_comment_id: null,
    contact_id: 9,
    commenter_username: 'pune.bakes',
    commenter_instagram_user_id: '17841400000000001',
    text: 'Price?',
    commented_at: at,
    is_hidden: false,
    hidden_at: null,
    reply_state: 'none',
    replied_at: null,
    replied_by_user_id: null,
    unconfirmed_reply_text: null,
    unconfirmed_reply_at: null,
    unconfirmed_reply_by_user_id: null,
    reply_check_count: 0,
    reply_check_at: null,
    deleted_at: null,
    created_at: at,
    updated_at: at,
    channel_account_public_id: 'cha_k7x9m2pqr4w8n1v3a1b2c',
    media_permalink: 'https://www.instagram.com/p/C1a2B3c4D5e/',
    media_thumbnail_url: null,
    contact_public_id: 'con_q2w4e6r8t1y3u5i7o9p2a',
    automation_reply: null,
    replied_by_user_public_id: null,
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('serializeInstagramComment (routes-final § 1.6)', () => {
  it('shapes the comment object with snake_case keys and public ids only', () => {
    expect(serializeInstagramComment(row())).toEqual({
      id: 'igco_m3n5p7q9r2s4t6v8w1x3y',
      channel_account_id: 'cha_k7x9m2pqr4w8n1v3a1b2c',
      media: {
        id: '17900000000000001',
        permalink: 'https://www.instagram.com/p/C1a2B3c4D5e/',
        thumbnail_url: null,
      },
      parent_id: null,
      commenter: { username: 'pune.bakes', contact_id: 'con_q2w4e6r8t1y3u5i7o9p2a' },
      text: 'Price?',
      commented_at: '2026-11-27T10:00:00.000Z',
      is_hidden: false,
      reply_state: 'none',
      replied_at: null,
      replied_by_user_id: null,
      automation_reply: null,
      unconfirmed_reply: null,
    });
  });

  it('shows the automation’s answer, and team once the team replied (even when both did)', () => {
    const automationReply = { text: 'Check your DMs!', at: '2026-11-27T10:01:00.000Z' };
    expect(serializeInstagramComment(row({ automation_reply: automationReply }))).toMatchObject({
      reply_state: 'automation',
      automation_reply: { status: 'sent', text: 'Check your DMs!', at: '2026-11-27T10:01:00.000Z' },
    });
    expect(
      serializeInstagramComment(
        row({
          automation_reply: automationReply,
          reply_state: 'team',
          replied_at: at,
          replied_by_user_id: 21,
          replied_by_user_public_id: 'usr_a1b2c3d4e5f6g7h8i9j0k',
        }),
      ),
    ).toMatchObject({
      reply_state: 'team',
      replied_at: '2026-11-27T10:00:00.000Z',
      replied_by_user_id: 'usr_a1b2c3d4e5f6g7h8i9j0k',
    });
  });

  it('shows an unconfirmed reply over every stored state, with its text and time (change-instagram-ux-polish CM2, CM5)', () => {
    vi.useFakeTimers({ now: new Date('2026-11-27T10:20:00.000Z') });
    const sentAt = new Date('2026-11-27T10:05:00.000Z');
    const unconfirmed = {
      unconfirmed_reply_text: 'Sent you a DM!',
      unconfirmed_reply_at: sentAt,
      reply_check_at: sentAt,
    };
    expect(serializeInstagramComment(row(unconfirmed))).toMatchObject({
      reply_state: 'unconfirmed',
      unconfirmed_reply: { text: 'Sent you a DM!', at: '2026-11-27T10:05:00.000Z' },
    });
    // A second reply to a team-answered comment, or one an automation answered, still shows unconfirmed.
    expect(
      serializeInstagramComment(
        row({
          ...unconfirmed,
          reply_state: 'team',
          replied_at: at,
          automation_reply: { text: 'Check your DMs!', at: '2026-11-27T10:01:00.000Z' },
        }),
      ),
    ).toMatchObject({ reply_state: 'unconfirmed', replied_at: '2026-11-27T10:00:00.000Z' });
  });

  it('counts an unconfirmed reply an hour old or more as settled: the earlier state, no unconfirmed_reply (U-D25)', () => {
    const sentAt = new Date('2026-11-27T10:05:00.000Z');
    const unconfirmed = {
      unconfirmed_reply_text: 'Sent you a DM!',
      unconfirmed_reply_at: sentAt,
      reply_check_at: sentAt,
    };
    vi.useFakeTimers({ now: new Date('2026-11-27T11:04:59.999Z') });
    expect(serializeInstagramComment(row(unconfirmed)).reply_state).toBe('unconfirmed');
    vi.setSystemTime(new Date('2026-11-27T11:05:00.000Z'));
    expect(serializeInstagramComment(row(unconfirmed))).toMatchObject({
      reply_state: 'none',
      unconfirmed_reply: null,
    });
    expect(
      serializeInstagramComment(row({ ...unconfirmed, reply_state: 'team', replied_at: at })),
    ).toMatchObject({ reply_state: 'team', unconfirmed_reply: null });
    expect(
      serializeInstagramComment(
        row({
          ...unconfirmed,
          automation_reply: { text: 'Check your DMs!', at: '2026-11-27T10:01:00.000Z' },
        }),
      ).reply_state,
    ).toBe('automation');
  });

  it('answers a purged replier as null', () => {
    expect(
      serializeInstagramComment(
        row({ reply_state: 'team', replied_at: at, replied_by_user_id: 99 }),
      ).replied_by_user_id,
    ).toBeNull();
  });
});

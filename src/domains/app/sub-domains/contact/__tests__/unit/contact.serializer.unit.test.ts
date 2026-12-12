import { describe, expect, it } from 'vitest';
import {
  serializeContact,
  serializeContactDetail,
  serializeContactTagCount,
} from '@/domains/app/sub-domains/contact/contact.serializer.js';
import type { ContactViewRow } from '@/domains/app/sub-domains/contact/contact.repository.js';

/** The Contact and Contact detail objects (routes-final § 3.A.6): every key named, never an internal id. */

const ACCOUNT_PUBLIC_ID = 'cha_k7x9m2pqr4w8n1v3a1b2c';
const AUTOMATION_PUBLIC_ID = 'aut_k7x9m2pqr4w8n1v3a1b2c';
/** The automation of her newest open run (feat-audience CT8). */
const CURRENT_AUTOMATION_PUBLIC_ID = 'aut_q2w8e4r6t1y3u5i7o9p0a';
const firstSeen = new Date('2026-11-20T08:00:00.000Z');
const lastMessage = new Date('2026-11-21T09:06:20.000Z');
/** One hour after her last DM — her chat is open. */
const now = new Date('2026-11-21T10:06:20.000Z');

function buildRow(overrides: Partial<ContactViewRow> = {}): ContactViewRow {
  return {
    id: 41,
    public_id: 'con_p3k8w2m9x4r7n1v5a1b2c',
    organization_id: 7,
    channel_account_id: 3,
    channel: 'instagram',
    instagram_user_id: '17841455500000001',
    username: 'jordan.lee',
    full_name: 'Jordan Lee',
    profile_picture_url: 'https://scontent.cdninstagram.com/v/jordan.jpg',
    followers_count: 812,
    is_following_account: true,
    follow_checked_at: lastMessage,
    is_followed_by_account: false,
    email: 'jordan.lee+shop@example.com',
    email_collected_at: lastMessage,
    phone: '+15550100123',
    phone_collected_at: lastMessage,
    tags: ['giveaway', 'vip'],
    note: 'Asked about sizes',
    opted_out_at: null,
    automations_off_at: lastMessage,
    automations_off_by_user_id: 12,
    first_automation_id: 17,
    came_in_via: 'comment',
    came_in_ref: null,
    first_seen_at: firstSeen,
    last_message_received_at: lastMessage,
    last_direct_message_received_at: lastMessage,
    ad_conversation_started_at: null,
    last_message_sent_at: lastMessage,
    last_opening_message_at: lastMessage,
    first_message_at: firstSeen,
    last_comment_at: lastMessage,
    comment_count: 3,
    last_story_activity_at: null,
    last_broadcast_at: null,
    deleted_at: null,
    created_at: firstSeen,
    updated_at: lastMessage,
    channel_account_public_id: ACCOUNT_PUBLIC_ID,
    first_automation_public_id: AUTOMATION_PUBLIC_ID,
    current_automation_public_id: CURRENT_AUTOMATION_PUBLIC_ID,
    current_automation_name: 'Spring giveaway',
    ...overrides,
  };
}

describe('serializeContact', () => {
  it('maps every column to the Contact object, the account and automation by their public ids', () => {
    expect(serializeContact({ contact: buildRow(), now, link_clicks: 4 })).toEqual({
      id: 'con_p3k8w2m9x4r7n1v5a1b2c',
      channel_account_id: ACCOUNT_PUBLIC_ID,
      channel: 'instagram',
      instagram_user_id: '17841455500000001',
      username: 'jordan.lee',
      full_name: 'Jordan Lee',
      profile_picture_url: 'https://scontent.cdninstagram.com/v/jordan.jpg',
      followers_count: 812,
      is_following_account: true,
      follow_checked_at: '2026-11-21T09:06:20.000Z',
      is_followed_by_account: false,
      email: 'jordan.lee+shop@example.com',
      email_collected_at: '2026-11-21T09:06:20.000Z',
      phone: '+15550100123',
      phone_collected_at: '2026-11-21T09:06:20.000Z',
      tags: ['giveaway', 'vip'],
      properties: {},
      is_opted_out: false,
      opted_out_at: null,
      is_automations_paused: true,
      automations_paused_at: '2026-11-21T09:06:20.000Z',
      came_in_via: 'comment',
      came_in_ref: null,
      first_automation_id: AUTOMATION_PUBLIC_ID,
      first_seen_at: '2026-11-20T08:00:00.000Z',
      last_message_received_at: '2026-11-21T09:06:20.000Z',
      last_direct_message_received_at: '2026-11-21T09:06:20.000Z',
      last_message_sent_at: '2026-11-21T09:06:20.000Z',
      first_message_at: '2026-11-20T08:00:00.000Z',
      last_comment_at: '2026-11-21T09:06:20.000Z',
      comment_count: 3,
      last_story_activity_at: null,
      last_broadcast_at: null,
      is_chat_open: true,
      counts: { link_clicks: 4 },
      current_automation: { id: CURRENT_AUTOMATION_PUBLIC_ID, name: 'Spring giveaway' },
      created_at: '2026-11-20T08:00:00.000Z',
      updated_at: '2026-11-21T09:06:20.000Z',
    });
  });

  it('closes the chat 15 minutes before 24 hours, and when she never wrote a DM', () => {
    const justBefore = new Date(lastMessage.getTime() + (24 * 60 - 16) * 60 * 1000);
    const justAfter = new Date(lastMessage.getTime() + (24 * 60 - 15) * 60 * 1000);
    expect(
      serializeContact({ contact: buildRow(), now: justBefore, link_clicks: 0 }).is_chat_open,
    ).toBe(true);
    expect(
      serializeContact({ contact: buildRow(), now: justAfter, link_clicks: 0 }).is_chat_open,
    ).toBe(false);
    expect(
      serializeContact({
        contact: buildRow({ last_direct_message_received_at: null }),
        now,
        link_clicks: 0,
      }).is_chat_open,
    ).toBe(false);
  });

  it('current_automation: { id, name } of her newest open run, null without one (feat-audience CT8)', () => {
    expect(serializeContact({ contact: buildRow(), now }).current_automation).toEqual({
      id: CURRENT_AUTOMATION_PUBLIC_ID,
      name: 'Spring giveaway',
    });
    const withoutOpenRun = serializeContact({
      contact: buildRow({ current_automation_public_id: null, current_automation_name: null }),
      now,
    });
    expect(withoutOpenRun).toHaveProperty('current_automation', null);
  });

  it('is_followed_by_account: true, false, or null when her profile was never read (feat-audience CT11)', () => {
    for (const value of [true, false, null]) {
      expect(
        serializeContact({ contact: buildRow({ is_followed_by_account: value }), now }),
      ).toHaveProperty('is_followed_by_account', value);
    }
  });

  it('never returns the internal ids, the note or deleted_at, and copies the tags', () => {
    const row = buildRow();
    const output = serializeContact({ contact: row, now, link_clicks: 0 });
    expect(output).not.toHaveProperty('organization_id');
    expect(output).not.toHaveProperty('deleted_at');
    expect(output).not.toHaveProperty('note');
    expect(output).not.toHaveProperty('automations_off_by_user_id');
    expect(Object.values(output)).not.toContain(row.id);
    expect(Object.values(output)).not.toContain(row.first_automation_id);
    expect(output.tags).not.toBe(row.tags);
  });
});

describe('serializeContactDetail', () => {
  it('adds the note, who paused her, the opening message, her first automation and open runs, and keeps current_automation', () => {
    const output = serializeContactDetail({
      contact: {
        ...buildRow(),
        first_automation_name: 'Price reply',
        open_run_count: 2,
        messages_sent: 14,
        automations_triggered: 5,
        instagram_conversation_public_id: 'igcv_q2w8e4r6t1y3u5i7o9p0a',
        instagram_conversation_state: 'waiting_on_us',
        instagram_conversation_taken_by: 'team_member',
        instagram_conversation_unread_count: 3,
        instagram_conversation_last_message_at: new Date('2026-11-21T09:06:00.000Z'),
      },
      automations_paused_by_user_public_id: 'usr_k7x9m2pqr4w8n1v3a1b2c',
      now,
      link_clicks: 2,
    });
    expect(output).toMatchObject({
      note: 'Asked about sizes',
      automations_paused_by_user_id: 'usr_k7x9m2pqr4w8n1v3a1b2c',
      last_opening_message_at: '2026-11-21T09:06:20.000Z',
      first_automation: { id: AUTOMATION_PUBLIC_ID, name: 'Price reply' },
      open_run_count: 2,
      counts: { messages_sent: 14, comments: 3, automations_triggered: 5, link_clicks: 2 },
      current_automation: { id: CURRENT_AUTOMATION_PUBLIC_ID, name: 'Spring giveaway' },
      instagram_conversation: {
        id: 'igcv_q2w8e4r6t1y3u5i7o9p0a',
        state: 'waiting_on_us',
        taken_by: 'team_member',
        unread_count: 3,
        last_message_at: '2026-11-21T09:06:00.000Z',
      },
    });
  });

  it('shows no first automation once it is gone, and no current automation without an open run', () => {
    const output = serializeContactDetail({
      contact: {
        ...buildRow({
          first_automation_public_id: null,
          current_automation_public_id: null,
          current_automation_name: null,
        }),
        first_automation_name: null,
        open_run_count: 0,
        messages_sent: 0,
        automations_triggered: 0,
        instagram_conversation_public_id: null,
        instagram_conversation_state: null,
        instagram_conversation_taken_by: null,
        instagram_conversation_unread_count: null,
        instagram_conversation_last_message_at: null,
      },
      automations_paused_by_user_public_id: null,
      now,
      link_clicks: 0,
    });
    expect(output.first_automation).toBeNull();
    expect(output.current_automation).toBeNull();
    expect(output.automations_paused_by_user_id).toBeNull();
    expect(output.instagram_conversation).toBeNull();
  });

  it('counts: the three integers always present — zeros, never null — and comments mirrors comment_count (feat-audience CT10, AU-A23)', () => {
    const output = serializeContactDetail({
      contact: {
        ...buildRow({ comment_count: 0 }),
        first_automation_name: 'Price reply',
        open_run_count: 0,
        messages_sent: 0,
        automations_triggered: 0,
        instagram_conversation_public_id: null,
        instagram_conversation_state: null,
        instagram_conversation_taken_by: null,
        instagram_conversation_unread_count: null,
        instagram_conversation_last_message_at: null,
      },
      automations_paused_by_user_public_id: null,
      now,
    });
    expect(output.counts).toEqual({
      messages_sent: 0,
      comments: 0,
      automations_triggered: 0,
      link_clicks: 0,
    });
    expect(output.counts.comments).toBe(output.comment_count);
    // The Contact (list item) carries link clicks only (BT3).
    expect(serializeContact({ contact: buildRow(), now }).counts).toEqual({ link_clicks: 0 });
  });
});

describe('serializeContactTagCount', () => {
  it('names the tag and its count', () => {
    expect(serializeContactTagCount({ tag: 'vip', contact_count: 4 })).toEqual({
      tag: 'vip',
      contact_count: 4,
    });
  });
});

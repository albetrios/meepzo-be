import { describe, expect, it } from 'vitest';
import { CONTACT_CHAT_WINDOW_MS } from '@/domains/app/sub-domains/contact/contact.constants.js';
import type { InstagramConversationViewRow } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.repository.js';
import {
  serializeInstagramConversation,
  serializeInstagramConversationWindow,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.serializer.js';

const NOW = new Date('2026-11-27T09:00:00.000Z');

/** A conversation view row, any column overridden. */
function buildRow(
  overrides: Partial<InstagramConversationViewRow> = {},
): InstagramConversationViewRow {
  const at = new Date('2026-11-27T08:00:00.000Z');
  return {
    id: 4,
    public_id: 'igcv_abcdefghij0123456789k',
    organization_id: 7,
    channel_account_id: 3,
    contact_id: 9,
    state: 'waiting_on_us',
    taken_by: 'team_member',
    taken_by_membership_id: 11,
    taken_at: at,
    last_team_message_at: null,
    snoozed_until: null,
    unread_count: 2,
    last_read_at: null,
    last_message_at: at,
    last_message_sender_type: 'contact',
    last_message_preview: 'Hello',
    first_response_at: null,
    last_response_at: null,
    meta_conversation_id: null,
    created_at: at,
    updated_at: at,
    contact_public_id: 'con_abcdefghij0123456789k',
    contact_username: 'jane.doe',
    contact_full_name: 'Jane Doe',
    contact_profile_picture_url: null,
    channel_account_public_id: 'cha_abcdefghij0123456789k',
    taken_by_membership_public_id: 'mem_abcdefghij0123456789k',
    last_direct_message_received_at: at,
    ad_conversation_started_at: null,
    last_message_kind: 'text',
    contact_instagram_user_id: '17841400000000001',
    ...overrides,
  };
}

describe('instagram-conversation.serializer', () => {
  it('shapes the conversation with public ids only, the newest message and the open window', () => {
    const output = serializeInstagramConversation({ row: buildRow(), now: NOW });
    expect(output).toEqual({
      id: 'igcv_abcdefghij0123456789k',
      contact: {
        id: 'con_abcdefghij0123456789k',
        username: 'jane.doe',
        full_name: 'Jane Doe',
        profile_picture_url: null,
      },
      channel_account_id: 'cha_abcdefghij0123456789k',
      state: 'waiting_on_us',
      taken_by: 'team_member',
      taken_by_member_id: 'mem_abcdefghij0123456789k',
      taken_at: '2026-11-27T08:00:00.000Z',
      snoozed_until: null,
      unread_count: 2,
      last_message: {
        sender_type: 'contact',
        kind: 'text',
        preview: 'Hello',
        at: '2026-11-27T08:00:00.000Z',
      },
      window: {
        is_open: true,
        ends_at: new Date(
          new Date('2026-11-27T08:00:00.000Z').getTime() + CONTACT_CHAT_WINDOW_MS,
        ).toISOString(),
        kind: 'standard',
      },
      first_response_at: null,
      last_response_at: null,
      updated_at: '2026-11-27T08:00:00.000Z',
    });
    expect(JSON.stringify(output)).not.toMatch(/"(organization_id|contact_id)"/);
  });

  it('closes the window 23 h 45 m after her last DM, and has none before her first', () => {
    const lastDirectMessageReceivedAt = new Date(NOW.getTime() - CONTACT_CHAT_WINDOW_MS);
    expect(
      serializeInstagramConversationWindow({
        last_direct_message_received_at: lastDirectMessageReceivedAt,
        now: NOW,
      }).is_open,
    ).toBe(false);
    expect(
      serializeInstagramConversationWindow({ last_direct_message_received_at: null, now: NOW }),
    ).toEqual({
      is_open: false,
      ends_at: null,
      kind: 'standard',
    });
  });
});

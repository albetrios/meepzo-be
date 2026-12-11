import { describe, expect, it } from 'vitest';
import type { InstagramConversationMessageNamedRow } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.repository.js';
import { serializeInstagramConversationMessage } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.serializer.js';
import { conversationMessagePreview } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.util.js';

const NOW = new Date('2026-11-27T10:00:00.000Z');

/** A message row as route 164 reads it, any column overridden. */
function rowOf(
  overrides: Partial<InstagramConversationMessageNamedRow> = {},
): InstagramConversationMessageNamedRow {
  return {
    id: 1,
    public_id: 'igcm_h4j6k8l2m5n7p9q1r3s5t',
    organization_id: 7,
    instagram_conversation_id: 3,
    channel_account_id: 5,
    contact_id: 9,
    sender_type: 'team_member',
    kind: 'text',
    text: 'Hello',
    attachments: [],
    reply_to_meta_message_id: null,
    reaction: null,
    meta_message_id: 'mid.1',
    automation_id: null,
    automation_run_id: null,
    broadcast_id: null,
    instagram_outgoing_message_id: null,
    sent_by_membership_id: 11,
    send_status: 'sent',
    failure_reason: null,
    is_edited: false,
    edited_at: null,
    is_unsent: false,
    seen_at: null,
    sent_content: null,
    tap_payload: null,
    sent_at: new Date('2026-11-27T09:59:00.000Z'),
    created_at: new Date('2026-11-27T09:59:00.000Z'),
    automation_public_id: null,
    automation_name: null,
    broadcast_public_id: null,
    broadcast_name: null,
    sent_by_membership_public_id: 'mem_p3q8r2s7t1u6v4w9x5y0z',
    sent_by_user_id: 5,
    sent_by_first_name: 'Asha',
    sent_by_last_name: 'Rao',
    reply_to_public_id: null,
    ...overrides,
  };
}

/** The message object (feat-instagram-inbox routes-final § 2.B.6, ROUTE row R8). */
describe('instagram-conversation-message.serializer', () => {
  it('maps a team reply with its member and send status', () => {
    expect(serializeInstagramConversationMessage({ row: rowOf(), now: NOW })).toEqual({
      id: 'igcm_h4j6k8l2m5n7p9q1r3s5t',
      sender_type: 'team_member',
      kind: 'text',
      text: 'Hello',
      attachments: [],
      reply_to_message_id: null,
      reaction: null,
      automation: null,
      broadcast: null,
      sent_by: { member_id: 'mem_p3q8r2s7t1u6v4w9x5y0z', name: 'Asha Rao' },
      send_status: 'sent',
      failure_reason: null,
      is_edited: false,
      is_unsent: false,
      seen_at: null,
      sent_at: '2026-11-27T09:59:00.000Z',
    });
  });

  it('shows Meta’s file link only while it lives, and nothing of an unsent message', () => {
    const live = {
      type: 'image',
      upload_id: null,
      meta_url: 'https://cdn.example.test/a.jpg',
      meta_url_expires_at: '2026-11-27T11:00:00.000Z',
    };
    const expired = { ...live, meta_url_expires_at: '2026-11-27T09:00:00.000Z' };
    const output = serializeInstagramConversationMessage({
      row: rowOf({ attachments: [live, expired] }),
      now: NOW,
    });
    expect(output.attachments).toEqual([
      { type: 'image', url: 'https://cdn.example.test/a.jpg' },
      { type: 'image', url: null },
    ]);
    const unsent = serializeInstagramConversationMessage({
      row: rowOf({ is_unsent: true, attachments: [live] }),
      now: NOW,
    });
    expect(unsent).toMatchObject({ text: null, attachments: [], is_unsent: true });
  });

  it('names the automation or broadcast that sent it, and a reaction’s emoji', () => {
    const output = serializeInstagramConversationMessage({
      row: rowOf({
        sender_type: 'automation',
        sent_by_membership_public_id: null,
        automation_public_id: 'aut_k7x9m2pqr4w8n1v3a1b2c',
        automation_name: 'Price reply',
        reaction: { emoji: 'love', target_meta_message_id: 'mid.0' },
      }),
      now: NOW,
    });
    expect(output).toMatchObject({
      automation: { id: 'aut_k7x9m2pqr4w8n1v3a1b2c', name: 'Price reply' },
      sent_by: null,
      reaction: { emoji: 'love' },
    });
  });

  it('cuts the list preview to whole characters, and has none for a file', () => {
    expect(conversationMessagePreview({ text: 'abcdef', maxCharacters: 3 })).toBe('abc');
    expect(conversationMessagePreview({ text: '😀😀😀', maxCharacters: 2 })).toBe('😀😀');
    expect(conversationMessagePreview({ text: null, maxCharacters: 3 })).toBeNull();
  });
});

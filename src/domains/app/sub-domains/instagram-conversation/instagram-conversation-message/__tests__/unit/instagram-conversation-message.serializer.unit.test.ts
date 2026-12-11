import { describe, expect, it } from 'vitest';
import type { InstagramConversationMessageNamedRow } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.repository.js';
import { serializeInstagramConversationMessage } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.serializer.js';
import {
  boundedSentContent,
  conversationMessagePreview,
  tapPublicIdsOf,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.util.js';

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
      sent_content: null,
      tap: null,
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

  it('returns what an automation sent beyond the text as stored (A4 IX2)', () => {
    const sentContent = {
      version_number: 2,
      buttons: [
        { title: 'Shop', kind: 'url' as const, url: 'https://shop.example/a' },
        { title: 'Next', kind: 'tap' as const },
      ],
    };
    const output = serializeInstagramConversationMessage({
      row: rowOf({ sender_type: 'automation', send_status: null, sent_content: sentContent }),
      now: NOW,
    });
    expect(output.sent_content).toEqual(sentContent);
    expect(output.tap).toBeNull();
  });

  it('types a button tap from our automation payload, named, and never returns the raw payload', () => {
    const tapNames = {
      automations: new Map([['aut_k7x9m2pqr4w8n1v3a1b2c', 'Price reply']]),
      broadcasts: new Map<string, string>(),
    };
    const output = serializeInstagramConversationMessage({
      row: rowOf({
        sender_type: 'contact',
        kind: 'button_tap',
        text: 'Get the link',
        send_status: null,
        sent_by_membership_public_id: null,
        tap_payload: 'aut_k7x9m2pqr4w8n1v3a1b2c::run_m3n5p7q9r2s4t6v8w1x3y',
      }),
      now: NOW,
      tap_names: tapNames,
    });
    expect(output.tap).toEqual({
      source: 'button',
      title: 'Get the link',
      automation: { id: 'aut_k7x9m2pqr4w8n1v3a1b2c', name: 'Price reply' },
      broadcast: null,
    });
    expect(JSON.stringify(output)).not.toContain('run_m3n5p7q9r2s4t6v8w1x3y');
  });

  it('types a starter-question tap and a quick-reply tap on a broadcast message', () => {
    const starter = serializeInstagramConversationMessage({
      row: rowOf({
        sender_type: 'contact',
        kind: 'button_tap',
        text: 'What do you sell?',
        send_status: null,
        tap_payload: 'starter:What do you sell?',
      }),
      now: NOW,
    });
    expect(starter.tap).toEqual({
      source: 'starter',
      title: 'What do you sell?',
      automation: null,
      broadcast: null,
    });
    const quickReply = serializeInstagramConversationMessage({
      row: rowOf({
        sender_type: 'contact',
        kind: 'text',
        text: 'Yes',
        send_status: null,
        tap_payload: 'brc_k7x9m2pqr4w8n1v3a1b2c::igm_m3n5p7q9r2s4t6v8w1x3y',
      }),
      now: NOW,
      tap_names: {
        automations: new Map(),
        broadcasts: new Map([['brc_k7x9m2pqr4w8n1v3a1b2c', 'Spring sale']]),
      },
    });
    expect(quickReply).toMatchObject({
      kind: 'text',
      tap: {
        source: 'quick_reply',
        title: 'Yes',
        automation: null,
        broadcast: { id: 'brc_k7x9m2pqr4w8n1v3a1b2c', name: 'Spring sale' },
      },
    });
  });

  it('shows an older button tap (no payload kept) by its title only, and no tap for a plain text', () => {
    const older = serializeInstagramConversationMessage({
      row: rowOf({ sender_type: 'contact', kind: 'button_tap', text: 'Yes', send_status: null }),
      now: NOW,
    });
    expect(older.tap).toEqual({
      source: 'button',
      title: 'Yes',
      automation: null,
      broadcast: null,
    });
    const plain = serializeInstagramConversationMessage({
      row: rowOf({ sender_type: 'contact', kind: 'text', send_status: null }),
      now: NOW,
    });
    expect(plain.tap).toBeNull();
  });

  it('collects the automations and broadcasts a page’s taps name', () => {
    expect(
      tapPublicIdsOf([
        { tap_payload: 'aut_k7x9m2pqr4w8n1v3a1b2c::run_m3n5p7q9r2s4t6v8w1x3y' },
        { tap_payload: 'brc_k7x9m2pqr4w8n1v3a1b2c::igm_m3n5p7q9r2s4t6v8w1x3y' },
        { tap_payload: 'starter:Hi' },
        { tap_payload: 'something else' },
        { tap_payload: null },
      ]),
    ).toEqual({
      automationPublicIds: ['aut_k7x9m2pqr4w8n1v3a1b2c'],
      broadcastPublicIds: ['brc_k7x9m2pqr4w8n1v3a1b2c'],
    });
  });

  it('drops a sent content past the 16 KB check, and keeps one within it', () => {
    const small = { version_number: 1, quick_replies: [{ title: 'Yes' }] };
    expect(boundedSentContent(small)).toBe(small);
    expect(boundedSentContent(null)).toBeNull();
    const large = {
      version_number: 1,
      buttons: Array.from({ length: 20 }, () => ({
        title: 'x'.repeat(20),
        kind: 'url' as const,
        url: `https://x.example/${'y'.repeat(900)}`,
      })),
    };
    expect(boundedSentContent(large)).toBeNull();
  });
});

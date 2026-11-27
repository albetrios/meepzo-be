import { describe, expect, it } from 'vitest';
import {
  readInstagramWebhookConversationMessage,
  readInstagramWebhookEchoText,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-conversation-message.util.js';

/**
 * The intake's reading of a stored event into a conversation message (feat-instagram-inbox CVC2,
 * ROUTE row R8): kinds, files, the message answered, taps, reactions, bounds.
 */
describe('instagram-webhook-conversation-message.util', () => {
  it('reads a text message with the message it answers', () => {
    expect(
      readInstagramWebhookConversationMessage({
        eventKind: 'message',
        payload: { message: { mid: 'mid.1', text: 'Hi', reply_to: { mid: 'mid.0' } } },
      }),
    ).toEqual({
      metaMessageId: 'mid.1',
      kind: 'text',
      text: 'Hi',
      attachments: [],
      replyToMetaMessageId: 'mid.0',
      reaction: null,
    });
  });

  it('reads a file message as its kind, and a messages change’s value (D18)', () => {
    const read = readInstagramWebhookConversationMessage({
      eventKind: 'message',
      payload: {
        field: 'messages',
        value: {
          message: {
            mid: 'mid.2',
            attachments: [{ type: 'image', payload: { url: 'https://cdn.example.test/a.jpg' } }],
          },
        },
      },
    });
    expect(read).toMatchObject({
      kind: 'image',
      attachments: [{ type: 'image', upload_id: null, meta_url: 'https://cdn.example.test/a.jpg' }],
    });
  });

  it('keeps the saved kind of a story reply and a referral', () => {
    for (const eventKind of ['story_reply', 'referral'] as const) {
      expect(
        readInstagramWebhookConversationMessage({
          eventKind,
          payload: { message: { mid: `mid.${eventKind}`, text: 'Nice' } },
        })?.kind,
      ).toBe(eventKind);
    }
  });

  it('reads a button tap as button_tap with its title, and a reaction with its target', () => {
    expect(
      readInstagramWebhookConversationMessage({
        eventKind: 'postback',
        payload: { postback: { mid: 'mid.3', title: 'Get the link', payload: 'x' } },
      }),
    ).toMatchObject({ metaMessageId: 'mid.3', kind: 'button_tap', text: 'Get the link' });
    expect(
      readInstagramWebhookConversationMessage({
        eventKind: 'reaction',
        payload: { reaction: { mid: 'mid.4', action: 'react', emoji: '❤' } },
      }),
    ).toMatchObject({
      metaMessageId: null,
      kind: 'reaction',
      reaction: { emoji: '❤', target_meta_message_id: 'mid.4' },
    });
  });

  it('answers null for no message of hers and cuts a text over 2,200 characters', () => {
    expect(
      readInstagramWebhookConversationMessage({ eventKind: 'comment', payload: { value: {} } }),
    ).toBeNull();
    expect(
      readInstagramWebhookConversationMessage({ eventKind: 'referral', payload: { referral: {} } }),
    ).toBeNull();
    const long = readInstagramWebhookConversationMessage({
      eventKind: 'message',
      payload: { message: { mid: 'mid.5', text: 'a'.repeat(2300) } },
    });
    expect(long?.text).toHaveLength(2200);
  });

  it('reads an echo’s text', () => {
    expect(readInstagramWebhookEchoText({ message: { mid: 'm', text: 'It is me' } })).toBe(
      'It is me',
    );
    expect(readInstagramWebhookEchoText({ message: { mid: 'm' } })).toBeNull();
  });
});

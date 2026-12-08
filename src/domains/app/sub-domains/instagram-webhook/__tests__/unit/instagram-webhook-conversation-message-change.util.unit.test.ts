import { describe, expect, it } from 'vitest';
import { readInstagramWebhookConversationMessageChange } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-conversation-message.util.js';

/** The pure reader of an edit, an unsend and a read receipt (feat-instagram-inbox R11, WC-2, CV9). */
describe('readInstagramWebhookConversationMessageChange', () => {
  it('reads her edit: the message id and the new text', () => {
    expect(
      readInstagramWebhookConversationMessageChange({
        eventKind: 'edit',
        payload: { message_edit: { mid: 'm_1', text: 'new text', num_edit: 1 } },
      }),
    ).toEqual({ type: 'edit', metaMessageId: 'm_1', text: 'new text' });
  });

  it('reads her unsend from `message.mid`', () => {
    expect(
      readInstagramWebhookConversationMessageChange({
        eventKind: 'unsent',
        payload: { message: { mid: 'm_2', is_deleted: true } },
      }),
    ).toEqual({ type: 'unsent', metaMessageId: 'm_2' });
  });

  it('reads her read receipt from `read.mid`, also inside a `messages` change', () => {
    expect(
      readInstagramWebhookConversationMessageChange({
        eventKind: 'seen',
        payload: { field: 'messages', value: { read: { mid: 'm_3' } } },
      }),
    ).toEqual({ type: 'seen', metaMessageId: 'm_3' });
  });

  it('answers null without the message id, or for any other kind', () => {
    expect(
      readInstagramWebhookConversationMessageChange({ eventKind: 'seen', payload: { read: {} } }),
    ).toBeNull();
    expect(
      readInstagramWebhookConversationMessageChange({
        eventKind: 'message',
        payload: { message: { mid: 'm_4' } },
      }),
    ).toBeNull();
  });
});

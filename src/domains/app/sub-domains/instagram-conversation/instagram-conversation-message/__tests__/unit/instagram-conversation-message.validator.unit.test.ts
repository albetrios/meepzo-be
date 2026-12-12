import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors/index.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import {
  validateEmptyInstagramTypingBody,
  validateListInstagramConversationMessagesQuery,
  validateReactToInstagramMessageBody,
  validateRetryInstagramTeamReplyBody,
  validateSendInstagramTeamReplyBody,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.validator.js';

/** The `errors[].field` values of a thrown `ValidationError`. */
function fieldsOf(run: () => unknown): string[] {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ValidationError);
    return ((error as ValidationError).errors ?? []).map((item) => item.field);
  }
  throw new Error('expected a ValidationError');
}

/** Routes 163–166's parsing (feat-instagram-inbox routes-final § 2.B.8, ROUTE row R8). */
describe('instagram-conversation-message.validator', () => {
  it('parses route 164’s filters and paging', () => {
    expect(
      validateListInstagramConversationMessagesQuery({
        kind: 'image',
        sender_type: 'contact',
        limit: '20',
      }),
    ).toEqual({ kind: 'image', senderType: 'contact', limit: 20, after: undefined });
    expect(() => validateListInstagramConversationMessagesQuery({ kind: 'sticker' })).toThrow(
      ValidationError,
    );
  });

  it('takes a text, a file or both for a team reply, with an optional message it answers', () => {
    const uploadId = generatePublicId('upload');
    const replyTo = generatePublicId('instagramConversationMessage');
    expect(
      validateSendInstagramTeamReplyBody({
        text: 'Hello',
        upload_id: uploadId,
        reply_to_message_id: replyTo,
      }),
    ).toEqual({ text: 'Hello', uploadPublicId: uploadId, replyToMessagePublicId: replyTo });
    expect(validateSendInstagramTeamReplyBody({ upload_id: uploadId }).text).toBeUndefined();
  });

  it('refuses an empty reply, a blank text and a text over 1,000 UTF-8 bytes (multi-byte counted)', () => {
    expect(() => validateSendInstagramTeamReplyBody({})).toThrow(ValidationError);
    expect(fieldsOf(() => validateSendInstagramTeamReplyBody({ text: '   ' }))).toEqual(['text']);
    // 500 two-byte characters are 1,000 bytes (fine); 501 are over.
    expect(validateSendInstagramTeamReplyBody({ text: 'é'.repeat(500) }).text).toHaveLength(500);
    expect(fieldsOf(() => validateSendInstagramTeamReplyBody({ text: 'é'.repeat(501) }))).toEqual([
      'text',
    ]);
    expect(() => validateSendInstagramTeamReplyBody({ text: 'Hi', extra: true })).toThrow(
      ValidationError,
    );
  });

  it('takes a reaction or an unreact, never both or neither', () => {
    expect(validateReactToInstagramMessageBody({ emoji: 'love' })).toEqual({ reaction: 'love' });
    expect(validateReactToInstagramMessageBody({ action: 'unreact' })).toEqual({ reaction: null });
    expect(() => validateReactToInstagramMessageBody({})).toThrow(ValidationError);
    expect(() => validateReactToInstagramMessageBody({ emoji: 'love', action: 'unreact' })).toThrow(
      ValidationError,
    );
    expect(() => validateReactToInstagramMessageBody({ emoji: 'fire' })).toThrow(ValidationError);
  });

  it('takes an empty or absent typing body and refuses a field', () => {
    expect(() => validateEmptyInstagramTypingBody(undefined)).not.toThrow();
    expect(() => validateEmptyInstagramTypingBody({})).not.toThrow();
    expect(() => validateEmptyInstagramTypingBody({ on: true })).toThrow(ValidationError);
  });

  it('takes the retry’s confirm_resend, false when left out or the body is empty (A4 route 7)', () => {
    expect(validateRetryInstagramTeamReplyBody({ confirm_resend: true })).toEqual({
      confirmResend: true,
    });
    expect(validateRetryInstagramTeamReplyBody({})).toEqual({ confirmResend: false });
    expect(validateRetryInstagramTeamReplyBody(undefined)).toEqual({ confirmResend: false });
    expect(fieldsOf(() => validateRetryInstagramTeamReplyBody({ confirm_resend: 'yes' }))).toEqual([
      'confirm_resend',
    ]);
    expect(() => validateRetryInstagramTeamReplyBody({ text: 'again' })).toThrow(ValidationError);
  });
});

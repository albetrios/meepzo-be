import { fieldValidationError } from '@/shared/errors/index.js';
import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import { AUTOMATION_MESSAGE_TEXT_MAX_BYTES } from '@/domains/app/sub-domains/automation/automation.constants.js';
import {
  emptyInstagramTypingBodyDto,
  listInstagramConversationMessagesQueryDto,
  reactToInstagramMessageBodyDto,
  retryInstagramTeamReplyBodyDto,
  sendInstagramTeamReplyBodyDto,
} from './instagram-conversation-message.dto.js';
import type {
  InstagramConversationMessageListInput,
  InstagramMessageReactionInput,
  InstagramTeamReplyInput,
  InstagramTeamReplyRetryInput,
} from './instagram-conversation-message.types.js';

/**
 * Parses route 164's query (2.B.8).
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on a bad `kind`, `sender_type`, `limit` or an unknown
 * parameter.
 */
export function validateListInstagramConversationMessagesQuery(
  data: unknown,
): InstagramConversationMessageListInput {
  const parsed = parseWithSchema({ schema: listInstagramConversationMessagesQueryDto, data });
  return {
    kind: parsed.kind,
    senderType: parsed.sender_type,
    limit: parsed.limit,
    after: parsed.after,
  };
}

/**
 * Parses route 165's body (2.B.8) and checks the text: not blank, at most 1,000 UTF-8 bytes
 * (Instagram's DM text limit, `AUTOMATION_MESSAGE_TEXT_MAX_BYTES`).
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on none of text, file and saved reply, a blank or
 * too-long text, a malformed `upload_id`, `reply_to_message_id` or `saved_reply_id`, or an unknown
 * field.
 */
export function validateSendInstagramTeamReplyBody(data: unknown): InstagramTeamReplyInput {
  const parsed = parseWithSchema({ schema: sendInstagramTeamReplyBodyDto, data });
  if (
    parsed.text !== undefined &&
    (parsed.text.trim().length === 0 ||
      Buffer.byteLength(parsed.text, 'utf8') > AUTOMATION_MESSAGE_TEXT_MAX_BYTES)
  ) {
    throw fieldValidationError({
      field: 'text',
      messageKey: 'errors:validation.instagramConversationReplyText',
      messageParams: { bytes: AUTOMATION_MESSAGE_TEXT_MAX_BYTES },
    });
  }
  return {
    text: parsed.text,
    uploadPublicId: parsed.upload_id,
    replyToMessagePublicId: parsed.reply_to_message_id,
    savedReplyPublicId: parsed.saved_reply_id,
  };
}

/**
 * Parses route 166's body: a reaction, or `action: "unreact"` (→ `null`).
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on both or neither field, an unknown reaction or field.
 */
export function validateReactToInstagramMessageBody(data: unknown): InstagramMessageReactionInput {
  const parsed = parseWithSchema({ schema: reactToInstagramMessageBodyDto, data });
  return { reaction: parsed.emoji ?? null };
}

/**
 * Parses route 7's body (A4 routes-final § 3.8): `confirm_resend`, `false` when left out or when
 * the body is empty.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on a non-boolean `confirm_resend` or an unknown field.
 */
export function validateRetryInstagramTeamReplyBody(data: unknown): InstagramTeamReplyRetryInput {
  const parsed = parseWithSchema({ schema: retryInstagramTeamReplyBodyDto, data });
  return { confirmResend: parsed?.confirm_resend ?? false };
}

/**
 * Parses route 163's body: none.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on any field.
 */
export function validateEmptyInstagramTypingBody(data: unknown): void {
  parseWithSchema({ schema: emptyInstagramTypingBodyDto, data });
}

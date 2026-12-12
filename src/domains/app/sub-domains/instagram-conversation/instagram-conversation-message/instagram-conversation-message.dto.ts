import { z } from 'zod';
import { cursorPaginationSchema } from '@/shared/utils/http/pagination.util.js';
import { publicIdPatternFor } from '@/shared/utils/identity/public-id.util.js';
import { trimmedStringMinMax } from '@/shared/utils/validation/validation.util.js';
import { INSTAGRAM_CONVERSATION_SENDER_TYPES } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.constants.js';
import {
  INSTAGRAM_CONVERSATION_MESSAGE_KINDS,
  INSTAGRAM_MESSAGE_REACTIONS,
} from './instagram-conversation-message.constants.js';

/** A well-formed `igcm_…` id — checked to be this conversation's in the service. */
const messageIdSchema = z
  .string()
  .regex(publicIdPatternFor('instagramConversationMessage'), 'errors:validation.invalidPublicId');

/** Path of the routes on one message (166, and A4's route 7 — the retry). */
export const instagramConversationMessageParamsDto = z
  .object({
    instagram_conversation_id: trimmedStringMinMax({ min: 1, max: 28 }),
    instagram_conversation_message_id: trimmedStringMinMax({ min: 1, max: 28 }),
  })
  .strict();

/**
 * Query of `GET …/conversations/{instagram_conversation_id}/messages` (route 164, 2.B.8): cursor
 * paging (`limit` 1–100, `after`), optional `kind` and `sender_type`. Strict.
 */
export const listInstagramConversationMessagesQueryDto = cursorPaginationSchema
  .extend({
    kind: z.enum(INSTAGRAM_CONVERSATION_MESSAGE_KINDS).optional(),
    sender_type: z.enum(INSTAGRAM_CONVERSATION_SENDER_TYPES).optional(),
  })
  .strict();

/** The parsed query of {@link listInstagramConversationMessagesQueryDto}. */
export type ListInstagramConversationMessagesQueryInput = z.infer<
  typeof listInstagramConversationMessagesQueryDto
>;

/**
 * Body of `POST …/conversations/{instagram_conversation_id}/messages` (route 165, 2.B.8): `text`
 * (1–1,000 UTF-8 bytes — checked in the validator) and/or `upload_id` (a usable `message-media`
 * upload), optional `reply_to_message_id` (an `igcm_…` of this conversation), optional
 * `saved_reply_id` (an `svr_…` of this organization — its text when `text` is left out, its
 * placeholders filled, its use counted; routes-final § 3 SR4, SR6). Needs `X-Idempotency-Key`.
 * Strict.
 */
export const sendInstagramTeamReplyBodyDto = z
  .object({
    text: z.string().min(1).optional(),
    upload_id: z
      .string()
      .regex(publicIdPatternFor('upload'), 'errors:validation.invalidPublicId')
      .optional(),
    reply_to_message_id: messageIdSchema.optional(),
    saved_reply_id: z
      .string()
      .regex(publicIdPatternFor('savedReply'), 'errors:validation.invalidPublicId')
      .optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.text !== undefined ||
      value.upload_id !== undefined ||
      value.saved_reply_id !== undefined,
    {
      message: 'errors:validation.instagramConversationReplyEmpty',
    },
  );

/** The parsed body of {@link sendInstagramTeamReplyBodyDto}. */
export type SendInstagramTeamReplyBodyInput = z.infer<typeof sendInstagramTeamReplyBodyDto>;

/**
 * Body of `POST …/messages/{instagram_conversation_message_id}/reactions` (route 166, 2.B.8):
 * `emoji` (one of Meta's reactions) or `action: "unreact"`. Strict.
 */
export const reactToInstagramMessageBodyDto = z
  .object({
    emoji: z.enum(INSTAGRAM_MESSAGE_REACTIONS).optional(),
    action: z.enum(['unreact']).optional(),
  })
  .strict()
  .refine((value) => (value.emoji === undefined) !== (value.action === undefined), {
    message: 'errors:validation.instagramConversationReaction',
  });

/**
 * Body of `POST …/messages/{instagram_conversation_message_id}/retry` (A4 routes-final § 3 route 7,
 * § 3.8): `confirm_resend` (default `false`; only meaningful for a `no_answer` or `worker_lost`
 * failure — IX4, PM-6). An
 * empty or absent body is a plain retry. Needs `X-Idempotency-Key`. Strict.
 */
export const retryInstagramTeamReplyBodyDto = z
  .object({ confirm_resend: z.boolean().optional() })
  .strict()
  .nullish();

/** Body of route 163 (typing): none — an empty or absent body. */
export const emptyInstagramTypingBodyDto = z.object({}).strict().nullish();

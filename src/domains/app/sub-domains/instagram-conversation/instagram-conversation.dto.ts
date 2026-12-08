import { z } from 'zod';
import { cursorPaginationSchema } from '@/shared/utils/http/pagination.util.js';
import { publicIdPatternFor } from '@/shared/utils/identity/public-id.util.js';
import { expectedUpdatedAtSchema } from '@/shared/utils/validation/record-fields.util.js';
import { trimmedStringMinMax } from '@/shared/utils/validation/validation.util.js';
import { CONTACT_TAG_MAX_LENGTH } from '@/domains/app/sub-domains/contact/contact.constants.js';
import {
  INSTAGRAM_CONVERSATION_ASSIGNEE_KEYWORDS,
  INSTAGRAM_CONVERSATION_SEARCH_MAX_CHARACTERS,
  INSTAGRAM_CONVERSATION_SEARCH_MIN_CHARACTERS,
  INSTAGRAM_CONVERSATION_STATES,
} from './instagram-conversation.constants.js';

/** A query flag: `true` or `false`. */
const queryFlagSchema = z.enum(['true', 'false']);

/** A well-formed `mem_…` id — checked to be a member of this organization in the service. */
const memberIdSchema = z
  .string()
  .regex(publicIdPatternFor('membership'), 'errors:validation.invalidPublicId');

/**
 * Query of `GET /app/social/instagram/conversations` (route 155, 2.A.8): cursor paging (`limit`
 * 1–100, `after`), `state`, `assignee` (`me`, `none` or a `mem_…` id), `is_unread`,
 * `is_window_closing`, `channel_account_id`, `tag` and `q` (a username, 2–64). Strict.
 */
export const listInstagramConversationsQueryDto = cursorPaginationSchema
  .extend({
    state: z.enum(INSTAGRAM_CONVERSATION_STATES).optional(),
    assignee: z
      .union([z.enum(INSTAGRAM_CONVERSATION_ASSIGNEE_KEYWORDS), memberIdSchema])
      .optional(),
    is_unread: queryFlagSchema.optional(),
    is_window_closing: queryFlagSchema.optional(),
    channel_account_id: z
      .string()
      .regex(publicIdPatternFor('channelAccount'), 'errors:validation.invalidPublicId')
      .optional(),
    tag: z.string().trim().min(1).max(CONTACT_TAG_MAX_LENGTH).optional(),
    q: z
      .string()
      .trim()
      .min(INSTAGRAM_CONVERSATION_SEARCH_MIN_CHARACTERS)
      .max(INSTAGRAM_CONVERSATION_SEARCH_MAX_CHARACTERS)
      .optional(),
  })
  .strict();

/** The parsed query of {@link listInstagramConversationsQueryDto}. */
export type ListInstagramConversationsQueryInput = z.infer<
  typeof listInstagramConversationsQueryDto
>;

/**
 * Query of `GET /app/social/instagram/conversations/changes` (route 157, CV7): `since` — the last
 * answer's `next_since`, or for the first poll the ISO 8601 time the list was loaded. Strict.
 */
export const instagramConversationChangesQueryDto = z
  .object({ since: trimmedStringMinMax({ min: 1, max: 512 }) })
  .strict();

/** Path of the routes on one conversation (158–162). */
export const instagramConversationIdParamsDto = z
  .object({ instagram_conversation_id: trimmedStringMinMax({ min: 1, max: 28 }) })
  .strict();

/**
 * Body of `PATCH /app/social/instagram/conversations/{instagram_conversation_id}` (route 159,
 * 2.A.8): at least one of `state`, `taken_by_member_id` (a `mem_…` id assigns, `null` unassigns)
 * and `snoozed_until` (a future time within 30 days, `null` wakes it); optional
 * `expected_updated_at` (→ `409 record_changed`). Strict.
 */
export const updateInstagramConversationBodyDto = z
  .object({
    state: z.enum(INSTAGRAM_CONVERSATION_STATES).optional(),
    taken_by_member_id: memberIdSchema.nullable().optional(),
    snoozed_until: z.iso.datetime({ offset: true }).nullable().optional(),
    expected_updated_at: expectedUpdatedAtSchema,
  })
  .strict()
  .refine(
    (value) =>
      value.state !== undefined ||
      value.taken_by_member_id !== undefined ||
      value.snoozed_until !== undefined,
    { message: 'errors:validation.sendAtLeastOneField' },
  );

/** The parsed body of {@link updateInstagramConversationBodyDto}. */
export type UpdateInstagramConversationBodyInput = z.infer<
  typeof updateInstagramConversationBodyDto
>;

/**
 * Body of `POST …/{instagram_conversation_id}/read` (route 162, 2.A.8): optional `up_to_message_id`
 * (an `igcm_…` of this conversation; default its newest message). An empty or absent body is fine.
 */
export const markInstagramConversationReadBodyDto = z
  .object({
    up_to_message_id: z
      .string()
      .regex(
        publicIdPatternFor('instagramConversationMessage'),
        'errors:validation.invalidPublicId',
      )
      .optional(),
  })
  .strict()
  .nullish();

/** Body of take and release (routes 160, 161): none — an empty or absent body. */
export const emptyInstagramConversationActionBodyDto = z.object({}).strict().nullish();

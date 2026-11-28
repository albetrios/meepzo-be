import { z } from 'zod';
import { listSearchSortSchema } from '@/shared/utils/http/list-query.util.js';
import { expectedUpdatedAtSchema } from '@/shared/utils/validation/record-fields.util.js';
import { trimmedStringMinMax } from '@/shared/utils/validation/validation.util.js';
import {
  SAVED_REPLY_SORT_FIELDS,
  SAVED_REPLY_TEXT_MAX_BYTES,
  SAVED_REPLY_TITLE_MAX_CHARACTERS,
} from './saved-reply.constants.js';

/** A title: 1–100 characters after trim (SR3 — unique any case, checked by the service). */
const savedReplyTitleSchema = trimmedStringMinMax({
  min: 1,
  max: SAVED_REPLY_TITLE_MAX_CHARACTERS,
});

/** A text: not blank, 1–1,000 UTF-8 bytes (3.3); may hold `{first_name}` and `{username}` (SR6). */
const savedReplyTextSchema = z
  .string()
  .refine((text) => text.trim().length > 0, { message: 'errors:validation.savedReplyText' })
  .refine((text) => Buffer.byteLength(text, 'utf8') <= SAVED_REPLY_TEXT_MAX_BYTES, {
    message: 'errors:validation.savedReplyText',
  })
  .meta({
    description: `1–${SAVED_REPLY_TEXT_MAX_BYTES} UTF-8 bytes; may hold {first_name} and {username}, filled when a reply uses it.`,
  });

/**
 * Query of `GET /app/saved-replies` (route 170, 3.8): cursor paging (`limit` 1–100, default 25;
 * `after`), `q` (the title), `sort` (`title` — the default — or `use_count`), `order`. Strict.
 */
export const listSavedRepliesQueryDto = listSearchSortSchema(SAVED_REPLY_SORT_FIELDS);

/** The parsed query of {@link listSavedRepliesQueryDto}. */
export type ListSavedRepliesQueryInput = z.infer<typeof listSavedRepliesQueryDto>;

/** Path of the routes on one saved reply (172–174). */
export const savedReplyIdParamsDto = z
  .object({ saved_reply_id: trimmedStringMinMax({ min: 1, max: 28 }) })
  .strict();

/** Body of `POST /app/saved-replies` (route 171): `title`, `text`. Strict. */
export const createSavedReplyBodyDto = z
  .object({ title: savedReplyTitleSchema, text: savedReplyTextSchema })
  .strict();

/** The parsed body of {@link createSavedReplyBodyDto}. */
export type CreateSavedReplyBodyInput = z.infer<typeof createSavedReplyBodyDto>;

/**
 * Body of `PATCH /app/saved-replies/{saved_reply_id}` (route 173): at least one of `title` and
 * `text`; optional `expected_updated_at` (→ `409 record_changed`). Strict.
 */
export const updateSavedReplyBodyDto = z
  .object({
    title: savedReplyTitleSchema.optional(),
    text: savedReplyTextSchema.optional(),
    expected_updated_at: expectedUpdatedAtSchema,
  })
  .strict()
  .refine((value) => value.title !== undefined || value.text !== undefined, {
    message: 'errors:validation.sendAtLeastOneField',
  });

/** The parsed body of {@link updateSavedReplyBodyDto}. */
export type UpdateSavedReplyBodyInput = z.infer<typeof updateSavedReplyBodyDto>;

import { z } from 'zod';
import { INSTAGRAM_ID_REGEX } from '@/shared/constants/instagram.constants.js';
import { PAGINATION } from '@/shared/constants/pagination.constants.js';
import { trimmedStringMinMax } from '@/shared/utils/validation/validation.util.js';
import {
  INSTAGRAM_COMMENT_ANSWERED_FILTERS,
  INSTAGRAM_COMMENT_LIST_MAX_LIMIT,
} from './instagram-comment.constants.js';

/** Path of the comment list (175): the account. */
export const instagramCommentAccountParamsDto = z
  .object({ channel_account_id: trimmedStringMinMax({ min: 1, max: 28 }) })
  .strict();

/** Path of the routes on one comment (176–179): the account and the comment. */
export const instagramCommentParamsDto = z
  .object({
    channel_account_id: trimmedStringMinMax({ min: 1, max: 28 }),
    instagram_comment_id: trimmedStringMinMax({ min: 1, max: 28 }),
  })
  .strict();

/**
 * Query of `GET …/instagram/accounts/{channel_account_id}/comments` (route 175, routes-final § 1.8):
 * `media_id` (Meta's id of one post or reel, as the media routes show it), `answered` (`none` ·
 * `automation` · `team` · `unconfirmed` · `any`, default `any`), keyset paging (`limit` 1–50,
 * `after`). Strict.
 */
export const listInstagramCommentsQueryDto = z
  .object({
    media_id: z.string().regex(INSTAGRAM_ID_REGEX).optional(),
    answered: z.enum(INSTAGRAM_COMMENT_ANSWERED_FILTERS).default('any'),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(INSTAGRAM_COMMENT_LIST_MAX_LIMIT)
      .default(PAGINATION.DEFAULT_LIMIT),
    after: z.string().max(PAGINATION.MAX_CURSOR_LENGTH).optional(),
  })
  .strict();

/**
 * Body of `POST …/comments/{instagram_comment_id}/replies` (route 176, routes-final § 1.8): `text`
 * (1–2,200 characters once trimmed — checked in the validator). Needs `X-Idempotency-Key`. Strict.
 */
export const replyToInstagramCommentBodyDto = z.object({ text: z.string() }).strict();

/** Body of the hide and unhide routes (177, 178): none, an empty object at most. Strict. */
export const emptyInstagramCommentActionBodyDto = z.object({}).strict().nullish();

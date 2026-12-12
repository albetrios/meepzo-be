import { z } from 'zod';
import {
  INSTAGRAM_MEDIA_CURSOR_MAX_LENGTH,
  INSTAGRAM_MEDIA_KINDS,
  INSTAGRAM_MEDIA_PAGE_SIZE,
  INSTAGRAM_MEDIA_TYPES,
} from './instagram-media.constants.js';

/**
 * Query of `GET /app/social/instagram/accounts/{channel_account_id}/stories` and
 * `…/collaborative-media` (routes 14 and feat-instagram-collabs-and-media route 3, routes-final
 * § 2.C.8): Meta's own paging.
 *
 * @remarks
 * `limit` 1–50, default 25, passed on as Instagram's `limit`; `after` is Instagram's cursor from the
 * previous page's `meta.pagination.next`, 1–1000 characters, passed back untouched (never trimmed).
 * Strict: an unknown query field is a `400`.
 */
export const ListInstagramMediaQueryDto = z
  .object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(INSTAGRAM_MEDIA_PAGE_SIZE.maximum)
      .default(INSTAGRAM_MEDIA_PAGE_SIZE.default),
    after: z.string().min(1).max(INSTAGRAM_MEDIA_CURSOR_MAX_LENGTH).optional(),
  })
  .strict();

/** The parsed query of {@link ListInstagramMediaQueryDto}. */
export type ListInstagramMediaQueryInput = z.infer<typeof ListInstagramMediaQueryDto>;

/**
 * Query of `GET /app/social/instagram/accounts/{channel_account_id}/media` — the post picker
 * (route 13; feat-instagram-collabs-and-media route 1, IM4): the paging of
 * {@link ListInstagramMediaQueryDto} plus the two optional filters.
 *
 * @remarks
 * `kind` (`post` · `reel` · `ad_post`) and `media_type` (`image` · `video` · `carousel_album`), one
 * value each, may combine; a value outside its list is a `400` on that field. Strict.
 */
export const ListInstagramPostsQueryDto = ListInstagramMediaQueryDto.extend({
  kind: z.enum(INSTAGRAM_MEDIA_KINDS).optional(),
  media_type: z.enum(INSTAGRAM_MEDIA_TYPES).optional(),
}).strict();

/** The parsed query of {@link ListInstagramPostsQueryDto}. */
export type ListInstagramPostsQueryInput = z.infer<typeof ListInstagramPostsQueryDto>;

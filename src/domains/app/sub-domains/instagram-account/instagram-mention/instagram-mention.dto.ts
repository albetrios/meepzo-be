import { z } from 'zod';
import { PAGINATION } from '@/shared/constants/pagination.constants.js';
import {
  INSTAGRAM_MENTION_LIST_MAX_LIMIT,
  INSTAGRAM_MENTION_SOURCES,
} from './instagram-mention.constants.js';

/**
 * Query of `GET /app/social/instagram/accounts/{channel_account_id}/mentions` (route 180, routes-final
 * § 2.8): the source filter and the keyset page.
 *
 * @remarks
 * `source` one of `caption` · `comment` · `any` (default `any`); `limit` 1–50 (default 25); `after`
 * the previous page's `meta.pagination.next`. Strict: an unknown query field is a `400`.
 */
export const listInstagramMentionsQueryDto = z
  .object({
    source: z.enum([...INSTAGRAM_MENTION_SOURCES, 'any']).default('any'),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(INSTAGRAM_MENTION_LIST_MAX_LIMIT)
      .default(PAGINATION.DEFAULT_LIMIT),
    after: z.string().min(1).max(PAGINATION.MAX_CURSOR_LENGTH).optional(),
  })
  .strict();

/** The parsed query of {@link listInstagramMentionsQueryDto}. */
export type ListInstagramMentionsQueryInput = z.infer<typeof listInstagramMentionsQueryDto>;

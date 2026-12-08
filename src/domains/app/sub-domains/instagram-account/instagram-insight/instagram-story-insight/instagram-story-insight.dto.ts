import { z } from 'zod';
import { PAGINATION } from '@/shared/constants/pagination.constants.js';
import { INSTAGRAM_INSIGHT_LIST_MAX_LIMIT } from '@/domains/app/sub-domains/instagram-account/instagram-insight/instagram-insight.constants.js';

/**
 * Query of `GET …/insights/stories` (route 188, routes-final § 2.8): the keyset page, newest first.
 *
 * @remarks
 * `limit` 1–50 (default 25); `after` the previous page's `meta.pagination.next`. Strict: an unknown
 * query field is a `400`.
 */
export const listInstagramStoryInsightsQueryDto = z
  .object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(INSTAGRAM_INSIGHT_LIST_MAX_LIMIT)
      .default(PAGINATION.DEFAULT_LIMIT),
    after: z.string().min(1).max(PAGINATION.MAX_CURSOR_LENGTH).optional(),
  })
  .strict();

/** The parsed query of {@link listInstagramStoryInsightsQueryDto}. */
export type ListInstagramStoryInsightsQueryInput = z.infer<
  typeof listInstagramStoryInsightsQueryDto
>;

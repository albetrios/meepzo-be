import { z } from 'zod';
import { PAGINATION } from '@/shared/constants/pagination.constants.js';
import { INSTAGRAM_ID_REGEX } from '@/shared/constants/instagram.constants.js';
import { trimmedStringMinMax } from '@/shared/utils/validation/validation.util.js';
import {
  INSTAGRAM_INSIGHT_LIST_MAX_LIMIT,
  INSTAGRAM_INSIGHT_MEDIA_SORTS,
} from './instagram-insight.constants.js';

/** A day of the organization's calendar, `YYYY-MM-DD`. */
const insightDayDto = z.iso.date();

/**
 * Query of `GET …/insights` and `…/insights/media/{instagram_media_id}` (routes 185 and 187,
 * routes-final § 2.8): the range.
 *
 * @remarks
 * `from` / `to` dates of the organization's time zone, `to` included, default the last 30 days; the
 * range checks (order, today, 13 months) are the service's — they need the organization's day.
 * Strict: an unknown query field is a `400`.
 */
export const instagramInsightRangeQueryDto = z
  .object({ from: insightDayDto.optional(), to: insightDayDto.optional() })
  .strict();

/** The parsed query of {@link instagramInsightRangeQueryDto}. */
export type InstagramInsightRangeQueryInput = z.infer<typeof instagramInsightRangeQueryDto>;

/**
 * Query of `GET …/insights/media` (route 186, § 2.8): the sort, the range and the keyset page.
 *
 * @remarks
 * `sort` one of `dms_started` · `reach` · `views` (default `dms_started`); `limit` 1–50 (default 25);
 * `after` the previous page's `meta.pagination.next`. Strict.
 */
export const listInstagramMediaInsightsQueryDto = z
  .object({
    sort: z.enum(INSTAGRAM_INSIGHT_MEDIA_SORTS).default('dms_started'),
    from: insightDayDto.optional(),
    to: insightDayDto.optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(INSTAGRAM_INSIGHT_LIST_MAX_LIMIT)
      .default(PAGINATION.DEFAULT_LIMIT),
    after: z.string().min(1).max(PAGINATION.MAX_CURSOR_LENGTH).optional(),
  })
  .strict();

/** The parsed query of {@link listInstagramMediaInsightsQueryDto}. */
export type ListInstagramMediaInsightsQueryInput = z.infer<
  typeof listInstagramMediaInsightsQueryDto
>;

/**
 * Path of route 187: the account and Meta's id of one of its posts or reels (digits — no public id,
 * as route 175's post filter, E-D13).
 */
export const instagramMediaInsightParamsDto = z
  .object({
    channel_account_id: trimmedStringMinMax({ min: 1, max: 28 }),
    instagram_media_id: z.string().regex(INSTAGRAM_ID_REGEX),
  })
  .strict();

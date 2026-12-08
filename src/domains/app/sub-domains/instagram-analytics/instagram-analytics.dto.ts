import { z } from 'zod';
import { calendarDateSchema } from '@/shared/utils/validation/record-fields.util.js';
import { INSTAGRAM_ANALYTICS_GROUP_BY } from './instagram-analytics.constants.js';

/**
 * Query of the three analytics reads (routes 182–184, routes-final § 1.8): the range and how it is
 * grouped.
 *
 * @remarks
 * `from` / `to` are `YYYY-MM-DD` days of the organization's time zone, `to` included (default: the last
 * 30 days, today included); `group_by` one of `day` · `week` · `month` (default `day`; a week starts
 * Monday). The range rules (`from` after `to`, past 13 months, into the future) are the validator's
 * (they need the organization's today). Strict: an unknown query field is a `400`.
 */
export const instagramAnalyticsQueryDto = z
  .object({
    from: calendarDateSchema.optional(),
    to: calendarDateSchema.optional(),
    group_by: z.enum(INSTAGRAM_ANALYTICS_GROUP_BY).default('day'),
  })
  .strict();

/** The parsed query of {@link instagramAnalyticsQueryDto}. */
export type InstagramAnalyticsQueryInput = z.infer<typeof instagramAnalyticsQueryDto>;

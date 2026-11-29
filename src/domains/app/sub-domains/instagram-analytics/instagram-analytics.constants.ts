/**
 * Our own Instagram numbers' fixed lists and limits (feat-instagram-insights routes-final § 1,
 * AN1–AN6): the day counts' slots, groupings and counters. Their keep time and the read range are
 * the insights' shared ones in `@/shared/constants/instagram.constants.ts`.
 */

/**
 * The slot rows one count is spread over (AN2): a count lands in `contact id mod 8`, and every read
 * sums the slots — so two contacts' events of one account, day and automation never wait on one row.
 *
 * @remarks
 * Rationale: the send meter spreads its hot month rows the same way (`MESSAGE_MONTH_COUNT_SLOTS`);
 * eight is enough for one account × day × automation. Consequences of change: more → more rows per
 * read; fewer → hotter rows. The column's CHECK (`chk_instagram_analytics_day_counts_slot`) must
 * match. Last reviewed: 2026-11-29.
 */
export const INSTAGRAM_ANALYTICS_SLOTS = 8;

/** How a range is grouped (§ 1.8): by `day`, `week` (from Monday) or `month`; default `day`. */
export const INSTAGRAM_ANALYTICS_GROUP_BY = ['day', 'week', 'month'] as const;

/** One value of {@link INSTAGRAM_ANALYTICS_GROUP_BY}. */
export type InstagramAnalyticsGroupBy = (typeof INSTAGRAM_ANALYTICS_GROUP_BY)[number];

/**
 * The counters of one day-count row (§ 1.3), in column order — the numbers every read returns
 * (`average_response_seconds` is computed from the last two).
 */
export const INSTAGRAM_ANALYTICS_COUNTERS = [
  'dms_sent',
  'replies_received',
  'links_tapped',
  'emails_collected',
  'phones_collected',
  'new_contacts',
  'responses',
  'response_seconds_total',
] as const;

/** One value of {@link INSTAGRAM_ANALYTICS_COUNTERS}. */
export type InstagramAnalyticsCounter = (typeof INSTAGRAM_ANALYTICS_COUNTERS)[number];

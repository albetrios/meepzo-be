import { INSTAGRAM_INSIGHTS_KEEP_DAYS } from '@/shared/constants/instagram.constants.js';
import { INSTAGRAM_MENTION_MEDIA_TYPE_MAX_LENGTH } from '@/domains/app/sub-domains/instagram-account/instagram-mention/instagram-mention.constants.js';

/**
 * The Instagram story insight's fixed lists and limits (feat-instagram-insights routes-final § 2.B,
 * IN4): an ended story's final numbers, as Meta's `story_insights` webhook sends them.
 */

/**
 * The story numbers the `story_insights` webhook carries (IN4) — every other numeric field of its
 * `value` is kept too, but not documented. ⚠️ The payload is unverified against Meta (owner test NO1).
 */
export const INSTAGRAM_STORY_INSIGHT_METRICS = [
  'impressions',
  'reach',
  'taps_forward',
  'taps_back',
  'exits',
  'replies',
] as const;

/** A story's media type as stored (`image`, `video`), lower case — the media table's width. */
export const INSTAGRAM_STORY_INSIGHT_MEDIA_TYPE_MAX_LENGTH =
  INSTAGRAM_MENTION_MEDIA_TYPE_MAX_LENGTH;

/**
 * Days a story's numbers are kept after their month's part ends (IN6, K3): the insights' 13 months,
 * dropped by the shared partition upkeep.
 */
export const INSTAGRAM_STORY_INSIGHT_KEEP_DAYS = INSTAGRAM_INSIGHTS_KEEP_DAYS;

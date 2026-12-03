import type { InstagramFollowerDemographicsTimeframe } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import { INSTAGRAM_INSIGHTS_KEEP_DAYS } from '@/shared/constants/instagram.constants.js';
import { INSTAGRAM_MENTION_LIST_MAX_LIMIT } from '@/domains/app/sub-domains/instagram-account/instagram-mention/instagram-mention.constants.js';

/**
 * The Instagram insight's fixed lists and limits (feat-instagram-insights routes-final § 2, IN1–IN7):
 * what a snapshot is of, which Meta metrics it asks for, how long it is kept and the routes' pages.
 */

/** What a daily snapshot is of (IN2, § 2.3): the account itself, or one of its posts and reels. */
export const INSTAGRAM_INSIGHT_SNAPSHOT_SUBJECTS = ['account', 'media'] as const;

/** One value of {@link INSTAGRAM_INSIGHT_SNAPSHOT_SUBJECTS}. */
export type InstagramInsightSnapshotSubject = (typeof INSTAGRAM_INSIGHT_SNAPSHOT_SUBJECTS)[number];

/**
 * The account metrics the daily snapshot asks Meta for (IN3) — one day each, `metric_type=total_value`.
 * Checked against Meta's Instagram User Insights reference (v27.0) on 2026-12-02: the retired
 * `profile_views` and `website_clicks` are gone, with no replacement (feat-never-silent N-D15, N-D20 —
 * `iterations/feat-never-silent-2026-12-02-cvwd/plans/meta-metrics-audit.md`). An unknown name Meta
 * answers is kept but not documented.
 */
export const INSTAGRAM_ACCOUNT_INSIGHT_METRICS = [
  'reach',
  'views',
  'accounts_engaged',
  'total_interactions',
] as const;

/**
 * The account's audience breakdowns (IN3) — `follower_demographics`, lifetime, on the account
 * snapshot only, when Meta answers them (it holds them back below its follower threshold).
 * ⚠️ Unverified (owner test NO1).
 */
export const INSTAGRAM_ACCOUNT_DEMOGRAPHIC_BREAKDOWNS = [
  'age',
  'gender',
  'country',
  'city',
] as const;

/**
 * The window Meta counts the account's audience over (`follower_demographics`' required `timeframe`,
 * fix-instagram-automation-test-run R21, D26): the last 30 days — the snapshot's own window for posts
 * and reels ({@link INSTAGRAM_INSIGHT_RECENT_MEDIA_DAYS}). ⚠️ Unverified (NO1).
 */
export const INSTAGRAM_ACCOUNT_DEMOGRAPHIC_TIMEFRAME =
  'last_30_days' as const satisfies InstagramFollowerDemographicsTimeframe;

/**
 * A post's or reel's lifetime metrics the daily snapshot asks Meta for (IN3) — each listed for posts and
 * reels in Meta's Media Insights reference (v27.0), checked 2026-12-02 (feat-never-silent N-D20). Album
 * children are never stored, so never asked for (Meta serves none).
 */
export const INSTAGRAM_MEDIA_INSIGHT_METRICS = [
  'reach',
  'views',
  'likes',
  'comments',
  'shares',
  'saved',
  'total_interactions',
] as const;

/**
 * Days back a post or reel is snapshotted daily (N-D5): the last 30 days' posts and reels, plus any
 * with a live automation whatever its age.
 */
export const INSTAGRAM_INSIGHT_RECENT_MEDIA_DAYS = 30;

/** The most posts one account's daily snapshot reads (one Meta call each) — a run's bound (N-D5). */
export const INSTAGRAM_INSIGHT_SNAPSHOT_MEDIA_MAX = 60;

/**
 * Days a snapshot is kept after its month's part ends (IN6, K3): the insights' 13 months, dropped by
 * the shared partition upkeep.
 */
export const INSTAGRAM_INSIGHT_KEEP_DAYS = INSTAGRAM_INSIGHTS_KEEP_DAYS;

/** Route 186's sorts (§ 2.8): DMs started from the post (default), or Meta's reach or views. */
export const INSTAGRAM_INSIGHT_MEDIA_SORTS = ['dms_started', 'reach', 'views'] as const;

/** One value of {@link INSTAGRAM_INSIGHT_MEDIA_SORTS}. */
export type InstagramInsightMediaSort = (typeof INSTAGRAM_INSIGHT_MEDIA_SORTS)[number];

/** Route 186's page (§ 2.8): at most this many posts — the lists' 50. */
export const INSTAGRAM_INSIGHT_LIST_MAX_LIMIT = INSTAGRAM_MENTION_LIST_MAX_LIMIT;

/**
 * Whether the account's Meta numbers can be shown (§ 2.5): `available`, or
 * `permission_not_granted` — the login never granted `instagram_manage_insights` (the routes then
 * answer empty data and the fix `reconnect`).
 */
export const INSTAGRAM_INSIGHTS_STATUSES = ['available', 'permission_not_granted'] as const;

/** One value of {@link INSTAGRAM_INSIGHTS_STATUSES}. */
export type InstagramInsightsStatus = (typeof INSTAGRAM_INSIGHTS_STATUSES)[number];

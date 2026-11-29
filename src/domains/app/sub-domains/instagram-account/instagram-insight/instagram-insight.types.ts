import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type { ChannelAccountKey } from '@/domains/app/sub-domains/channel-account/channel-account.repository.js';
import type {
  InstagramInsightMediaSort,
  InstagramInsightsStatus,
} from './instagram-insight.constants.js';

/** The range query of routes 185 and 187 (§ 2.8): dates of the organization's time zone, optional. */
export interface InstagramInsightRangeQuery {
  from: string | undefined;
  to: string | undefined;
}

/** The parsed query of route 186 (§ 2.8). */
export interface InstagramInsightMediaListQuery extends InstagramInsightRangeQuery {
  sort: InstagramInsightMediaSort;
  limit: number;
  after: string | undefined;
}

/** What routes 185–187's service reads with. */
export interface InstagramInsightReadInput {
  scope: OrganizationPrincipalDatabaseScope;
  /** `cha_…` — the route's `{channel_account_id}`. */
  channelAccountPublicId: string;
}

/** One day of a series (§ 2.6): the organization's day and Meta's numbers that day. */
export interface InstagramInsightSeriesPoint {
  snapshot_date: string;
  metrics: Record<string, number>;
}

/**
 * The account insights (routes-final § 2.6) — route 185: whether the numbers can be shown, the newest
 * snapshot of the range and its daily series.
 *
 * @remarks
 * Snake_case wire keys; `metrics` and `demographics` are Meta's names as Meta answered them (⚠️ owner
 * test NO1); `latest` is `null` when the range holds no snapshot.
 */
export interface InstagramAccountInsightsOutput {
  insights_status: InstagramInsightsStatus;
  latest: {
    snapshot_date: string;
    metrics: Record<string, number>;
    demographics: Record<string, unknown> | null;
  } | null;
  series: InstagramInsightSeriesPoint[];
}

/** A post or reel as the insight routes show it (§ 2.6 `media`) — `id` is Meta's media id (E-D13). */
export interface InstagramInsightMediaOutput {
  id: string;
  permalink: string | null;
  thumbnail_url: string | null;
  media_type: string | null;
  /** ISO 8601; `null` when the post is not stored. */
  posted_at: string | null;
}

/**
 * The media insight (§ 2.6) — one post of route 186's ranking: its newest numbers in the range, the
 * DMs it started in the range, and the value it ranks by (`null` for reach / views without a snapshot).
 */
export interface InstagramMediaInsightOutput {
  media: InstagramInsightMediaOutput;
  latest_metrics: Record<string, number> | null;
  dms_started: number;
  rank_value: number | null;
}

/** The media insight detail (§ 2.6) — route 187: one post's series beside its DMs started by day. */
export interface InstagramMediaInsightDetailOutput {
  media: InstagramInsightMediaOutput;
  series: InstagramInsightSeriesPoint[];
  dms_started_series: Array<{ day_date: string; dms_started: number }>;
}

/** One page of route 186. */
export interface InstagramInsightPage<TItem> {
  items: TItem[];
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
  insights_status: InstagramInsightsStatus;
}

/** A route's answer and the account's insights status, for `meta.insights_status` (§ 2.5). */
export interface InstagramInsightAnswer<TData> {
  data: TData;
  insights_status: InstagramInsightsStatus;
}

/**
 * "DMs started from this post" (IN5): our day counts by post — sub-domain 1's (the analytics day
 * counts, `app.instagram_analytics_day_counts`), never the runs (K2).
 *
 * @remarks
 * Notes: the analytics service implements it (feat-instagram-insights ROUTE row R4); this sub-domain
 * reads it through the port only, so it never imports the analytics folder.
 */
export interface InstagramInsightDmsStartedReader {
  /** Every post's DMs started in the range (`YYYY-MM-DD`, both included), by Meta media id. */
  sumDmsStartedByMedia(
    input: ChannelAccountKey & {
      scope: OrganizationPrincipalDatabaseScope;
      from: string;
      to: string;
    },
  ): Promise<ReadonlyMap<string, number>>;
  /** One post's DMs started per day of the range, days with none left out. */
  listDmsStartedByDay(
    input: ChannelAccountKey & {
      scope: OrganizationPrincipalDatabaseScope;
      instagramMediaId: string;
      from: string;
      to: string;
    },
  ): Promise<Array<{ day_date: string; dms_started: number }>>;
}

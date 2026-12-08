import type { InstagramInsightsStatus } from './instagram-insight.constants.js';
import type {
  InstagramInsightSeriesRow,
  InstagramInsightStoredMediaRow,
} from './instagram-insight.repository.js';
import type {
  InstagramAccountInsightsOutput,
  InstagramInsightMediaOutput,
  InstagramInsightSeriesPoint,
} from './instagram-insight.types.js';

/** One day of a series as the routes show it. Pure. */
export function serializeInstagramInsightSeriesPoint(
  row: InstagramInsightSeriesRow,
): InstagramInsightSeriesPoint {
  return { snapshot_date: row.snapshot_date, metrics: row.metrics };
}

/**
 * Maps the account's snapshots of a range to the account insights (route 185, routes-final § 2.6):
 * the newest day as `latest` (with its demographics), every day as the series. Pure.
 */
export function serializeInstagramAccountInsights({
  insights_status,
  rows,
}: {
  insights_status: InstagramInsightsStatus;
  /** Oldest first, as the repository reads them. */
  rows: ReadonlyArray<InstagramInsightSeriesRow & { demographics: Record<string, unknown> | null }>;
}): InstagramAccountInsightsOutput {
  const newest = rows.at(-1);
  return {
    insights_status,
    latest:
      newest === undefined
        ? null
        : {
            snapshot_date: newest.snapshot_date,
            metrics: newest.metrics,
            demographics: newest.demographics,
          },
    series: rows.map(serializeInstagramInsightSeriesPoint),
  };
}

/**
 * A post as the insight routes show it (§ 2.6 `media`): Meta's id, and the stored post's link,
 * thumbnail, type and publish time — `null` fields when the post is not stored. Pure.
 */
export function serializeInstagramInsightMedia({
  instagram_media_id,
  stored,
}: {
  instagram_media_id: string;
  stored: InstagramInsightStoredMediaRow | undefined;
}): InstagramInsightMediaOutput {
  return {
    id: instagram_media_id,
    permalink: stored?.permalink ?? null,
    thumbnail_url: stored?.thumbnail_url ?? null,
    media_type: stored?.media_type ?? null,
    posted_at: stored?.published_at.toISOString() ?? null,
  };
}

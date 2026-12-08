import { encodeListCursor, parseListCursor } from '@/shared/utils/http/pagination.util.js';
import { computeListFilterFingerprint } from '@/shared/utils/http/list-query.util.js';
import type { InstagramInsightMediaSort } from './instagram-insight.constants.js';

/** One post route 186 may rank: its newest numbers in the range and the DMs it started. */
export interface InstagramInsightRankCandidate {
  instagramMediaId: string;
  latestMetrics: Record<string, number> | null;
  dmsStarted: number;
}

/** A ranked post: the candidate and the value it ranks by (`null` sorts last). */
export interface InstagramInsightRankedItem extends InstagramInsightRankCandidate {
  rankValue: number | null;
}

/** One ranked page with the next page's cursor. */
export interface InstagramInsightRankedPage {
  items: InstagramInsightRankedItem[];
  has_more: boolean;
  next_cursor: string | null;
}

/** The cursor's fixed `created_at` — the ranking keys on its `sort_value` only. */
const RANK_CURSOR_CREATED_AT = new Date(0).toISOString();

/** Meta's ids are digits: a longer id is the larger one, then text order. */
function compareMediaIds({ left, right }: { left: string; right: string }): number {
  if (left.length !== right.length) return left.length - right.length;
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/** The ranking's order: the value high to low, `null` last, then the newer Meta id first. */
function compareRanked({
  left,
  right,
}: {
  left: Pick<InstagramInsightRankedItem, 'rankValue' | 'instagramMediaId'>;
  right: Pick<InstagramInsightRankedItem, 'rankValue' | 'instagramMediaId'>;
}): number {
  if (left.rankValue !== right.rankValue) {
    if (left.rankValue === null) return 1;
    if (right.rankValue === null) return -1;
    return right.rankValue - left.rankValue;
  }
  return compareMediaIds({ left: right.instagramMediaId, right: left.instagramMediaId });
}

/** The cursor's `sort_value`: `<value or empty>|<Meta media id>`. */
function toSortValue(item: InstagramInsightRankedItem): string {
  return `${item.rankValue === null ? '' : String(item.rankValue)}|${item.instagramMediaId}`;
}

/** A cursor's position, or `null` for the first page (absent, foreign, or minted under other filters). */
function readCursorPosition({
  after,
  fingerprint,
}: {
  after: string | undefined;
  fingerprint: string;
}): Pick<InstagramInsightRankedItem, 'rankValue' | 'instagramMediaId'> | null {
  const cursor = parseListCursor(after);
  if (cursor === null || cursor.filter_fingerprint !== fingerprint) return null;
  const separator = cursor.sort_value?.lastIndexOf('|') ?? -1;
  if (cursor.sort_value == null || separator < 0) return null;
  const rankText = cursor.sort_value.slice(0, separator);
  const rankValue = rankText === '' ? null : Number(rankText);
  if (rankValue !== null && !Number.isFinite(rankValue)) return null;
  return { rankValue, instagramMediaId: cursor.sort_value.slice(separator + 1) };
}

/**
 * Route 186's ranking (feat-instagram-insights routes-final § 2.7–2.8): every candidate post ranked by
 * the DMs it started, or by Meta's reach or views in its newest snapshot of the range — high to low,
 * a post without the number last, then the newer post first — and one keyset page of it.
 *
 * @remarks
 * - **Algorithm:** the rank value per sort (`dms_started` → the count; `reach` / `views` → the
 *   newest snapshot's metric, `null` without one); a total order on (value, Meta id); the page starts
 *   after the cursor's (value, id) and takes `limit` items, the next cursor minted from the last one.
 * - **Failure modes:** none — a cursor minted under another sort, range or account restarts at the
 *   first page (as every keyset list).
 * - **Side effects:** none; pure. The candidate set is bounded by its reader (the range's snapshotted
 *   posts and the posts that started DMs).
 */
export function rankInstagramMediaInsights({
  candidates,
  sort,
  limit,
  after,
  filters,
}: {
  candidates: readonly InstagramInsightRankCandidate[];
  sort: InstagramInsightMediaSort;
  limit: number;
  after: string | undefined;
  /** The list's account and range, folded into the cursor fingerprint. */
  filters: Readonly<Record<string, unknown>>;
}): InstagramInsightRankedPage {
  const fingerprint = computeListFilterFingerprint({ q: undefined, sort, order: 'desc', filters });
  const ranked = candidates
    .map((candidate) => ({
      ...candidate,
      rankValue:
        sort === 'dms_started' ? candidate.dmsStarted : (candidate.latestMetrics?.[sort] ?? null),
    }))
    .sort((left, right) => compareRanked({ left, right }));
  const position = readCursorPosition({ after, fingerprint });
  const remaining =
    position === null
      ? ranked
      : ranked.filter((item) => compareRanked({ left: item, right: position }) > 0);
  const items = remaining.slice(0, limit);
  const hasMore = remaining.length > limit;
  const last = items.at(-1);
  return {
    items,
    has_more: hasMore,
    next_cursor:
      hasMore && last !== undefined
        ? encodeListCursor({
            created_at: RANK_CURSOR_CREATED_AT,
            sort_value: toSortValue(last),
            filter_fingerprint: fingerprint,
          })
        : null,
  };
}

import { createHash } from 'node:crypto';
import {
  populateTombstonedCacheEntry,
  readTombstonedCacheEntry,
} from '@/infrastructure/cache/redis-tombstone-cache.util.js';
import { recordReadCacheRequest } from '@/infrastructure/observability/metrics/prometheus-metrics.js';
import { INSTAGRAM_PICKER_CACHE_TTL_SECONDS } from '@/shared/constants/ttl.constants.js';

/** Logical key prefix. ioredis prepends the deployment prefix; never include it here. */
const INSTAGRAM_PICKER_CACHE_PREFIX = 'app:instagram_picker';

/** Metric label and log-event namespace for this cache. */
const INSTAGRAM_PICKER_CACHE_NAME = 'app_instagram_picker';

/** The three cached pickers (feat-instagram-collabs-and-media IM7, routes 1–3). */
export type InstagramPickerList = 'media' | 'stories' | 'collaborative_media';

/**
 * The key of one cached picker page — every part from verified data or the validated query
 * (be-read-cache-guard rule 1, CC5).
 */
export interface InstagramPickerCacheKey {
  /** The verified scope's organization public id — never a request parameter. */
  organizationPublicId: string;
  /** `cha_…` — from the account row the access check just read inside that scope, not the path. */
  channelAccountPublicId: string;
  /** `chc_…` — the account's connection, from the same access check. */
  channelConnectionPublicId: string;
  /** The connection's list-cache generation read before the Meta call (CC4). */
  generation: number;
  list: InstagramPickerList;
  limit: number;
  after: string | undefined;
  /** The post picker's filters (IM4); `undefined` on the other lists. */
  kind: string | undefined;
  mediaType: string | undefined;
  /** Whether the connection holds `pages_read_engagement` — a page with partners differs (IM1). */
  isCollaboratorsAccessGranted: boolean;
}

/** One cached picker page: the serialized items and Meta's cursor. */
export interface CachedInstagramPickerPage<TItem> {
  items: TItem[];
  nextCursor: string | null;
}

/** The JSON-safe stored shape — the items are already the route's snake_case, JSON-safe output. */
interface StoredInstagramPickerPage {
  items: unknown[];
  next_cursor: string | null;
}

/**
 * `app:instagram_picker:<organization>:<channel account>:<connection>:<generation>:<list>:<query hash>`.
 *
 * @remarks
 * Keyed on the ORGANIZATION first: `app.channel_accounts` and `app.channel_connections` are FORCE
 * RLS on the organization arm, so an account is visible only inside its organization, and the
 * organization segment comes from the verified scope. The account and connection segments come
 * from the access check's rows read in that scope — so a key can only name an account the caller's
 * organization owns. The connection's generation (CC4) is baked in, so a bump makes every older
 * page unreachable. The query's parts (`limit`, `after`, the filters, the permission flag) are
 * hashed after validation into the tail — `after` is Meta's opaque cursor of up to 1000
 * characters, so the key stays short.
 */
function buildInstagramPickerCacheKey(key: InstagramPickerCacheKey): string {
  const queryHash = createHash('sha256')
    .update(
      JSON.stringify([
        key.limit,
        key.after ?? null,
        key.kind ?? null,
        key.mediaType ?? null,
        key.isCollaboratorsAccessGranted,
      ]),
    )
    .digest('hex');
  return [
    INSTAGRAM_PICKER_CACHE_PREFIX,
    key.organizationPublicId,
    key.channelAccountPublicId,
    key.channelConnectionPublicId,
    String(key.generation),
    key.list,
    queryHash,
  ].join(':');
}

/** The cached page, or `null` when the payload is not what {@link setCachedInstagramPickerPage} wrote. */
function parseCachedPage<TItem>(cached: string): CachedInstagramPickerPage<TItem> | null {
  try {
    const parsed = JSON.parse(cached) as Partial<StoredInstagramPickerPage> | null;
    if (typeof parsed !== 'object' || parsed === null || !Array.isArray(parsed.items)) return null;
    if (!(parsed.next_cursor === null || typeof parsed.next_cursor === 'string')) return null;
    return { items: parsed.items as TItem[], nextCursor: parsed.next_cursor };
  } catch {
    return null;
  }
}

/**
 * Returns a cached Instagram picker page, or `null` on a miss (feat-instagram-collabs-and-media
 * IM7).
 *
 * @remarks
 * - **Algorithm:** one Redis `GET` through the tombstone protocol; a payload that does not parse is
 *   a miss, never trusted.
 * - **Failure modes:** Redis errors surface as a miss (logged by the shared util) — the caller reads
 *   Meta (fail-open). Never throws.
 * - **Side effects:** increments `read_cache_requests_total{cache="app_instagram_picker"}`.
 * - **Notes:** the caller reads it only AFTER the route's gate and the access check (organization,
 *   account, connection `connected`, token present), so a broken or revoked connection never reads
 *   a cached page. This cache sits outside RLS.
 */
export async function getCachedInstagramPickerPage<TItem>(
  key: InstagramPickerCacheKey,
): Promise<CachedInstagramPickerPage<TItem> | null> {
  const cached = await readTombstonedCacheEntry({
    key: buildInstagramPickerCacheKey(key),
    metricName: INSTAGRAM_PICKER_CACHE_NAME,
  });
  const page = cached === null ? null : parseCachedPage<TItem>(cached);
  recordReadCacheRequest({
    cache: INSTAGRAM_PICKER_CACHE_NAME,
    result: page === null ? 'miss' : 'hit',
  });
  return page;
}

/**
 * Caches an Instagram picker page read from Meta (feat-instagram-collabs-and-media IM7).
 *
 * @remarks
 * - **Algorithm:** `SET … EX … NX` via the shared protocol, under the generation the caller read
 *   before its Meta call — a page computed before a bump lands under the old generation and is never
 *   read again.
 * - **Failure modes:** swallowed — the caller already has the page.
 * - **Side effects:** one short-lived Redis key.
 * - **Notes:** TTL is {@link INSTAGRAM_PICKER_CACHE_TTL_SECONDS} (≤ 60 s). Only a successful answer
 *   is cached — an error or a `503` never reaches here. Nothing tombstones a single page: the
 *   connection's generation (CC4) is the invalidation, and a deleted or new post shows within the
 *   TTL.
 */
export async function setCachedInstagramPickerPage<TItem>({
  key,
  page,
}: {
  key: InstagramPickerCacheKey;
  page: CachedInstagramPickerPage<TItem>;
}): Promise<void> {
  const stored: StoredInstagramPickerPage = { items: page.items, next_cursor: page.nextCursor };
  await populateTombstonedCacheEntry({
    key: buildInstagramPickerCacheKey(key),
    value: JSON.stringify(stored),
    ttlSeconds: INSTAGRAM_PICKER_CACHE_TTL_SECONDS,
    metricName: INSTAGRAM_PICKER_CACHE_NAME,
  });
}

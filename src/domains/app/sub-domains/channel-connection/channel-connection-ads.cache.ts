import { createHash } from 'node:crypto';
import {
  populateTombstonedCacheEntry,
  readTombstonedCacheEntry,
} from '@/infrastructure/cache/redis-tombstone-cache.util.js';
import { recordReadCacheRequest } from '@/infrastructure/observability/metrics/prometheus-metrics.js';
import { CHANNEL_CONNECTION_ADS_CACHE_TTL_SECONDS } from '@/shared/constants/ttl.constants.js';
import type { MetaAdOutput } from './channel-connection.types.js';

/** Logical key prefix. ioredis prepends the deployment prefix; never include it here. */
const CHANNEL_CONNECTION_ADS_CACHE_PREFIX = 'app:connection_ads';

/** Metric label and log-event namespace for this cache. */
const CHANNEL_CONNECTION_ADS_CACHE_NAME = 'app_connection_ads';

/** The key of one cached ad page — every part from verified data or the validated query (CC5). */
export interface ChannelConnectionAdsCacheKey {
  /** The verified scope's organization public id — never a request parameter. */
  organizationPublicId: string;
  /** `chc_…` — from the connection row the access check (`readAdAccess`) just read in that scope. */
  channelConnectionPublicId: string;
  /** The connection's list-cache generation read before the Meta calls (CC4). */
  generation: number;
  /** Meta's ad account id, digits — validated by the route. */
  adAccountId: string;
  limit: number;
  after: string | undefined;
}

/** One cached ad page — the whole granted answer, so a hit skips both Meta calls (CC3). */
export interface CachedChannelConnectionAdPage {
  items: MetaAdOutput[];
  nextCursor: string | null;
}

/** The JSON-safe stored shape — the items are already the route's snake_case output. */
interface StoredChannelConnectionAdPage {
  items: MetaAdOutput[];
  next_cursor: string | null;
}

/**
 * `app:connection_ads:<organization>:<connection>:<generation>:<query hash>`.
 *
 * @remarks
 * Keyed on the ORGANIZATION first: `app.channel_connections` is FORCE RLS on the organization arm,
 * so a connection is visible only inside its organization. The organization segment comes from the
 * verified scope and the connection segment from the row `readAdAccess` read in that scope — never
 * the path's `{channel_connection_id}` — so a key can only name a connection the caller's
 * organization owns. The generation (CC4) is baked in; `ad_account_id`, `limit` and `after` are
 * hashed after validation into the tail.
 */
function buildChannelConnectionAdsCacheKey(key: ChannelConnectionAdsCacheKey): string {
  const queryHash = createHash('sha256')
    .update(JSON.stringify([key.adAccountId, key.limit, key.after ?? null]))
    .digest('hex');
  return [
    CHANNEL_CONNECTION_ADS_CACHE_PREFIX,
    key.organizationPublicId,
    key.channelConnectionPublicId,
    String(key.generation),
    queryHash,
  ].join(':');
}

/** The cached page, or `null` when the payload is not what {@link setCachedChannelConnectionAdPage} wrote. */
function parseCachedAdPage(cached: string): CachedChannelConnectionAdPage | null {
  try {
    const parsed = JSON.parse(cached) as Partial<StoredChannelConnectionAdPage> | null;
    if (typeof parsed !== 'object' || parsed === null || !Array.isArray(parsed.items)) return null;
    if (!(parsed.next_cursor === null || typeof parsed.next_cursor === 'string')) return null;
    return { items: parsed.items, nextCursor: parsed.next_cursor };
  } catch {
    return null;
  }
}

/**
 * Returns a cached ad page of a connection, or `null` on a miss (feat-instagram-collabs-and-media
 * CC3).
 *
 * @remarks
 * - **Algorithm:** one Redis `GET` through the tombstone protocol; a payload that does not parse is
 *   a miss, never trusted.
 * - **Failure modes:** Redis errors surface as a miss (logged by the shared util) — the caller reads
 *   Meta (fail-open). Never throws.
 * - **Side effects:** increments `read_cache_requests_total{cache="app_connection_ads"}`.
 * - **Notes:** read only AFTER the route's gate and `readAdAccess` (organization, connection
 *   `connected`, `ads_read` held, token present) — a connection without `ads_read` answers the
 *   empty `missing` page before the cache. This cache sits outside RLS.
 */
export async function getCachedChannelConnectionAdPage(
  key: ChannelConnectionAdsCacheKey,
): Promise<CachedChannelConnectionAdPage | null> {
  const cached = await readTombstonedCacheEntry({
    key: buildChannelConnectionAdsCacheKey(key),
    metricName: CHANNEL_CONNECTION_ADS_CACHE_NAME,
  });
  const page = cached === null ? null : parseCachedAdPage(cached);
  recordReadCacheRequest({
    cache: CHANNEL_CONNECTION_ADS_CACHE_NAME,
    result: page === null ? 'miss' : 'hit',
  });
  return page;
}

/**
 * Caches a connection's ad page read from Meta (feat-instagram-collabs-and-media CC3).
 *
 * @remarks
 * - **Algorithm:** `SET … EX … NX` via the shared protocol, under the generation read before the
 *   Meta calls — a page computed before a bump is never read again.
 * - **Failure modes:** swallowed — the caller already has the page.
 * - **Side effects:** one short-lived Redis key.
 * - **Notes:** TTL is {@link CHANNEL_CONNECTION_ADS_CACHE_TTL_SECONDS} (≤ 60 s). Only a granted
 *   answer is cached: the `missing` page, `404 ad_account_not_found` and every `503` never reach
 *   here. The ad-account list (route 41) is not cached (C-D15).
 */
export async function setCachedChannelConnectionAdPage({
  key,
  page,
}: {
  key: ChannelConnectionAdsCacheKey;
  page: CachedChannelConnectionAdPage;
}): Promise<void> {
  const stored: StoredChannelConnectionAdPage = { items: page.items, next_cursor: page.nextCursor };
  await populateTombstonedCacheEntry({
    key: buildChannelConnectionAdsCacheKey(key),
    value: JSON.stringify(stored),
    ttlSeconds: CHANNEL_CONNECTION_ADS_CACHE_TTL_SECONDS,
    metricName: CHANNEL_CONNECTION_ADS_CACHE_NAME,
  });
}

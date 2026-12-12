import { runEnqueueAfterCommit } from '@/core/events/event-bus.js';
import { redisConnection } from '@/infrastructure/cache/redis.client.js';
import { CHANNEL_CONNECTION_LIST_CACHE_GENERATION_TTL_SECONDS } from '@/shared/constants/ttl.constants.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';

/** Logical key prefix. ioredis prepends the deployment prefix; never include it here. */
const LIST_CACHE_GENERATION_PREFIX = 'app:list_cache_generation';

/** Log-event namespace of the generation. */
const LIST_CACHE_GENERATION_NAME = 'app_list_cache_generation';

/**
 * The bump in one call: the next generation is the larger of the stored one plus one and the
 * caller's clock in milliseconds, written with the generation's TTL. Starting from the clock means a
 * generation that expired and is bumped again never repeats a value an older page was keyed with.
 */
const BUMP_GENERATION_LUA = `
local stored = tonumber(redis.call('GET', KEYS[1]) or '0') or 0
local bumped = math.max(stored + 1, tonumber(ARGV[1]))
redis.call('SET', KEYS[1], string.format('%d', bumped), 'EX', ARGV[2])
return bumped`;

/** The verified keys of one connection's generation. */
export interface ChannelConnectionListCacheGenerationKey {
  /** The verified scope's organization public id — never a request parameter. */
  organizationPublicId: string;
  /** `chc_…` — read from the connection row inside that scope, never from the path. */
  channelConnectionPublicId: string;
}

/**
 * `app:list_cache_generation:<organization public id>:<connection public id>` — keyed on the
 * organization first, then the connection, like the connection's usage cache.
 *
 * @remarks
 * `app.channel_connections` is FORCE RLS on the organization arm, so a connection is visible only
 * inside its organization; both segments come from verified data (the scope, and the row the caller
 * read in it), so a key can only name a connection that scope may see.
 */
function buildListCacheGenerationKey({
  organizationPublicId,
  channelConnectionPublicId,
}: ChannelConnectionListCacheGenerationKey): string {
  return `${LIST_CACHE_GENERATION_PREFIX}:${organizationPublicId}:${channelConnectionPublicId}`;
}

/**
 * Reads a connection's list-cache generation (feat-instagram-collabs-and-media CC4) — the version
 * every cached picker and ad page of the connection is keyed with.
 *
 * @remarks
 * - **Algorithm:** one `GET`; absent → `0` (no bump yet, or the generation expired — every page of
 *   an older generation has expired too).
 * - **Failure modes:** a Redis error, or a stored value that is not a whole number, answers `null`
 *   and is logged under `app_list_cache_generation.cache.get.failed`: the caller then neither reads
 *   nor writes its cache for that request (fail-open to Meta) — a page cached without knowing the
 *   generation could outlive a bump it never saw.
 * - **Side effects:** none beyond the read.
 * - **Notes:** read before the Meta call, so a slow reader writes its page under the generation it
 *   read — after a bump, that page is never read again (the read-through race CC4 closes).
 */
export async function readChannelConnectionListCacheGeneration(
  key: ChannelConnectionListCacheGenerationKey,
): Promise<number | null> {
  try {
    const stored = await redisConnection.get(buildListCacheGenerationKey(key));
    if (stored === null) return 0;
    const generation = Number(stored);
    return Number.isSafeInteger(generation) && generation >= 0 ? generation : null;
  } catch (error) {
    logger.warn(
      { error, channelConnectionPublicId: key.channelConnectionPublicId },
      `${LIST_CACHE_GENERATION_NAME}.cache.get.failed`,
    );
    return null;
  }
}

/**
 * Bumps a connection's list-cache generation after the caller's unit of work commits
 * (feat-instagram-collabs-and-media CC4): every cached picker page (§ 1 routes 1–3) and ad page
 * (route 4) of the connection is never read again and expires within its 60 s TTL.
 *
 * @remarks
 * - **Algorithm:** deferred with `runEnqueueAfterCommit` (immediately outside every unit), then one
 *   `EVAL` of {@link BUMP_GENERATION_LUA}: `max(stored + 1, now in ms)`, with
 *   `CHANNEL_CONNECTION_LIST_CACHE_GENERATION_TTL_SECONDS`. A rolled-back write bumps nothing.
 * - **Failure modes:** a Redis error is logged under `app_list_cache_generation.cache.bump.failed`
 *   and swallowed: the older pages then serve until their 60 s TTL ends — a stale list, not a
 *   security fault (the access check runs before every cache read), so no Sentry report.
 * - **Side effects:** one Redis key per connection.
 * - **Notes:** called at every change that alters a cached answer — a login or reconnect finishing
 *   (`finishLogin`, new scopes), accounts picked (`pickAccounts`), a break (`markConnectionBroken`)
 *   and a disconnect (`disconnectConnection`).
 */
export async function bumpChannelConnectionListCacheGenerationAfterCommit(
  key: ChannelConnectionListCacheGenerationKey,
): Promise<void> {
  await runEnqueueAfterCommit(async () => {
    try {
      await redisConnection.eval(
        BUMP_GENERATION_LUA,
        1,
        buildListCacheGenerationKey(key),
        String(Date.now()),
        String(CHANNEL_CONNECTION_LIST_CACHE_GENERATION_TTL_SECONDS),
      );
    } catch (error) {
      logger.warn(
        { error, channelConnectionPublicId: key.channelConnectionPublicId },
        `${LIST_CACHE_GENERATION_NAME}.cache.bump.failed`,
      );
    }
  });
}

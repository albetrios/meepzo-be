import { redisConnection } from '@/infrastructure/cache/redis.client.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';

/**
 * Value written by {@link invalidateTombstonedCacheEntry}. Read back as a MISS, and `NX`-blocks a
 * populate, so an in-flight read that computed its value BEFORE a write committed cannot install
 * that stale value afterwards.
 */
const CACHE_INVALIDATION_TOMBSTONE = '__invalidated__';

/**
 * Reads a cached entry, treating an invalidation tombstone as a miss.
 *
 * @remarks
 * - **Algorithm:** one `GET`. An empty string or the tombstone reads as `null` so the caller falls
 *   through to the source of truth.
 * - **Failure modes:** a Redis error is logged at `warn` under `<metricName>.cache.get.failed` and
 *   returns `null` — a cache outage degrades latency, never correctness. Postgres remains the
 *   source of truth on every miss.
 * - **Side effects:** none beyond the read.
 * - **Notes:** `key` is the LOGICAL key; ioredis prepends the configured key prefix itself, so
 *   callers must not include it.
 */
export async function readTombstonedCacheEntry({
  key,
  metricName,
}: {
  key: string;
  metricName: string;
}): Promise<string | null> {
  try {
    const cached = await redisConnection.get(key);
    if (cached === null || cached.length === 0) return null;
    if (cached === CACHE_INVALIDATION_TOMBSTONE) return null;
    return cached;
  } catch (error) {
    logger.warn({ error, key }, `${metricName}.cache.get.failed`);
    return null;
  }
}

/**
 * The versioned populate (fix-dm-engine-hardening K10): `SET … NX` that also stamps the sibling
 * `<key>:version`, so a later {@link writeThroughVersionedCacheEntry} of an older reading is
 * refused. Refuses when the value key exists (a value or a tombstone) or a newer version is
 * stored; an equal version may populate (the same reading).
 */
const VERSIONED_POPULATE_LUA = `
if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
local stored = redis.call('GET', KEYS[2])
if stored and tonumber(stored) > tonumber(ARGV[2]) then return 0 end
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[3])
redis.call('SET', KEYS[2], ARGV[2], 'EX', ARGV[3])
return 1`;

/**
 * Populates a cache entry, but never over an invalidation tombstone.
 *
 * @remarks
 * - **Algorithm:** `SET key value EX ttl NX`. The `NX` is the whole point: a read that missed,
 *   queried Postgres, and is only now writing its answer must lose to any invalidation that
 *   happened in between. Without it the classic read-through race reinstates a value the write
 *   already superseded, and it survives for the full TTL. With a `version` — a cache that is also
 *   written through by {@link writeThroughVersionedCacheEntry} (fix-dm-engine-hardening K10) —
 *   one `EVAL` does the same `NX` write and stamps the sibling `<key>:version` with the reading's
 *   version, refusing when a newer version is already stored; without the stamp, a later
 *   write-through of an OLDER reading would find no version and overwrite the newer value.
 * - **Failure modes:** Redis errors are logged and swallowed — the caller's request already has
 *   its answer and must not fail because the cache did.
 * - **Side effects:** one short-lived Redis key (and its `:version` sibling with a `version`), or
 *   none when the tombstone wins.
 * - **Notes:** `ttlSeconds <= 0` writes nothing, so callers capping a TTL against an expiry
 *   (`min(ttl, expiresAt - now)`) can pass the result through unguarded. `version` is on the
 *   write-through's scale (a number that only grows — a reading's time in milliseconds).
 */
export async function populateTombstonedCacheEntry(options: {
  key: string;
  value: string;
  ttlSeconds: number;
  metricName: string;
  /** The populated reading's version, for a cache that is also written through (K10). */
  version?: number | undefined;
}): Promise<void> {
  if (options.ttlSeconds <= 0) return;
  try {
    if (options.version === undefined) {
      await redisConnection.set(options.key, options.value, 'EX', options.ttlSeconds, 'NX');
      return;
    }
    await redisConnection.eval(
      VERSIONED_POPULATE_LUA,
      2,
      options.key,
      `${options.key}:version`,
      options.value,
      String(options.version),
      String(options.ttlSeconds),
    );
  } catch (error) {
    logger.warn({ error, key: options.key }, `${options.metricName}.cache.set.failed`);
  }
}

/**
 * Invalidates a cache entry by writing a short-lived tombstone — deliberately NOT a `DEL`.
 *
 * @remarks
 * - **Algorithm:** `SET key <tombstone> EX ttl`. A plain delete leaves a TOCTOU window: a read
 *   that fetched from Postgres just before the write committed can `SET` its now-stale answer
 *   AFTER the delete, and that value then serves for a full TTL. The tombstone reads as a miss
 *   ({@link readTombstonedCacheEntry}) and blocks the `NX` populate
 *   ({@link populateTombstonedCacheEntry}), so the next read goes to Postgres and sees the write.
 *   This is the protocol `auth-session/session-token-cache.service.ts` arrived at for revoked
 *   bearers, generalised.
 * - **Failure modes:** Redis errors are logged and swallowed; staleness stays bounded by the TTL.
 *   Callers for whom stale data is a security problem (not merely a wrong number) should also
 *   report the failure — see the permission cache's Sentry capture.
 * - **Side effects:** one short-lived Redis key.
 * - **Notes:** call AFTER the transaction commits, and size `ttlSeconds` to the race, not to the
 *   cache. Two different quantities get passed here and confusing them is the live hazard:
 *   - a **freshness** tombstone only has to outlive the in-flight read that is about to issue its
 *     `SET … NX` — `CACHE_INVALIDATION_TOMBSTONE_TTL_SECONDS` (15 s). Passing the cache's own TTL
 *     instead is safe but leaves the key cold after every write, penalising the users who are
 *     actually using the feature.
 *   - a **revocation** tombstone has to outlive the cached positive entry it overrides, or the
 *     revoked thing keeps working; that one is the full cache TTL (`session-token-cache.service`).
 *
 *   Invalidating before commit is what forces the first kind to be sized like the second: the
 *   tombstone would then also have to cover the remainder of the transaction. Defer instead
 *   (`runEnqueueAfterCommit`), which additionally means a rolled-back write invalidates nothing.
 */
export async function invalidateTombstonedCacheEntry(options: {
  key: string;
  ttlSeconds: number;
  metricName: string;
}): Promise<void> {
  try {
    await redisConnection.set(options.key, CACHE_INVALIDATION_TOMBSTONE, 'EX', options.ttlSeconds);
  } catch (error) {
    logger.warn({ error, key: options.key }, `${options.metricName}.cache.invalidate.failed`);
  }
}

/**
 * Writes `value` only when `version` is newer than the version already written (compare-and-set
 * in one Lua call) — the newest reading wins whatever order the writers land in. The value key is
 * left exactly as {@link readTombstonedCacheEntry} reads it; the version lives in a sibling key.
 */
const VERSIONED_WRITE_THROUGH_LUA = `
local stored = redis.call('GET', KEYS[2])
if stored and tonumber(stored) >= tonumber(ARGV[2]) then return 0 end
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[3])
redis.call('SET', KEYS[2], ARGV[2], 'EX', ARGV[3])
return 1`;

/**
 * Writes a cache value through after a commit, but only when it is newer than what is cached
 * (fix-dm-engine-hardening K10): a stale writer landing last can no longer overwrite a newer
 * value, and readers are never left cold by a tombstone after every write.
 *
 * @remarks
 * - **Algorithm:** one `EVAL`: compare `version` (a number that only grows — a reading's time in
 *   milliseconds, a row's update time) with the sibling `<key>:version`; write both with the TTL
 *   when newer. Answers whether it wrote.
 * - **Failure modes:** fail-open — a Redis error is logged and answers `false`; Postgres stays
 *   the truth.
 * - **Side effects:** the value key and its `:version` key.
 * - **Notes:** reads stay {@link readTombstonedCacheEntry}; a tombstone written later still wins
 *   until a newer version is written through. A cache written this way populates with its
 *   reading's `version` ({@link populateTombstonedCacheEntry}), so a populated value is versioned
 *   too.
 */
export async function writeThroughVersionedCacheEntry(options: {
  key: string;
  value: string;
  version: number;
  ttlSeconds: number;
  metricName: string;
}): Promise<boolean> {
  if (options.ttlSeconds <= 0) return false;
  try {
    const written = await redisConnection.eval(
      VERSIONED_WRITE_THROUGH_LUA,
      2,
      options.key,
      `${options.key}:version`,
      options.value,
      String(options.version),
      String(options.ttlSeconds),
    );
    return Number(written) === 1;
  } catch (error) {
    logger.warn({ error, key: options.key }, `${options.metricName}.cache.write_through.failed`);
    return false;
  }
}

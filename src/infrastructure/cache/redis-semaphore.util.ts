import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import { redisConnection } from '@/infrastructure/cache/redis.client.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';

/**
 * Claims one slot of a counting semaphore held as a sorted set (member = the holder's nonce, score =
 * when its claim lapses): drops the lapsed claims, refuses when `limit` are held, else adds ours.
 * KEYS[1] = the set; ARGV = now (ms), limit, lapses-at (ms), nonce, TTL (ms).
 */
const REDIS_SEMAPHORE_ACQUIRE_LUA = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1])
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[2]) then return 0 end
redis.call('ZADD', KEYS[1], ARGV[3], ARGV[4])
redis.call('PEXPIRE', KEYS[1], ARGV[5])
return 1`;

/**
 * Thrown by {@link withRedisSemaphore} when every slot is taken.
 *
 * @remarks
 * Callers turn it into their own answer (a 429 with `Retry-After` for an export, D-4). It signals
 * contention, never a Redis outage — a Redis error while claiming propagates unchanged.
 */
export class RedisSemaphoreFullError extends Error {
  constructor(public readonly semaphoreKey: string) {
    super(`redis semaphore full: ${semaphoreKey}`);
    this.name = 'RedisSemaphoreFullError';
  }
}

/** Options for {@link withRedisSemaphore}. */
export interface RedisSemaphoreOptions {
  /** Fully-qualified Redis key of the semaphore (caller owns the namespace). */
  key: string;
  /** How many holders may run at once. */
  limit: number;
  /** How long a claim lasts, in seconds — it lapses on its own if the holder dies. */
  ttlSeconds: number;
}

/** The Redis commands the semaphore steps use (the shared client by default; a caller may pass its own). */
export type RedisSemaphoreClient = Pick<Redis, 'eval' | 'zrem' | 'zcount'>;

/**
 * Claims one slot of the semaphore at `key` and keeps it until it lapses or is released — the
 * atomic step under {@link withRedisSemaphore}, for a holder whose claim outlives one call
 * (fix-dm-engine-hardening K9, SN7: sending's gate 1 holds a send's place for an hour unless it is
 * given back). Answers the claim's nonce, or `null` when every slot is held.
 *
 * @remarks
 * - **Algorithm:** one Lua call: drop the claims that lapsed by `now`, refuse at `limit`, else add
 *   this nonce scored with when it lapses (`now + ttlMilliseconds`) and keep the set that long.
 * - **Failure modes:** a Redis error propagates (the caller fails open or closed).
 * - **Side effects:** `EVAL` on Redis.
 */
export async function claimRedisSemaphoreSlot({
  key,
  limit,
  ttlMilliseconds,
  now = Date.now(),
  client = redisConnection,
}: {
  key: string;
  limit: number;
  ttlMilliseconds: number;
  now?: number;
  client?: RedisSemaphoreClient;
}): Promise<string | null> {
  const nonce = randomUUID();
  const claimed = await client.eval(
    REDIS_SEMAPHORE_ACQUIRE_LUA,
    1,
    key,
    String(now),
    String(limit),
    String(now + ttlMilliseconds),
    nonce,
    String(ttlMilliseconds),
  );
  return Number(claimed) === 1 ? nonce : null;
}

/**
 * Gives one claimed slot back (`ZREM` of its nonce) — the release under {@link withRedisSemaphore}.
 *
 * @remarks
 * Algorithm: one `ZREM`. Failure modes: a Redis error propagates (the claim lapses by itself).
 * Side effects: the set.
 */
export async function releaseRedisSemaphoreSlot({
  key,
  nonce,
  client = redisConnection,
}: {
  key: string;
  nonce: string;
  client?: RedisSemaphoreClient;
}): Promise<void> {
  await client.zrem(key, nonce);
}

/**
 * The semaphore's slots held at `now` — claims not yet lapsed (a read for a comparison, never a
 * decision: {@link claimRedisSemaphoreSlot} decides atomically).
 *
 * @remarks
 * Algorithm: `ZCOUNT key (now +inf`. Failure modes: a Redis error propagates. Side effects: none.
 */
export async function countRedisSemaphoreSlots({
  key,
  now = Date.now(),
  client = redisConnection,
}: {
  key: string;
  now?: number;
  client?: RedisSemaphoreClient;
}): Promise<number> {
  return client.zcount(key, `(${String(now)}`, '+inf');
}

/**
 * Runs `fn` while holding one of `limit` slots of a distributed counting semaphore.
 *
 * @remarks
 * - **Algorithm:** {@link claimRedisSemaphoreSlot} — one Lua call drops the claims past their TTL,
 *   refuses when `limit` remain and otherwise adds this holder's nonce (scored with when it lapses)
 *   — atomic, so two callers never take the last slot together. `fn` runs; the claim is removed in
 *   a `finally` ({@link releaseRedisSemaphoreSlot}).
 * - **Failure modes:** {@link RedisSemaphoreFullError} when every slot is held; a Redis error while
 *   claiming propagates (the caller fails closed); `fn`'s errors propagate after the release. A
 *   failed release only logs — the claim lapses with its TTL.
 * - **Side effects:** `EVAL` and `ZREM` on Redis; whatever `fn` does.
 */
export async function withRedisSemaphore<T>({
  options,
  fn,
}: {
  options: RedisSemaphoreOptions;
  fn: () => Promise<T>;
}): Promise<T> {
  const { key, limit, ttlSeconds } = options;
  const nonce = await claimRedisSemaphoreSlot({ key, limit, ttlMilliseconds: ttlSeconds * 1000 });
  if (nonce === null) throw new RedisSemaphoreFullError(key);
  try {
    return await fn();
  } finally {
    await releaseRedisSemaphoreSlot({ key, nonce }).catch((error: unknown) => {
      logger.warn({ error, key }, 'redis-semaphore.release.failed');
    });
  }
}

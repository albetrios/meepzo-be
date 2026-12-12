import { redisConnection } from '@/infrastructure/cache/redis.client.js';
import { MILLISECONDS_PER_MINUTE } from '@/shared/constants/ttl.constants.js';
import { rateLimitIpKey } from '@/shared/utils/http/rate-limit-ip-key.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  TRACKED_LINK_CLICK_RECORD_COUNTER_KEY_PREFIX,
  TRACKED_LINK_CLICK_RECORD_LIMIT_PER_MINUTE,
} from './tracked-link-click.constants.js';

/** Decides whether one more open from a client address may be stored this minute (TL7). */
export interface TrackedLinkClickRecordLimiter {
  /** `true` while the address is within {@link TRACKED_LINK_CLICK_RECORD_LIMIT_PER_MINUTE}. */
  mayRecord(ipAddress: string): Promise<boolean>;
}

/**
 * The Redis-backed {@link TrackedLinkClickRecordLimiter}: one counter per address (IPv6 masked to
 * its /64, as the route limits) and UTC minute.
 *
 * @remarks
 * - **Algorithm:** `INCR` the minute's key, give it a two-minute life on its first count, and allow
 *   while the count is at most the limit.
 * - **Failure modes:** fails open — a Redis error allows the record (K1: Redis only for limits that
 *   fail open), logged at warn.
 * - **Side effects:** one Redis key per address and minute.
 */
export function createRedisTrackedLinkClickRecordLimiter(): TrackedLinkClickRecordLimiter {
  return {
    async mayRecord(ipAddress) {
      const minute = Math.floor(Date.now() / MILLISECONDS_PER_MINUTE);
      const key = `${TRACKED_LINK_CLICK_RECORD_COUNTER_KEY_PREFIX}:${rateLimitIpKey(ipAddress)}:${minute}`;
      try {
        const count = await redisConnection.incr(key);
        if (count === 1) await redisConnection.pexpire(key, 2 * MILLISECONDS_PER_MINUTE);
        return count <= TRACKED_LINK_CLICK_RECORD_LIMIT_PER_MINUTE;
      } catch (error) {
        logger.warn({ err: error }, 'tracked_link.click_record_limit_unavailable');
        return true;
      }
    },
  };
}

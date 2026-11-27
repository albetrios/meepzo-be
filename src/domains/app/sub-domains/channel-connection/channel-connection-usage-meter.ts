import {
  META_USAGE_SLOW_PERCENT,
  META_USAGE_WAIT_PERCENT,
} from '@/shared/constants/instagram.constants.js';

/** At most this long between two flushes of one key's reading when no line is crossed. */
export const USAGE_METER_FLUSH_MILLISECONDS = 10_000;

/** The window the per-organization Meta call counts cover (the top-caller brake, CC6). */
export const USAGE_METER_CALL_WINDOW_MILLISECONDS = 5 * 60 * 1000;

/** The share of the app's recent Meta calls above which an organization is a top caller. */
export const USAGE_METER_TOP_CALLER_SHARE = 0.2;

/** Which side of the slow / wait lines a percent is on (0 below 80 %, 1 from 80 %, 2 from 95 %). */
function lineOf(percent: number): number {
  if (percent >= META_USAGE_WAIT_PERCENT) return 2;
  if (percent >= META_USAGE_SLOW_PERCENT) return 1;
  return 0;
}

/**
 * Meta's usage as one process sees it (fix-dm-engine-hardening R6, CC5, CC6): when a reading must be
 * written to Postgres and the shared cache, and each organization's share of the app's Meta calls.
 *
 * @remarks
 * - **Algorithm:** a reading is flushed at once when it crosses the 80 % or 95 % line (either way)
 *   since the last flush of its key, else at most every
 *   {@link USAGE_METER_FLUSH_MILLISECONDS} — so other processes learn of a throttle at once, and a
 *   quiet climb costs one write per 10 s instead of one per call. Call counts are per-minute
 *   buckets over the last {@link USAGE_METER_CALL_WINDOW_MILLISECONDS}.
 * - **Failure modes:** none — memory only; a restart starts empty (the next reading flushes).
 * - **Side effects:** its own maps.
 * - **Notes:** one instance per process, shared by the recorder and the readers.
 */
export class ChannelConnectionUsageMeter {
  private readonly lastFlush = new Map<string, { line: number; atMilliseconds: number }>();
  private readonly callBuckets = new Map<string, Map<number, number>>();
  private appUsagePercent: number | null = null;

  /** Whether `key`'s new highest percent must be written now, and records the flush when it must. */
  shouldFlush({
    key,
    highestPercent,
    nowMilliseconds,
  }: {
    key: string;
    highestPercent: number;
    nowMilliseconds: number;
  }): boolean {
    const line = lineOf(highestPercent);
    const last = this.lastFlush.get(key);
    const isDue =
      last === undefined ||
      last.line !== line ||
      nowMilliseconds - last.atMilliseconds >= USAGE_METER_FLUSH_MILLISECONDS;
    if (isDue) this.lastFlush.set(key, { line, atMilliseconds: nowMilliseconds });
    return isDue;
  }

  /** Remembers Meta's latest app-wide usage percent seen by this process. */
  recordAppUsage(percent: number): void {
    this.appUsagePercent = percent;
  }

  /** The latest app-wide usage percent this process saw, or `null`. */
  readAppUsage(): number | null {
    return this.appUsagePercent;
  }

  /** Counts one Meta call of the organization in the current minute's bucket. */
  recordCall({
    organizationPublicId,
    nowMilliseconds,
  }: {
    organizationPublicId: string;
    nowMilliseconds: number;
  }): void {
    const minute = Math.floor(nowMilliseconds / 60_000);
    const buckets = this.callBuckets.get(organizationPublicId) ?? new Map<number, number>();
    buckets.set(minute, (buckets.get(minute) ?? 0) + 1);
    this.callBuckets.set(organizationPublicId, buckets);
  }

  /** The organization's share (0–1) of every organization's Meta calls in the window. */
  readCallShare({
    organizationPublicId,
    nowMilliseconds,
  }: {
    organizationPublicId: string;
    nowMilliseconds: number;
  }): number {
    const oldestMinute = Math.floor(
      (nowMilliseconds - USAGE_METER_CALL_WINDOW_MILLISECONDS) / 60_000,
    );
    let total = 0;
    let own = 0;
    for (const [organization, buckets] of this.callBuckets) {
      let organizationTotal = 0;
      for (const [minute, count] of buckets) {
        if (minute < oldestMinute) buckets.delete(minute);
        else organizationTotal += count;
      }
      if (buckets.size === 0) this.callBuckets.delete(organization);
      total += organizationTotal;
      if (organization === organizationPublicId) own = organizationTotal;
    }
    return total === 0 ? 0 : own / total;
  }

  /**
   * Whether the top-caller brake slows this organization now (CC6): from 80 % app-wide usage the
   * top callers (at least {@link USAGE_METER_TOP_CALLER_SHARE} of the recent calls) slow; from 95 %
   * every organization slows.
   */
  isBraked({
    organizationPublicId,
    nowMilliseconds,
  }: {
    organizationPublicId: string;
    nowMilliseconds: number;
  }): boolean {
    const percent = this.appUsagePercent;
    if (percent === null) return false;
    if (percent >= META_USAGE_WAIT_PERCENT) return true;
    if (percent < META_USAGE_SLOW_PERCENT) return false;
    return (
      this.readCallShare({ organizationPublicId, nowMilliseconds }) >= USAGE_METER_TOP_CALLER_SHARE
    );
  }
}

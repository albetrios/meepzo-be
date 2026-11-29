import { MILLISECONDS_PER_MINUTE } from '@/shared/constants/ttl.constants.js';
import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { runEnqueueAfterCommit } from '@/core/events/event-bus.js';
import { limit } from '@/domains/billing/sub-domains/entitlement/entitlement-snapshot.util.js';
import type { EntitlementSnapshot } from '@/domains/billing/sub-domains/entitlement/entitlement.types.js';
import {
  type ChannelAccountEntitlementService,
  readEntitlementSnapshot,
} from '@/domains/app/sub-domains/channel-account/channel-account-entitlement.util.js';
import type {
  ChannelAccountPlanStopPort,
  ChannelAccountPortScope,
} from '@/domains/app/sub-domains/channel-account/channel-account.types.js';
import { env } from '@/shared/config/env.config.js';
import type { SubscriptionService } from '@/domains/billing/sub-domains/subscription/subscription.service.js';
import type {
  MessageMonthCountRead,
  MessageMonthCountRepository,
  MessageQuotaPeriodCarry,
  MessageQuotaPeriodKey,
} from './message-month-count.repository.js';
import {
  getCachedMessageMonthCount,
  settleCachedMessageMonthCountAfterWrite,
  setCachedMessageMonthCount,
} from './message-month-count.cache.js';

/**
 * Billing's quota-period read, the one the month count follows (fix-dm-engine-hardening BP1).
 *
 * @remarks
 * Notes: the subscription service in production (`AppContainerDependencies.quotaPeriodReader`);
 * absent, the month count stays on the calendar month.
 */
export type MessageQuotaPeriodReader = Pick<SubscriptionService, 'readQuotaPeriod'>;

/** How long one organization's current period is kept in process at most (it also ends at the period's end). */
const QUOTA_PERIOD_CACHE_MILLISECONDS = 5 * MILLISECONDS_PER_MINUTE;

/**
 * What a new quota period carries in once (fix-dm-engine-hardening BP3, D8, D68), from billing's
 * period read: a subscription period the previous period's count; the Free window of an
 * organization that never subscribed its pre-switch calendar month (the switch-on cutover); the
 * Free window an ended subscription falls back to nothing.
 */
function quotaPeriodCarry(
  read: Awaited<ReturnType<MessageQuotaPeriodReader['readQuotaPeriod']>>,
): MessageQuotaPeriodCarry {
  if (read.source === 'subscription') return 'previous_period';
  return read.hadSubscription ? 'none' : 'calendar_month';
}

/** `YYYY-MM-DD` of an instant in UTC — the month count's period key. */
function utcDate(instant: Date): string {
  return instant.toISOString().slice(0, 10);
}

/**
 * The organization's month count of messages sent into people's chats (feat-instagram-dm-sending
 * routes-final § 6 SN8, SN11, D34): the meter's read through its 10-second Redis copy, the add the
 * send's claim makes, and the `plan_limit` answer of the channel account's plan-stop port (CA9).
 *
 * @remarks
 * Algorithm:
 * - The month is the organization's (its time zone); `used` is the sum of its 16 slots.
 * - The meter (route 64) reads the copy first and falls through to Postgres on a miss or a Redis
 *   failure (fail open); the add tombstones the copy after its commit. The plan stop and the claim
 *   read Postgres, never the copy.
 *
 * Failure modes: none of its own; Redis failures are misses.
 *
 * Side effects: the add writes one slot row and, after commit, one Redis tombstone (none with BILLING_PERIOD_COUNTERS_ENABLED — the 10 s TTL, R6).
 *
 * Notes: implements {@link ChannelAccountPlanStopPort} for `plan_limit` (ROUTE row R18); `plan_ended`
 * is ROUTE row R24's. The 80 % / 100 % notices and the plan stop at the crossing are the claim's
 * (ROUTE row R42, WC-56).
 */
export class MessageMonthCountService implements ChannelAccountPlanStopPort {
  private readonly periodCache = new Map<
    string,
    { period: MessageQuotaPeriodKey; expiresAt: number }
  >();

  constructor(
    private readonly repository: MessageMonthCountRepository,
    private readonly entitlementService: ChannelAccountEntitlementService,
    private readonly quotaPeriodReader?: MessageQuotaPeriodReader | undefined,
  ) {}

  /**
   * The quota period the month count uses now (fix-dm-engine-hardening R4, D2): `undefined` in
   * calendar mode — `BILLING_PERIOD_COUNTERS_ENABLED` off, or no billing reader wired.
   *
   * @remarks
   * - **Algorithm:** billing's `readQuotaPeriod` in the caller's scope, kept per organization in
   *   process until the period's end or 5 minutes, whichever comes first, so the claim path reads
   *   it from memory.
   *   Callers read it **before** opening their own database unit: billing opens its own context,
   *   which must never nest inside a claim's transaction (the F3 pool lesson).
   * - **Failure modes:** a billing error propagates (the send's ticket goes back, nothing counted).
   * - **Side effects:** the in-process cache.
   * - **Notes:** a subscription change (a trial converting) is seen within 5 minutes; until then
   *   claims count in the old period, and the new period's first read or add carries the old one's
   *   count in once (BP3, `MessageMonthCountRepository.carryPreviousPeriodInto`) — the key's
   *   `carry`, from billing's `source` and `hadSubscription`: a subscription period takes the
   *   previous period, a never-subscribed organization's Free window its pre-switch calendar month
   *   (D8), and the Free window a cancelled subscription falls back to nothing (D68).
   *   A give-back uses the period its claim read (passed along by the send core, D42), never a new
   *   read.
   */
  async readMonthPeriod(
    scope: OrganizationPrincipalDatabaseScope,
  ): Promise<MessageQuotaPeriodKey | undefined> {
    if (!env.BILLING_PERIOD_COUNTERS_ENABLED || this.quotaPeriodReader === undefined) {
      return undefined;
    }
    const key = scope.organizationPublicId;
    const nowMilliseconds = Date.now();
    const cached = this.periodCache.get(key);
    if (cached !== undefined && cached.expiresAt > nowMilliseconds) return cached.period;
    const read = await this.quotaPeriodReader.readQuotaPeriod(scope);
    const period = {
      startDate: utcDate(read.start),
      endDate: utcDate(read.end),
      carry: quotaPeriodCarry(read),
    };
    this.periodCache.set(key, {
      period,
      expiresAt: Math.min(read.end.getTime(), nowMilliseconds + QUOTA_PERIOD_CACHE_MILLISECONDS),
    });
    return period;
  }

  /**
   * This month's count for the meter (route 64), through the Redis copy.
   *
   * @remarks
   * Algorithm: the copy; on a miss, one Postgres read in the scope, then the copy populated.
   * Failure modes: an organization the scope cannot see reads a zero month at the epoch's 1st — the
   * caller already checked it. Side effects: one Redis populate on a miss.
   */
  async readMonth({
    scope,
    organizationId,
  }: ChannelAccountPortScope): Promise<MessageMonthCountRead> {
    const cached = await getCachedMessageMonthCount(scope.organizationPublicId);
    if (cached !== null) return cached;
    const month = await this.readMonthFromDatabase({ scope, organizationId });
    await setCachedMessageMonthCount({ organizationPublicId: scope.organizationPublicId, month });
    return month;
  }

  /**
   * This month's count from Postgres (the plan stop, the claim's re-check), in the caller's unit.
   *
   * @remarks
   * Algorithm: one read. Failure modes: as {@link readMonth}. Side effects: none.
   */
  async readMonthFromDatabase({
    scope,
    organizationId,
  }: ChannelAccountPortScope): Promise<MessageMonthCountRead> {
    const period = await this.readMonthPeriod(scope);
    const month = await withAppDatabaseContext({
      scope,
      callback: () => this.repository.readMonth(organizationId, period),
    });
    return month ?? { monthStart: '1970-01-01', resetsOn: '1970-02-01', used: 0 };
  }

  /**
   * Adds messages to this month's slot of a channel account, in the caller's unit (the send's claim
   * commit, SN3, ROUTE row R42); the Redis copy is tombstoned after that commit.
   *
   * @remarks
   * Algorithm: one upsert; the tombstone through `runEnqueueAfterCommit` (immediately when no unit is
   * open). Failure modes: none of its own; a failed tombstone is logged and the copy ages out in
   * 10 s. Side effects: one slot row; one Redis key.
   */
  async addMessages({
    scope,
    organizationId,
    channelAccountId,
    count,
  }: ChannelAccountPortScope & { channelAccountId: number; count: number }): Promise<void> {
    const period = await this.readMonthPeriod(scope);
    await withAppDatabaseContext({
      scope,
      callback: async () => {
        await this.repository.addToMonth({ organizationId, channelAccountId, count, period });
        await runEnqueueAfterCommit(() =>
          settleCachedMessageMonthCountAfterWrite(scope.organizationPublicId),
        );
      },
    });
  }

  /**
   * The organization's plan stop from its month count (CA9's port, D34): `plan_limit` when this
   * month's count has reached the plan's `message_month_limit`, else `null`.
   *
   * @remarks
   * Algorithm: {@link readMonthLimitReached} over the caller's entitlement snapshot (else one
   * resolve). Failure modes: a plan read failure propagates. Side effects: none. Notes: an
   * organization with no plan in the catalog has no limit to reach.
   */
  async readOrganizationPlanStop(
    options: ChannelAccountPortScope & { entitlement?: EntitlementSnapshot | undefined },
  ): Promise<'plan_limit' | null> {
    return (await this.readMonthLimitReached(options)) === null ? null : 'plan_limit';
  }

  /**
   * This month's count when it has reached the plan's `message_month_limit` — the numbers the month
   * refusal carries (change-plan-gates AP4, P6) — else `null`.
   *
   * @remarks
   * Algorithm: the ceiling with `limit('message_month_limit')` from the caller's entitlement snapshot
   * (else one resolve, P24); then the month from Postgres in the caller's unit; reached when `used`
   * is at or over the ceiling. Failure modes: a plan read failure propagates. Side effects: none.
   * Notes: no plan in the catalog (`null`) has no limit to reach. The send claim's own month guard
   * (`InstagramSendGateService`) keeps its locks and only reads the ceiling (P8, K4).
   */
  async readMonthLimitReached({
    scope,
    organizationId,
    entitlement,
  }: ChannelAccountPortScope & { entitlement?: EntitlementSnapshot | undefined }): Promise<{
    limit: number;
    used: number;
    resetsOn: string;
  } | null> {
    const monthLimit = limit({
      snapshot: await readEntitlementSnapshot({
        entitlementService: this.entitlementService,
        scope,
        entitlement,
      }),
      key: 'message_month_limit',
    });
    if (monthLimit === null) return null;
    const month = await this.readMonthFromDatabase({ scope, organizationId });
    return month.used >= monthLimit
      ? { limit: monthLimit, used: month.used, resetsOn: month.resetsOn }
      : null;
  }

  /**
   * The plan's `message_month_limit` (P37), or `null` when the catalog has no plan.
   *
   * @remarks
   * Algorithm: one entitlement resolve, then `limit('message_month_limit')` (change-plan-gates AP1,
   * AP4) — once per send job, before the claim. Failure modes: propagates. Side effects: none.
   */
  async readMonthLimit(scope: OrganizationPrincipalDatabaseScope): Promise<number | null> {
    const entitlement = await readEntitlementSnapshot({
      entitlementService: this.entitlementService,
      scope,
    });
    return limit({ snapshot: entitlement, key: 'message_month_limit' });
  }
}

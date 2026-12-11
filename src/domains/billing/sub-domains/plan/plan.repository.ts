import { and, asc, eq, inArray, not } from 'drizzle-orm';
import { getRequestDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { plans } from '@/domains/billing/sub-domains/plan/plan.schema.js';
import {
  type PlanPriceRecord,
  plan_prices,
  planHasPaidPrice,
  planPriceAmountOrZero,
} from '@/domains/billing/sub-domains/plan/plan-price.schema.js';
import { DEFAULT_PLAN_PRICE_CURRENCY } from '@/domains/billing/sub-domains/plan/plan.constants.js';
import type { PlanFeatures } from '@/domains/billing/sub-domains/plan/plan.types.js';
import { parsePlanFeaturesWithDefaults } from '@/domains/billing/sub-domains/plan/plan-features.util.js';

/**
 * Parses a plan row's `features` with `planFeaturesSchema` (routes-final BL12, P83): a row with an
 * unknown or wrongly typed key throws a `ZodError` — a loud error.
 *
 * @remarks
 * Every `billing.plans` read in the repository passes through it, so no caller ever meets an untyped
 * feature map. The database's `chk_plans_features` refuses a bad row first; this is the read half.
 * A switch the row lacks — a channel switch or the core `audit_log` — reads the plan's switch
 * default, off (`parsePlanFeaturesWithDefaults`, change-plan-gates P19) — the one default; nothing
 * else is filled. The two old limit keys are accepted but no longer required (change-flowdm-no-limits
 * PL3), so a row release 2 strips still reads; both are dropped from the parsed features.
 */
export function parsePlanRow<Row extends { features: unknown }>(
  row: Row,
): Omit<Row, 'features'> & { features: PlanFeatures } {
  return { ...row, features: parsePlanFeaturesWithDefaults(row.features).features };
}

/**
 * Hard cap on the number of active plan rows returned by `findAllActive`.
 *
 * sec-r4-D3: the catalog is intentionally small (a few tiers in production),
 * but an operator with INSERT on `billing.plans` could otherwise grow it
 * without bound and a single \\/api/v1/plans\\ request would page the entire
 * table into the API process. 100 is well clear of any realistic plan catalog
 * and bounds the memory cost of the public list endpoint.
 */
const PLAN_FIND_ALL_ACTIVE_LIMIT = 100;

/**
 * Drizzle access to the `billing.plans` catalog table and its prices (`billing.plan_prices`). Plans
 * are a global system table (no organization scope), so reads do not depend on RLS context.
 *
 * @remarks
 * Every plan read answers the plan with its `prices` — every price row of the plan, in every
 * currency, interval and active state, ordered by currency then interval — read in one more query
 * ({@link PlanRepository.findPricesByPlanIds}). A plan's amounts and provider prices come only from
 * there (change-billing-and-team D1): the plan's old price columns are no longer read.
 */
export class PlanRepository {
  /**
   * The active plans, cheapest first (route 100) — by the default currency's active monthly amount,
   * Free (no price) first — each row's features parsed ({@link parsePlanRow}), with its prices.
   */
  async findAllActive() {
    const rows = await getRequestDatabase()
      .select()
      .from(plans)
      .where(eq(plans.is_active, true))
      .orderBy(
        asc(
          planPriceAmountOrZero({
            planId: plans.id,
            currency: DEFAULT_PLAN_PRICE_CURRENCY,
            billingCycle: 'MONTHLY',
          }),
        ),
        asc(plans.id),
      )
      .limit(PLAN_FIND_ALL_ACTIVE_LIMIT);
    return this.withPrices(rows.map(parsePlanRow));
  }

  /** One plan by its public id, active or not, with its prices; `null` when there is none. */
  async findByPublicId(public_id: string) {
    const rows = await getRequestDatabase()
      .select()
      .from(plans)
      .where(eq(plans.public_id, public_id))
      .limit(1);
    return this.firstWithPrices(rows);
  }

  /** One plan by its internal id, active or not, with its prices; `null` when there is none. */
  async findById(id: number) {
    const rows = await getRequestDatabase().select().from(plans).where(eq(plans.id, id)).limit(1);
    return this.firstWithPrices(rows);
  }

  /**
   * The catalog's Free plan — the active plan with no price above zero ({@link planHasPaidPrice}),
   * lowest id first: the same rule the entitlement read uses for "Free"
   * (`SubscriptionRepository.findPlanAccessSubject`). `null` when the catalog has none. Read by the
   * Stripe webhook's unpaid trial end (routes-final § 8.D BL22).
   */
  async findFreePlan() {
    const rows = await getRequestDatabase()
      .select()
      .from(plans)
      .where(and(eq(plans.is_active, true), not(planHasPaidPrice(plans.id))))
      .orderBy(asc(plans.id))
      .limit(1);
    return this.firstWithPrices(rows);
  }

  /**
   * Resolves a Stripe price id to the owning local plan and the price it names — in any currency
   * and either interval (change-billing-and-team routes-final § 1.10). Returns null when no price
   * row of an active plan references the given price id — used by the Stripe webhook handler to map
   * an externally-mutated subscription back to the local plan id and its billing cycle.
   *
   * @remarks
   * sec-B7: `customer.subscription.updated` events used to skip the price → plan
   * mapping, so a plan change initiated directly in the Stripe Dashboard left
   * the local `subscriptions.plan_id` pinned to the previous plan. Every
   * entitlement check against `plan.features` continued serving the OLD
   * feature set until something other than a webhook (e.g. a fresh checkout)
   * rebuilt the row. This finder is the lookup half of the fix; the webhook
   * handler now passes the resolved id into `syncFromStripeProviderSubscription`.
   * The matched price (`matchedPrice`) carries the interval and currency the provider bills; it
   * matches whether or not the price is still offered (`is_active`), so a subscription on a retired
   * price still maps back.
   */
  async findByStripePriceId(stripe_price_id: string) {
    const rows = await getRequestDatabase()
      .select({ plan: plans, price: plan_prices })
      .from(plan_prices)
      .innerJoin(plans, eq(plans.id, plan_prices.plan_id))
      .where(and(eq(plan_prices.stripe_price_id, stripe_price_id), eq(plans.is_active, true)))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    const plan = await this.firstWithPrices([row.plan]);
    return plan ? { ...plan, matchedPrice: row.price } : null;
  }

  /**
   * Every price row of the given plans — every currency, interval and active state — ordered by
   * plan, currency (INR before USD), then interval (monthly before yearly). Empty for no plans.
   */
  async findPricesByPlanIds(planIds: readonly number[]): Promise<PlanPriceRecord[]> {
    if (planIds.length === 0) return [];
    return getRequestDatabase()
      .select()
      .from(plan_prices)
      .where(inArray(plan_prices.plan_id, [...planIds]))
      .orderBy(asc(plan_prices.plan_id), asc(plan_prices.currency), asc(plan_prices.billing_cycle));
  }

  /** The first row parsed and given its prices, or `null` for no rows. */
  private async firstWithPrices<Row extends typeof plans.$inferSelect>(rows: Row[]) {
    const [first] = await this.withPrices(rows.slice(0, 1).map(parsePlanRow));
    return first ?? null;
  }

  /** Each plan with its price rows, read in one query. */
  private async withPrices<Row extends { id: number }>(
    rows: Row[],
  ): Promise<(Row & { prices: PlanPriceRecord[] })[]> {
    const prices = await this.findPricesByPlanIds(rows.map((row) => row.id));
    return rows.map((row) => ({
      ...row,
      prices: prices.filter((price) => price.plan_id === row.id),
    }));
  }
}

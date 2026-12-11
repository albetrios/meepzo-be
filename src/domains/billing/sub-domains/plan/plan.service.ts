import { memoizePlanCatalog } from './plan-catalog-memo.js';
import { NotFoundError } from '@/shared/errors/index.js';
import type { PlanRepository } from './plan.repository.js';
import type { PlanFeatures, PlanOutput, PlanPriceOutput } from './plan.types.js';
import type { plans } from './plan.schema.js';
import type { PlanPriceRecord } from './plan-price.schema.js';
import {
  DEFAULT_PLAN_PRICE_CURRENCY,
  PLAN_PRICE_BILLING_CYCLES,
  PLAN_PRICE_CURRENCIES,
  type PlanPriceBillingCycle,
  type PlanPriceCurrency,
} from './plan.constants.js';

/**
 * Internal plan record: the `billing.plans` row with every one of its `billing.plan_prices` rows.
 * Used inside services and the payment provider where numeric IDs and Stripe price IDs are needed.
 *
 * @remarks
 * - **Algorithm:** {@link plans} `$inferSelect` plus `prices` (every currency, interval and active
 *   state), as every `PlanRepository` plan read answers it.
 * - **Failure modes:** None — type alias only.
 * - **Side effects:** None.
 * - **Notes:** Distinct from {@link PlanOutput}, which is the public API shape
 *   that omits internal IDs and Stripe identifiers. Amounts and provider prices are read from
 *   `prices` only (change-billing-and-team D1); the row's old price columns are not read.
 */
export type PlanRecord = typeof plans.$inferSelect & { prices: PlanPriceRecord[] };

/**
 * The price fields the plan helpers below read — a {@link PlanPriceRecord} or a test's subset.
 *
 * @remarks
 * - **Algorithm:** None — a type-only projection of `billing.plan_prices`.
 * - **Failure modes:** None.
 * - **Side effects:** None.
 * - **Notes:** Lets {@link isPaidPlan}, {@link findActivePlanPrice} and the change-plan direction
 *   take a plan's `prices` without the row's ids and timestamps (change-billing-and-team D1).
 */
export type PlanPriceFields = Pick<
  PlanPriceRecord,
  'currency' | 'billing_cycle' | 'amount' | 'is_active' | 'stripe_price_id'
>;

/**
 * Read-only access to the global plan catalog.
 *
 * @remarks
 * - **Algorithm:** Thin wrapper around {@link PlanRepository} that maps rows to
 *   {@link PlanOutput} for the public API and exposes `requirePlan*` helpers
 *   for other services that need the raw {@link PlanRecord} (e.g. subscription
 *   creation and Stripe price lookup).
 * - **Failure modes:** Throws {@link NotFoundError} when a requested plan does
 *   not exist; never mutates data (catalog is managed offline).
 * - **Side effects:** None — pure reads.
 * - **Notes:** Plans are a system-wide table, so no organization context is
 *   required and results are safe to cache via the catalog cache headers
 *   applied by the controller.
 */
export class PlanService {
  constructor(private readonly repository: PlanRepository) {}

  async requireActivePlanByPublicId(public_id: string): Promise<PlanRecord> {
    const row = await this.repository.findByPublicId(public_id);
    if (!row?.is_active) throw new NotFoundError('Plan');
    return row;
  }

  async requirePlanRecordByPublicId(public_id: string): Promise<PlanRecord> {
    const row = await this.repository.findByPublicId(public_id);
    if (!row) throw new NotFoundError('Plan');
    return row;
  }

  async requirePlanRecordByInternalId(identifier: number): Promise<PlanRecord> {
    const row = await this.repository.findById(identifier);
    if (!row) throw new NotFoundError('Plan');
    return row;
  }

  /**
   * The public catalog read — the active plans, cheapest first (route 100) — served from a one-minute in-process memo.
   *
   * @remarks
   * - **Algorithm:** {@link memoizePlanCatalog} answers from memory, or runs the query once and
   *   memoizes the serialized output; concurrent misses share one query.
   * - **Failure modes:** a query failure propagates and is not memoized.
   * - **Side effects:** module-level memo state.
   * - **Notes:** only this method is memoized. Every plan read that makes a DECISION — subscription
   *   create and change-plan (`requireActivePlanByPublicId`), the Stripe price lookup — goes through a different
   *   repository method and still reads Postgres. That separation is structural, not a
   *   convention: those methods return the record, this one returns the public output shape.
   */
  async list(): Promise<PlanOutput[]> {
    return memoizePlanCatalog(async () => {
      const rows = await this.repository.findAllActive();
      return rows.map(toOutput);
    });
  }

  async getByPublicId(public_id: string): Promise<PlanOutput> {
    const row = await this.repository.findByPublicId(public_id);
    // route-#7: this backs the PUBLIC GET /billing/plans/:plan_id. An inactive (retired/draft) plan is
    // not part of the public catalog — the list endpoint hides it, so the detail endpoint must 404
    // it too rather than leaking its name + monthly/yearly pricing to anonymous callers.
    if (!row?.is_active) throw new NotFoundError('Plan');
    return toOutput(row);
  }
}

/**
 * Whether `plan` costs money — a price above zero in any currency and interval. A plan with none
 * (Free has no price rows) is the Free plan.
 *
 * @remarks
 * The one definition of "paid plan": annual billing ({@link supportsPlanBillingCycle}) and an organization's
 * plan entitlement (`resolvePlanAccess` in the subscription sub-domain) both read it; its SQL form is
 * `planHasPaidPrice` (the Free plan reads). Every price row counts, offered or not: retiring a price
 * does not make its plan free. Prices are never negative (`chk_plan_prices_amount`).
 */
export function isPaidPlan(input: {
  plan: { prices: readonly Pick<PlanPriceFields, 'amount'>[] };
}): boolean {
  return input.plan.prices.some((price) => Number(price.amount) > 0);
}

/**
 * Free plans renew monthly; paid plans may be purchased monthly or annually.
 * Missing provider configuration is separate from product cycle availability.
 *
 * @remarks
 * Monthly billing is available for every plan. Annual billing is unavailable only
 * when the plan has no price above zero ({@link isPaidPlan}), so Free has no annual zero-price offer.
 * This pure policy is shared by catalog serialization and subscription validation;
 * it does not inspect provider price mappings or perform any external mutation.
 */
export function supportsPlanBillingCycle(input: {
  plan: { prices: readonly Pick<PlanPriceFields, 'amount'>[] };
  billingCycle: 'monthly' | 'yearly';
}): boolean {
  return input.billingCycle === 'monthly' || isPaidPlan({ plan: input.plan });
}

/**
 * The plan's offered price in `currency` for `billingCycle` — the active `billing.plan_prices` row
 * for that currency and interval — or `null` when it has none.
 *
 * @remarks
 * The one price pick: the provider price a subscribe or change-plan charges (`getProviderPriceId`),
 * the amounts route 103 compares (`decideChangePlanDirection`) and the plan read's single USD fields
 * all come from it. At most one row matches (`idx_plan_prices_plan_currency_billing_cycle`).
 */
export function findActivePlanPrice<Price extends PlanPriceFields>({
  plan,
  currency,
  billingCycle,
}: {
  plan: { prices: readonly Price[] };
  currency: PlanPriceCurrency;
  billingCycle: 'monthly' | 'yearly';
}): Price | null {
  const storedCycle = billingCycle.toUpperCase() as PlanPriceBillingCycle;
  return (
    plan.prices.find(
      (price) =>
        price.is_active && price.currency === currency && price.billing_cycle === storedCycle,
    ) ?? null
  );
}

/**
 * The yearly price shown per month (routes-final BL13): a yearly amount ÷ 12, two decimals — the
 * plan read's `price_yearly_per_month` and each yearly price's `amount_per_month`.
 *
 * @remarks
 * Computed in the minor unit (cents, paise) so a placeholder like $276 reads `23.00`, never a float
 * artefact; ₹23,988 reads `1999.00`.
 */
export function yearlyPricePerMonth({ priceYearly }: { priceYearly: string }): string {
  const yearlyCents = Math.round(Number(priceYearly) * 100);
  return (Math.round(yearlyCents / 12) / 100).toFixed(2);
}

/**
 * The plan's active prices on the wire (routes-final § 1.6): INR before USD, monthly before yearly,
 * the interval lower-case, the yearly amount also per month.
 */
function toPriceOutputs(prices: readonly PlanPriceFields[]): PlanPriceOutput[] {
  return prices
    .filter((price) => price.is_active)
    .sort(
      (left, right) =>
        PLAN_PRICE_CURRENCIES.indexOf(left.currency) -
          PLAN_PRICE_CURRENCIES.indexOf(right.currency) ||
        PLAN_PRICE_BILLING_CYCLES.indexOf(left.billing_cycle) -
          PLAN_PRICE_BILLING_CYCLES.indexOf(right.billing_cycle),
    )
    .map((price) => ({
      currency: price.currency,
      billing_cycle: price.billing_cycle === 'YEARLY' ? 'yearly' : 'monthly',
      amount: String(price.amount),
      amount_per_month:
        price.billing_cycle === 'YEARLY'
          ? yearlyPricePerMonth({ priceYearly: String(price.amount) })
          : String(price.amount),
    }));
}

function toOutput(row: {
  public_id: string;
  name: string;
  description: string | null;
  is_active: boolean;
  // BL12 (P83): the typed features, parsed by the repository on every read.
  features: PlanFeatures;
  prices: readonly PlanPriceFields[];
  created_at: Date;
  updated_at: Date;
}): PlanOutput {
  const offersYearly = supportsPlanBillingCycle({ plan: row, billingCycle: 'yearly' });
  // D6: the single price fields stay in the default currency (USD), from its active prices.
  const priceMonthly =
    findActivePlanPrice({
      plan: row,
      currency: DEFAULT_PLAN_PRICE_CURRENCY,
      billingCycle: 'monthly',
    })?.amount ?? '0.00';
  const priceYearly =
    findActivePlanPrice({
      plan: row,
      currency: DEFAULT_PLAN_PRICE_CURRENCY,
      billingCycle: 'yearly',
    })?.amount ?? '0.00';
  return {
    id: row.public_id,
    name: row.name,
    description: row.description,
    price_monthly: String(priceMonthly),
    price_yearly: offersYearly ? String(priceYearly) : null,
    price_yearly_per_month: offersYearly
      ? yearlyPricePerMonth({ priceYearly: String(priceYearly) })
      : null,
    billing_cycles: offersYearly ? ['monthly', 'yearly'] : ['monthly'],
    currency: DEFAULT_PLAN_PRICE_CURRENCY,
    prices: toPriceOutputs(row.prices),
    is_active: row.is_active,
    features: row.features,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

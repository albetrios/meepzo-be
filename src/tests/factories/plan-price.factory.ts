import type { PlanPriceRecord } from '@/domains/billing/sub-domains/plan/plan-price.schema.js';
import type {
  PlanPriceBillingCycle,
  PlanPriceCurrency,
} from '@/domains/billing/sub-domains/plan/plan.constants.js';
import { publicIdPlaceholderFor } from '@/shared/utils/identity/public-id.util.js';

/** A plan's monthly and yearly price in one currency, with the provider prices for them. */
export interface TestPlanPriceOptions {
  /** The currency (default USD). */
  currency?: PlanPriceCurrency;
  /** The monthly amount; no monthly row when it is zero or absent. */
  priceMonthly?: string;
  /** The yearly amount (the whole year); no yearly row when it is zero or absent. */
  priceYearly?: string;
  /** The Stripe price of the monthly row (none by default). */
  stripePriceMonthlyId?: string | null;
  /** The Stripe price of the yearly row (none by default). */
  stripePriceYearlyId?: string | null;
  /** The plan the rows belong to (default 0 — a unit fixture's plan). */
  planId?: number;
}

/**
 * The `billing.plan_prices` rows of a plan priced `priceMonthly` / `priceYearly` in one currency —
 * one row per interval whose amount is above zero, as the prices migration copies a plan's prices
 * (change-billing-and-team D1). Pure: for a unit test's plan fixture, and the rows
 * `createTestPlan` inserts.
 */
export function buildTestPlanPrices(options: TestPlanPriceOptions = {}): PlanPriceRecord[] {
  const currency = options.currency ?? 'USD';
  const createdAt = new Date('2026-01-01T00:00:00.000Z');
  const intervals: {
    billingCycle: PlanPriceBillingCycle;
    amount: string | undefined;
    stripePriceId: string | null | undefined;
  }[] = [
    {
      billingCycle: 'MONTHLY',
      amount: options.priceMonthly,
      stripePriceId: options.stripePriceMonthlyId,
    },
    {
      billingCycle: 'YEARLY',
      amount: options.priceYearly,
      stripePriceId: options.stripePriceYearlyId,
    },
  ];
  return intervals
    .filter((interval) => Number(interval.amount ?? 0) > 0)
    .map((interval) => ({
      id: 0,
      public_id: publicIdPlaceholderFor('planPrice'),
      plan_id: options.planId ?? 0,
      currency,
      billing_cycle: interval.billingCycle,
      amount: String(interval.amount),
      stripe_price_id: interval.stripePriceId ?? null,
      is_active: true,
      created_at: createdAt,
      updated_at: createdAt,
    }));
}

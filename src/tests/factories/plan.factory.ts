import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { plans } from '@/domains/billing/sub-domains/plan/plan.schema.js';
import { plan_prices } from '@/domains/billing/sub-domains/plan/plan-price.schema.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { FREE_PLAN_FEATURES } from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';
import type { PlanFeatures } from '@/domains/billing/sub-domains/plan/plan.types.js';
import {
  buildTestPlanPrices,
  type TestPlanPriceOptions,
} from '@/tests/factories/plan-price.factory.js';

export interface CreatePlanOptions {
  name?: string;
  /** The USD monthly price (default `9.99`); `'0.00'` with a zero yearly price makes a Free plan. */
  priceMonthly?: string;
  /** The USD yearly price — the whole year (default `99.99`). */
  priceYearly?: string;
  /**
   * The typed plan features (BL12, P83); Free's by default. A test may pass the read shape without
   * the two limit keys: the factory fills them with Free's numbers, because `chk_plans_features`
   * still requires them until release 2 (change-flowdm-no-limits PL3).
   */
  features?: PlanFeatures;
  /** Whether the plan is offered (default true). */
  isActive?: boolean;
  /** The Stripe price of the USD monthly price — what a webhook resolves back to this plan (none by default). */
  stripePriceMonthlyId?: string;
  /** The Stripe price of the USD yearly price (none by default). */
  stripePriceYearlyId?: string;
  /** More prices in other currencies (e.g. INR), each as {@link buildTestPlanPrices} takes them. */
  otherCurrencyPrices?: Omit<TestPlanPriceOptions, 'planId'>[];
}

/**
 * Create a test plan in the database with its prices (`billing.plan_prices`): a USD row per interval
 * priced above zero — as the prices migration copies a plan (change-billing-and-team D1) — plus any
 * {@link CreatePlanOptions.otherCurrencyPrices}. The plan's old price columns get the same USD
 * amounts (still NOT NULL; nothing reads them).
 */
export async function createTestPlan(options: CreatePlanOptions = {}) {
  const publicId = generatePublicId('plan');
  const priceMonthly = options.priceMonthly ?? '9.99';
  const priceYearly = options.priceYearly ?? '99.99';

  const [plan] = await getOperatorDatabase()
    .insert(plans)
    .values({
      public_id: publicId,
      name: options.name ?? `Test Plan ${publicId}`,
      price_monthly: priceMonthly,
      price_yearly: priceYearly,
      currency: 'USD',
      features: {
        message_month_limit: FREE_PLAN_FEATURES.message_month_limit,
        channel_accounts_max: FREE_PLAN_FEATURES.channel_accounts_max,
        ...(options.features ?? FREE_PLAN_FEATURES),
      },
      is_active: options.isActive ?? true,
    })
    .returning();

  const prices = [
    { priceMonthly, priceYearly, ...pickStripePrices(options) },
    ...(options.otherCurrencyPrices ?? []),
  ].flatMap((priceOptions) => buildTestPlanPrices({ ...priceOptions, planId: plan!.id }));
  if (prices.length > 0) {
    await getOperatorDatabase()
      .insert(plan_prices)
      .values(
        prices.map(({ id: _id, created_at: _created, updated_at: _updated, ...price }) => ({
          ...price,
          public_id: generatePublicId('planPrice'),
        })),
      );
  }

  return plan!;
}

/** The USD Stripe prices the options name, left out when absent. */
function pickStripePrices(options: CreatePlanOptions): TestPlanPriceOptions {
  return {
    stripePriceMonthlyId: options.stripePriceMonthlyId ?? null,
    stripePriceYearlyId: options.stripePriceYearlyId ?? null,
  };
}

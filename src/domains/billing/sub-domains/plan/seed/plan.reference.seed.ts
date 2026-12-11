/**
 * Billing plan seed — the Flowdm product catalog (Free, Creator, Studio; Starter, Growth and Pro off)
 * and its prices per currency and interval. Domain-owned; used by scripts/seed orchestration.
 */
import { eq } from 'drizzle-orm';
import { getRequestDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { plans } from '@/domains/billing/sub-domains/plan/plan.schema.js';
import { plan_prices } from '@/domains/billing/sub-domains/plan/plan-price.schema.js';
import {
  DEFAULT_PLAN_PRICE_CURRENCY,
  PLAN_FEATURE_KEYS,
  PRO_PLAN_FEATURE_KEYS,
  type PlanPriceBillingCycle,
  type PlanPriceCurrency,
} from '@/domains/billing/sub-domains/plan/plan.constants.js';
import {
  type PlanFeaturesWrite,
  planFeaturesWriteSchema,
} from '@/domains/billing/sub-domains/plan/plan.types.js';

const PRO_KEYS: ReadonlySet<string> = new Set(PRO_PLAN_FEATURE_KEYS);

function featureSwitches({ isProOn }: { isProOn: boolean }): PlanFeaturesWrite['feature_switches'] {
  return Object.fromEntries(
    PLAN_FEATURE_KEYS.map((key) => [key, isProOn || !PRO_KEYS.has(key)]),
  ) as PlanFeaturesWrite['feature_switches'];
}

/**
 * Free's features (routes-final BL12, P83): no priority support, every switch on except the three
 * Creator-only ones (`email_ask`, `phone_ask`, `reply_like_person`). The switched-off rows carry them
 * too (P80, P27). The two stored limit keys are a release-1 stored-data guard, not a product limit:
 * they are still written because `chk_plans_features` requires them until release 2, and no plan read
 * uses them (change-flowdm-no-limits PL3).
 *
 * @remarks
 * `broadcasts` and `segments` are on since iteration change-plan-gates (P13, migration
 * `20261126150200_billing_free_plan_segments_broadcasts.sql`); `multiple_public_reply_lines`,
 * `message_versions`, `past_comments` and `extra_delay` since change-flowdm-no-limits (PL1, migration
 * `20261208175602_billing_free_plan_reply_lines_versions_comments_delay.sql`). Each migration writes
 * the same values into the stored Free, Starter, Growth and Pro rows, so a fresh database (this seed)
 * and an existing one (the migrations) hold the same catalog — `plan-catalog-migration.unit.test.ts`
 * pins the two together. `audit_log` is not written: it reads its default, off (PL4).
 */
export const FREE_PLAN_FEATURES: PlanFeaturesWrite = Object.freeze({
  message_month_limit: 1000,
  channel_accounts_max: 1,
  has_priority_support: false,
  feature_switches: {
    ...featureSwitches({ isProOn: false }),
    multiple_public_reply_lines: true,
    message_versions: true,
    broadcasts: true,
    segments: true,
    past_comments: true,
    extra_delay: true,
  },
});

/**
 * Creator's features: every switch on (BL12). The two stored limit keys are the release-1
 * stored-data guard {@link FREE_PLAN_FEATURES} describes, not a product limit (PL3).
 */
export const CREATOR_PLAN_FEATURES: PlanFeaturesWrite = Object.freeze({
  message_month_limit: 10000,
  channel_accounts_max: 3,
  has_priority_support: false,
  feature_switches: featureSwitches({ isProOn: true }),
});

/**
 * Studio's features: priority support, every switch on (BL12). The two stored limit keys are the
 * release-1 stored-data guard {@link FREE_PLAN_FEATURES} describes, not a product limit (PL3).
 */
export const STUDIO_PLAN_FEATURES: PlanFeaturesWrite = Object.freeze({
  message_month_limit: 50000,
  channel_accounts_max: 10,
  has_priority_support: true,
  feature_switches: featureSwitches({ isProOn: true }),
});

/** One seeded plan price: a currency, an interval and the whole interval's amount. */
export interface SeedPlanPrice {
  currency: PlanPriceCurrency;
  billing_cycle: PlanPriceBillingCycle;
  amount: string;
}

/** A plan's monthly and yearly price in one currency, as two {@link SeedPlanPrice} rows. */
function monthlyAndYearly({
  currency,
  monthly,
  yearly,
}: {
  currency: PlanPriceCurrency;
  monthly: string;
  yearly: string;
}): SeedPlanPrice[] {
  return [
    { currency, billing_cycle: 'MONTHLY', amount: monthly },
    { currency, billing_cycle: 'YEARLY', amount: yearly },
  ];
}

/** One plan of the reference catalog: its name, features, state and prices. */
export interface SeedPlan {
  name: string;
  is_active?: boolean;
  features: PlanFeaturesWrite;
  /** Every price of the plan (`billing.plan_prices`); Free has none. */
  prices: SeedPlanPrice[];
}

/**
 * The product plan catalog `pnpm db:seed` installs — the same rows as migration
 * `20261124060244_billing_flowdm_plans.sql` (routes-final BLC6) as amended by
 * `20261126150200_billing_free_plan_segments_broadcasts.sql` (Free's `broadcasts` and `segments` on,
 * change-plan-gates P13) and `20261208175602_billing_free_plan_reply_lines_versions_comments_delay.sql`
 * (four more Free switches on, change-flowdm-no-limits PL1): Free, Creator and Studio active
 * (Creator and Studio at placeholder prices, P37), Starter, Growth and Pro off with Free's features
 * (P80, billing rows are never deleted). Members are unlimited on every plan: the seed writes no
 * `included_seats` (PL5).
 *
 * @remarks
 * Prices are the rows of `20261209111158_billing_plan_prices.sql` (change-billing-and-team D1, D2):
 * every plan's USD prices, plus INR for Creator (₹2,499 a month, ₹23,988 a year) and Studio
 * (₹6,799 a month, ₹64,788 a year) — AMBER until the owner confirms. `plan-catalog-migration.unit.test.ts`
 * pins the two together.
 */
export const DEFAULT_PLANS: SeedPlan[] = [
  { name: 'Free', features: FREE_PLAN_FEATURES, prices: [] },
  {
    name: 'Creator',
    features: CREATOR_PLAN_FEATURES,
    prices: [
      ...monthlyAndYearly({ currency: 'INR', monthly: '2499.00', yearly: '23988.00' }),
      ...monthlyAndYearly({ currency: 'USD', monthly: '29.00', yearly: '276.00' }),
    ],
  },
  {
    name: 'Studio',
    features: STUDIO_PLAN_FEATURES,
    prices: [
      ...monthlyAndYearly({ currency: 'INR', monthly: '6799.00', yearly: '64788.00' }),
      ...monthlyAndYearly({ currency: 'USD', monthly: '79.00', yearly: '756.00' }),
    ],
  },
  {
    name: 'Starter',
    is_active: false,
    features: FREE_PLAN_FEATURES,
    prices: monthlyAndYearly({ currency: 'USD', monthly: '10.00', yearly: '100.00' }),
  },
  {
    name: 'Growth',
    is_active: false,
    features: FREE_PLAN_FEATURES,
    prices: monthlyAndYearly({ currency: 'USD', monthly: '30.00', yearly: '300.00' }),
  },
  {
    name: 'Pro',
    is_active: false,
    features: FREE_PLAN_FEATURES,
    prices: monthlyAndYearly({ currency: 'USD', monthly: '99.00', yearly: '990.00' }),
  },
];

/** The plan's amount in `currency` for `billingCycle`, or `'0.00'` when it has none. */
function seedPlanAmount({
  plan,
  currency,
  billingCycle,
}: {
  plan: SeedPlan;
  currency: PlanPriceCurrency;
  billingCycle: PlanPriceBillingCycle;
}): string {
  return (
    plan.prices.find((price) => price.currency === currency && price.billing_cycle === billingCycle)
      ?.amount ?? '0.00'
  );
}

/**
 * Idempotently inserts the {@link DEFAULT_PLANS} catalog (or a caller-supplied list) and its prices,
 * skipping plans whose `name` and prices whose plan × currency × interval already exist via
 * `ON CONFLICT DO NOTHING`. Returns the plan rows it inserted.
 *
 * @remarks
 * Every row's features are parsed with the write shape `planFeaturesWriteSchema` before the insert —
 * a missing or unknown key is refused when written (AC-11.2), before the database's
 * `chk_plans_features` would; the write shape still requires both limit keys (change-flowdm-no-limits
 * PL3). The plan's old price columns (`price_monthly`, `price_yearly`, NOT NULL until their removal)
 * get the plan's default-currency (USD) prices, as the migration copied them; nothing reads them
 * (change-billing-and-team D1). A plan that already existed still gets any price it lacks.
 */
export async function seedPlans(items: readonly SeedPlan[] = DEFAULT_PLANS) {
  const inserted = [];
  for (const plan of items) {
    const [row] = await getRequestDatabase()
      .insert(plans)
      .values({
        public_id: generatePublicId('plan'),
        name: plan.name,
        price_monthly: seedPlanAmount({
          plan,
          currency: DEFAULT_PLAN_PRICE_CURRENCY,
          billingCycle: 'MONTHLY',
        }),
        price_yearly: seedPlanAmount({
          plan,
          currency: DEFAULT_PLAN_PRICE_CURRENCY,
          billingCycle: 'YEARLY',
        }),
        is_active: plan.is_active ?? true,
        features: planFeaturesWriteSchema.parse(plan.features),
      })
      .onConflictDoNothing()
      .returning();
    if (row) inserted.push(row);
    await seedPlanPrices({ planName: plan.name, prices: plan.prices });
  }
  return inserted;
}

/** Inserts the prices the named plan lacks (`ON CONFLICT DO NOTHING` on plan × currency × interval). */
async function seedPlanPrices({
  planName,
  prices,
}: {
  planName: string;
  prices: readonly SeedPlanPrice[];
}): Promise<void> {
  if (prices.length === 0) return;
  const [plan] = await getRequestDatabase()
    .select({ id: plans.id })
    .from(plans)
    .where(eq(plans.name, planName))
    .limit(1);
  if (!plan) return;
  await getRequestDatabase()
    .insert(plan_prices)
    .values(
      prices.map((price) => ({
        public_id: generatePublicId('planPrice'),
        plan_id: plan.id,
        currency: price.currency,
        billing_cycle: price.billing_cycle,
        amount: price.amount,
      })),
    )
    .onConflictDoNothing();
}

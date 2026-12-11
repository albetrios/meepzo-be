/**
 * The Stripe sandbox catalog sync behind `pnpm db:seed:stripe-catalog`: gives each paid plan the
 * Stripe product and one Stripe price per plan price (currency × cycle, `billing.plan_prices`), so a
 * subscription to it can be created and paid against a Stripe sandbox. The Stripe client is a parameter, so the sync
 * runs against a fake in its unit test.
 */
import type Stripe from 'stripe';
import { PROJECT_SLUG } from '@/shared/constants/project-identity.constants.js';

/** A billing cycle a plan can be priced on. */
export type CatalogBillingCycle = 'monthly' | 'yearly';

/** Stripe's recurring interval for each billing cycle. */
const CYCLE_INTERVAL: Readonly<Record<CatalogBillingCycle, 'month' | 'year'>> = {
  monthly: 'month',
  yearly: 'year',
};

/** One offered price of a plan as the sync reads it from `billing.plan_prices`. */
export interface CatalogPrice {
  publicId: string;
  /** ISO currency code, upper-case (`INR`, `USD`). */
  currency: string;
  cycle: CatalogBillingCycle;
  /** The whole interval's amount in the currency's major unit (`'10.00'`). */
  amount: string;
  stripePriceId: string | null;
}

/** A plan as the sync reads it: `billing.plans` with its offered prices. */
export interface CatalogPlan {
  publicId: string;
  name: string;
  stripeProductId: string | null;
  prices: readonly CatalogPrice[];
}

/** The Stripe ids the sync writes back: the plan's product and each price whose Stripe price changed. */
export interface CatalogPlanUpdate {
  publicId: string;
  stripeProductId: string | null;
  prices: { publicId: string; stripePriceId: string | null }[];
}

/** What the sync did — or, in a dry run, would do — for one price of a plan. */
export interface CatalogPriceOutcome {
  plan: string;
  currency: string;
  cycle: CatalogBillingCycle;
  lookupKey: string;
  action: 'kept' | 'created' | 'replaced' | 'would-create' | 'would-replace';
  priceId: string | null;
}

/** The Stripe calls the sync makes — the slice of the SDK client it needs. */
export interface CatalogStripeClient {
  prices: Pick<Stripe.PriceResource, 'list' | 'create'>;
  products: Pick<Stripe.ProductResource, 'create'>;
}

/**
 * Refuses any key but a Stripe sandbox one (`sk_test_…` or `rk_test_…`).
 *
 * @remarks
 * - **Notes:** the sync creates products and prices; pointed at a live account it would publish
 *   them, so it is a sandbox tool only. A live catalog is set up and reviewed by hand.
 * - **Failure modes:** throws when the key is missing or is not a test-mode key.
 */
export function assertStripeSandboxKey(secretKey: string | undefined): void {
  if (!(secretKey && /^(?:sk|rk)_test_/.test(secretKey))) {
    throw new Error(
      'db:seed:stripe-catalog runs against a Stripe sandbox only: STRIPE_SECRET_KEY must be a test-mode key (sk_test_ or rk_test_).',
    );
  }
}

/**
 * The lookup key of a plan's price in a currency on a cycle (`<project slug>:plan:starter:usd:monthly`):
 * how a re-run finds the price it made instead of making another. The currency is part of the key
 * (change-billing-and-team routes-final § 1.10): a plan has one Stripe price per currency and cycle.
 */
export function catalogLookupKey({
  planName,
  currency,
  cycle,
}: {
  planName: string;
  currency: string;
  cycle: CatalogBillingCycle;
}): string {
  const slug = planName
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-|-$/g, '');
  return `${PROJECT_SLUG}:plan:${slug}:${currency.toLowerCase()}:${cycle}`;
}

/**
 * A price's amount in the currency's minor unit: `'10.00'` → `1000` (cents, paise — both INR and
 * USD have two decimals).
 */
export function catalogMinorAmount(price: Pick<CatalogPrice, 'amount'>): number {
  return Math.round(Number(price.amount) * 100);
}

/** The prices a plan is charged — those with an amount above zero (Free has none). */
export function catalogBilledPrices(plan: CatalogPlan): CatalogPrice[] {
  return plan.prices.filter((price) => catalogMinorAmount(price) > 0);
}

/** Whether a Stripe price charges what the plan price asks: amount, currency and interval. */
function priceMatches({ price, wanted }: { price: Stripe.Price; wanted: CatalogPrice }): boolean {
  return (
    price.unit_amount === catalogMinorAmount(wanted) &&
    price.currency === wanted.currency.toLowerCase() &&
    price.recurring?.interval === CYCLE_INTERVAL[wanted.cycle]
  );
}

/** The id of the product a price belongs to. */
function productIdOf(price: Stripe.Price): string {
  return typeof price.product === 'string' ? price.product : price.product.id;
}

/**
 * Syncs one plan: keeps each price that already charges the plan price's amount, and creates the
 * rest (moving the lookup key onto a replacement when the amount changed).
 */
async function syncPlan({
  stripe,
  plan,
  dryRun,
}: {
  stripe: CatalogStripeClient;
  plan: CatalogPlan;
  dryRun: boolean;
}): Promise<{ update: CatalogPlanUpdate; outcomes: CatalogPriceOutcome[] }> {
  const billed = catalogBilledPrices(plan).map((price) => ({
    price,
    lookupKey: catalogLookupKey({
      planName: plan.name,
      currency: price.currency,
      cycle: price.cycle,
    }),
  }));
  const found = new Map<string, Stripe.Price>();
  if (billed.length > 0) {
    const listed = await stripe.prices.list({
      lookup_keys: billed.map(({ lookupKey }) => lookupKey),
      active: true,
      limit: billed.length,
    });
    for (const price of listed.data) {
      if (price.lookup_key) found.set(price.lookup_key, price);
    }
  }

  let productId =
    plan.stripeProductId ?? [...found.values()].map(productIdOf).find(Boolean) ?? null;
  const prices: CatalogPlanUpdate['prices'] = [];
  const outcomes: CatalogPriceOutcome[] = [];

  for (const { price: wanted, lookupKey } of billed) {
    const named = { plan: plan.name, currency: wanted.currency, cycle: wanted.cycle, lookupKey };
    const existing = found.get(lookupKey);
    if (existing && priceMatches({ price: existing, wanted })) {
      prices.push({ publicId: wanted.publicId, stripePriceId: existing.id });
      outcomes.push({ ...named, action: 'kept', priceId: existing.id });
      continue;
    }
    if (dryRun) {
      outcomes.push({
        ...named,
        action: existing ? 'would-replace' : 'would-create',
        priceId: null,
      });
      continue;
    }
    if (!productId) {
      const product = await stripe.products.create({
        name: plan.name,
        metadata: { source: PROJECT_SLUG, plan_id: plan.publicId },
      });
      productId = product.id;
    }
    const created = await stripe.prices.create({
      product: productId,
      currency: wanted.currency.toLowerCase(),
      unit_amount: catalogMinorAmount(wanted),
      recurring: { interval: CYCLE_INTERVAL[wanted.cycle] },
      lookup_key: lookupKey,
      // A changed amount gets a new price; the key moves to it, so the next run keeps it.
      transfer_lookup_key: existing !== undefined,
      nickname: `${plan.name} ${wanted.currency} ${wanted.cycle}`,
      metadata: { source: PROJECT_SLUG, plan_id: plan.publicId, plan_price_id: wanted.publicId },
    });
    prices.push({ publicId: wanted.publicId, stripePriceId: created.id });
    outcomes.push({ ...named, action: existing ? 'replaced' : 'created', priceId: created.id });
  }

  return {
    update: {
      publicId: plan.publicId,
      stripeProductId: productId,
      prices: prices.filter(
        (synced) =>
          synced.stripePriceId !==
          plan.prices.find((price) => price.publicId === synced.publicId)?.stripePriceId,
      ),
    },
    outcomes,
  };
}

/**
 * Syncs the plan catalog with the Stripe sandbox and returns the plans whose Stripe ids changed.
 *
 * @remarks
 * - **Algorithm:** for each plan, the prices it is charged (amount above zero, one per currency
 *   and cycle — `billing.plan_prices`) are looked up by {@link catalogLookupKey}; one that charges
 *   the price's amount, currency and interval is kept, any other is created on the plan's product
 *   (made once, when the plan has none). A plan with no charged price — Free — is left without
 *   prices: it is the tier an organization with no subscription is on, never one it subscribes to.
 * - **Side effects:** creates Stripe products and prices unless `dryRun`; never writes Postgres —
 *   the caller writes the returned updates (the plan's product, each changed price's Stripe price).
 * - **Notes:** idempotent: a second run keeps every price and returns no updates. The lookup key
 *   names the currency since change-billing-and-team R1, so the first run after it makes new USD
 *   prices under the new keys once.
 */
export async function syncStripeCatalog({
  stripe,
  plans,
  dryRun = false,
}: {
  stripe: CatalogStripeClient;
  plans: readonly CatalogPlan[];
  dryRun?: boolean;
}): Promise<{ updates: CatalogPlanUpdate[]; outcomes: CatalogPriceOutcome[] }> {
  const updates: CatalogPlanUpdate[] = [];
  const outcomes: CatalogPriceOutcome[] = [];
  for (const plan of plans) {
    const synced = await syncPlan({ stripe, plan, dryRun });
    outcomes.push(...synced.outcomes);
    if (dryRun || synced.outcomes.length === 0) continue;
    const { update } = synced;
    if (update.stripeProductId !== plan.stripeProductId || update.prices.length > 0) {
      updates.push(update);
    }
  }
  return { updates, outcomes };
}

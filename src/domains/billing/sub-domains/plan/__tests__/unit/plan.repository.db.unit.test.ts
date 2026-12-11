import { describe, it, expect, beforeEach } from 'vitest';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createTestPlan } from '@/tests/factories/plan.factory.js';
import { PlanRepository } from '@/domains/billing/sub-domains/plan/plan.repository.js';
import { database } from '@/infrastructure/database/connection.js';
import { plans } from '@/domains/billing/sub-domains/plan/plan.schema.js';
import { plan_prices } from '@/domains/billing/sub-domains/plan/plan-price.schema.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { eq } from 'drizzle-orm';
import { FREE_PLAN_FEATURES } from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';

describe('PlanRepository (database)', () => {
  const repository = new PlanRepository();

  beforeEach(async () => {
    await cleanupDatabase();
  });

  it('finds active plans and looks up by public id and internal id', async () => {
    const activePlan = await createTestPlan({ name: 'Active Plan' });
    const inactivePlan = await createTestPlan({ name: 'Inactive Plan' });
    await database.update(plans).set({ is_active: false }).where(eq(plans.id, inactivePlan.id));

    const activePlans = await repository.findAllActive();
    expect(activePlans.some((row) => row.public_id === activePlan.public_id)).toBe(true);
    expect(activePlans.some((row) => row.public_id === inactivePlan.public_id)).toBe(false);

    const byPublicId = await repository.findByPublicId(activePlan.public_id);
    expect(byPublicId?.name).toBe('Active Plan');

    const missingPublicId = await repository.findByPublicId('not_a_real_public_id');
    expect(missingPublicId).toBeNull();

    const byId = await repository.findById(activePlan.id);
    expect(byId?.public_id).toBe(activePlan.public_id);

    const missingId = await repository.findById(9_999_999);
    expect(missingId).toBeNull();
  });

  // sec-r4-D3: findAllActive must apply a hard row cap so an unbounded plan
  // catalog can never page the entire table into the API process.
  it('findAllActive caps results at 100 rows even when more active plans exist (sec-r4-D3)', async () => {
    // Seed 101 active plans — slug must be unique per row.
    for (let index = 0; index < 101; index += 1) {
      await createTestPlan({ name: `Bulk Plan ${String(index).padStart(3, '0')}` });
    }

    const activePlans = await repository.findAllActive();
    expect(activePlans.length).toBe(100);
  });

  // sec-B7: findByStripePriceId is the price→plan lookup the webhook uses to map a
  // Dashboard-driven plan change back to the local plan. It matches the Stripe price of ANY
  // `billing.plan_prices` row — either interval, any currency — hands back the matched row (the
  // interval and currency the subscription is billed in, change-billing-and-team D1), and must
  // never resolve an inactive (decommissioned) plan.
  it('findByStripePriceId matches a price row of any interval and currency and excludes inactive plans (sec-B7)', async () => {
    const plan = await createTestPlan({
      name: 'Stripe-Linked Plan',
      stripePriceMonthlyId: 'price_monthly_live',
      stripePriceYearlyId: 'price_yearly_live',
      otherCurrencyPrices: [
        {
          currency: 'INR',
          priceMonthly: '2499.00',
          priceYearly: '23988.00',
          stripePriceMonthlyId: 'price_monthly_live_inr',
        },
      ],
    });

    // Resolves via the yearly row, not only the monthly one, and says which row matched.
    const byYearly = await repository.findByStripePriceId('price_yearly_live');
    expect(byYearly?.public_id).toBe(plan.public_id);
    expect(byYearly?.matchedPrice).toMatchObject({ currency: 'USD', billing_cycle: 'YEARLY' });
    // …and via the monthly row.
    const byMonthly = await repository.findByStripePriceId('price_monthly_live');
    expect(byMonthly?.matchedPrice).toMatchObject({ currency: 'USD', billing_cycle: 'MONTHLY' });
    // …and via a price in another currency, with every price of the plan attached.
    const byInr = await repository.findByStripePriceId('price_monthly_live_inr');
    expect(byInr?.public_id).toBe(plan.public_id);
    expect(byInr?.matchedPrice).toMatchObject({
      currency: 'INR',
      billing_cycle: 'MONTHLY',
      amount: '2499.00',
    });
    expect(byInr?.prices).toHaveLength(4);

    // A retired plan whose price id still matches must NOT resolve: the `is_active = true` guard
    // stops the webhook from re-pinning a subscription onto a decommissioned plan.
    await database.update(plans).set({ is_active: false }).where(eq(plans.id, plan.id));
    expect(await repository.findByStripePriceId('price_yearly_live')).toBeNull();

    // An unknown price id resolves to null.
    expect(await repository.findByStripePriceId('price_unknown')).toBeNull();
  });

  it('keeps a retired price beside its replacement and still maps a subscription on it (review RV-8)', async () => {
    const plan = await createTestPlan({
      name: 'Repriced Plan',
      stripePriceMonthlyId: 'price_monthly_old',
    });
    const newMonthlyPrice = (stripe_price_id: string) => ({
      public_id: generatePublicId('planPrice'),
      plan_id: plan.id,
      currency: 'USD' as const,
      billing_cycle: 'MONTHLY' as const,
      amount: '39.00',
      stripe_price_id,
      is_active: true,
    });

    // A second active price for the same plan, currency and interval is refused…
    await expect(
      getOperatorDatabase().insert(plan_prices).values(newMonthlyPrice('price_monthly_clash')),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({ constraint: 'idx_plan_prices_plan_currency_billing_cycle' }),
    });
    // …but a price change switches the old row off and adds the new one beside it.
    await getOperatorDatabase()
      .update(plan_prices)
      .set({ is_active: false })
      .where(eq(plan_prices.stripe_price_id, 'price_monthly_old'));
    await getOperatorDatabase().insert(plan_prices).values(newMonthlyPrice('price_monthly_new'));

    // A subscription still billed on the retired price maps to its plan and interval.
    const byOld = await repository.findByStripePriceId('price_monthly_old');
    expect(byOld?.public_id).toBe(plan.public_id);
    expect(byOld?.matchedPrice).toMatchObject({ billing_cycle: 'MONTHLY', is_active: false });
    const byNew = await repository.findByStripePriceId('price_monthly_new');
    expect(byNew?.matchedPrice).toMatchObject({ amount: '39.00', is_active: true });
  });

  it('reads each plan with its prices, and a plan without a price above zero as Free', async () => {
    const paid = await createTestPlan({
      name: 'Paid',
      otherCurrencyPrices: [{ currency: 'INR', priceMonthly: '2499.00', priceYearly: '23988.00' }],
    });
    await createTestPlan({ name: 'Free', priceMonthly: '0.00', priceYearly: '0.00' });

    const byId = await repository.findById(paid.id);
    expect(
      byId?.prices.map((price) => [price.currency, price.billing_cycle, price.amount]).sort(),
    ).toEqual([
      ['INR', 'MONTHLY', '2499.00'],
      ['INR', 'YEARLY', '23988.00'],
      ['USD', 'MONTHLY', '9.99'],
      ['USD', 'YEARLY', '99.99'],
    ]);
    const free = await repository.findFreePlan();
    expect(free?.name).toBe('Free');
    expect(free?.prices).toEqual([]);
  });

  it('findAllActive answers the active plans cheapest first (route 100)', async () => {
    await createTestPlan({ name: 'Dear', priceMonthly: '79.00', priceYearly: '756.00' });
    await createTestPlan({ name: 'Zero', priceMonthly: '0.00', priceYearly: '0.00' });
    await createTestPlan({ name: 'Middle', priceMonthly: '29.00', priceYearly: '276.00' });

    const activePlans = await repository.findAllActive();
    expect(activePlans.map((row) => row.name)).toEqual(['Zero', 'Middle', 'Dear']);
    // Read as stored without the two limits (PL3, PLC3, PLC4), plus the core switch the row lacks
    // filled off (change-flowdm-no-limits PL4).
    const {
      message_month_limit: _storedMonthLimit,
      channel_accounts_max: _storedAccountsMax,
      ...freeFeaturesAsRead
    } = FREE_PLAN_FEATURES;
    expect(activePlans[0]?.features).toEqual({
      ...freeFeaturesAsRead,
      feature_switches: { ...FREE_PLAN_FEATURES.feature_switches, audit_log: false },
    });
  });

  // AC-11.2 (write half): `chk_plans_features` refuses a row whose features miss a key, carry an
  // unknown one, or hold a wrong JSON type — the database refuses a bad row even past the seed's parse.
  it('chk_plans_features refuses a missing, unknown or wrongly typed feature key', async () => {
    const { has_priority_support: _dropped, ...missingKey } = FREE_PLAN_FEATURES;
    const badFeatures: unknown[] = [
      {},
      missingKey,
      { ...FREE_PLAN_FEATURES, is_pro_enabled: true },
      { ...FREE_PLAN_FEATURES, message_month_limit: '1000' },
      {
        ...FREE_PLAN_FEATURES,
        feature_switches: { ...FREE_PLAN_FEATURES.feature_switches, mark_seen: 'yes' },
      },
      [],
    ];
    for (const features of badFeatures) {
      await expect(
        database.insert(plans).values({
          public_id: generatePublicId('plan'),
          name: `Bad ${generatePublicId('plan')}`,
          price_monthly: '1.00',
          price_yearly: '1.00',
          features: features as typeof FREE_PLAN_FEATURES,
        }),
      ).rejects.toMatchObject({
        cause: expect.objectContaining({ constraint: 'chk_plans_features' }),
      });
    }
  });
});

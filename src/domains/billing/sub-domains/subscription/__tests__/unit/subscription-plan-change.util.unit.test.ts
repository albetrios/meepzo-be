import { describe, expect, it } from 'vitest';
import {
  CLEARED_SCHEDULED_CHANGE,
  decideChangePlanDirection,
  hasPlanStateChanged,
} from '@/domains/billing/sub-domains/subscription/subscription-plan-change.util.js';
import type { PlanAccess } from '@/domains/billing/sub-domains/subscription/subscription.types.js';
import {
  CREATOR_PLAN_FEATURES,
  FREE_PLAN_FEATURES,
} from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';
import { buildTestPlanPrices } from '@/tests/factories/plan-price.factory.js';

const FREE = { id: 1, is_active: true, prices: [] };
const CREATOR = {
  id: 2,
  is_active: true,
  prices: [
    ...buildTestPlanPrices({ priceMonthly: '29.00', priceYearly: '276.00' }),
    ...buildTestPlanPrices({ currency: 'INR', priceMonthly: '2499.00', priceYearly: '23988.00' }),
  ],
};
const STUDIO = {
  id: 3,
  is_active: true,
  prices: [
    ...buildTestPlanPrices({ priceMonthly: '79.00', priceYearly: '756.00' }),
    ...buildTestPlanPrices({ currency: 'INR', priceMonthly: '6799.00', priceYearly: '64788.00' }),
  ],
};
/** A switched-off old row priced above Creator (BL24). */
const GROWTH = {
  id: 4,
  is_active: false,
  prices: buildTestPlanPrices({ priceMonthly: '99.00', priceYearly: '990.00' }),
};

const access = (overrides: Partial<PlanAccess> = {}): PlanAccess => ({
  state: 'active',
  graceEndsAt: null,
  trialEndsAt: null,
  plan: { publicId: 'pln_creator', name: 'Creator' },
  features: CREATOR_PLAN_FEATURES,
  defaultedKeys: [],
  overrides: [],
  isPlanChoiceRequired: false,
  ...overrides,
});

describe('route 103 — the change-plan direction (routes-final § 8.B BL15)', () => {
  it('a dearer plan is up, a cheaper one or Free is down, the same plan releases', () => {
    const decide = (currentPlan: typeof CREATOR, targetPlan: typeof CREATOR) =>
      decideChangePlanDirection({
        currentPlan,
        targetPlan,
        currency: 'USD',
        billingCycle: 'monthly',
      });
    expect(decide(CREATOR, STUDIO)).toBe('up');
    expect(decide(STUDIO, CREATOR)).toBe('down');
    expect(decide(CREATOR, FREE)).toBe('down');
    expect(decide(CREATOR, CREATOR)).toBe('release');
  });

  it('compares the subscription cycle’s price', () => {
    const cheapYearly = {
      ...STUDIO,
      id: 9,
      prices: buildTestPlanPrices({ priceMonthly: '79.00', priceYearly: '100.00' }),
    };
    expect(
      decideChangePlanDirection({
        currentPlan: CREATOR,
        targetPlan: cheapYearly,
        currency: 'USD',
        billingCycle: 'yearly',
      }),
    ).toBe('down');
    expect(
      decideChangePlanDirection({
        currentPlan: CREATOR,
        targetPlan: cheapYearly,
        currency: 'USD',
        billingCycle: 'monthly',
      }),
    ).toBe('up');
  });

  it('compares both plans in the charged currency only — nothing converts (change-billing-and-team K2)', () => {
    // In INR Studio is dearer than Creator; Free has no INR price, so it is cheaper in INR too.
    const decideInInr = (currentPlan: typeof CREATOR, targetPlan: typeof CREATOR) =>
      decideChangePlanDirection({
        currentPlan,
        targetPlan,
        currency: 'INR',
        billingCycle: 'yearly',
      });
    expect(decideInInr(CREATOR, STUDIO)).toBe('up');
    expect(decideInInr(STUDIO, CREATOR)).toBe('down');
    expect(decideInInr(CREATOR, FREE)).toBe('down');
    // A USD-only plan has no INR price: read as 0, never as its USD amount.
    const usdOnly = { ...STUDIO, id: 10, prices: buildTestPlanPrices({ priceMonthly: '500.00' }) };
    expect(
      decideChangePlanDirection({
        currentPlan: CREATOR,
        targetPlan: usdOnly,
        currency: 'INR',
        billingCycle: 'monthly',
      }),
    ).toBe('down');
  });

  it('leaving a switched-off plan is always up — picking Creator ends the notice at once (BL24)', () => {
    expect(
      decideChangePlanDirection({
        currentPlan: GROWTH,
        targetPlan: CREATOR,
        currency: 'USD',
        billingCycle: 'monthly',
      }),
    ).toBe('up');
  });
});

describe('route 103 — an interval switch decides first (change-billing-and-team D7, D8)', () => {
  const decide = ({
    currentPlan,
    targetPlan,
    billingCycle,
    targetBillingCycle,
  }: {
    currentPlan: typeof CREATOR;
    targetPlan: typeof CREATOR;
    billingCycle: 'monthly' | 'yearly';
    targetBillingCycle: 'monthly' | 'yearly';
  }) =>
    decideChangePlanDirection({
      currentPlan,
      targetPlan,
      currency: 'USD',
      billingCycle,
      targetBillingCycle,
    });

  it('monthly → yearly is up, on the same plan, a dearer one or a cheaper one', () => {
    for (const targetPlan of [CREATOR, STUDIO, FREE]) {
      expect(
        decide({
          currentPlan: CREATOR,
          targetPlan,
          billingCycle: 'monthly',
          targetBillingCycle: 'yearly',
        }),
      ).toBe('up');
    }
  });

  it('yearly → monthly is down, even onto a dearer plan or off a switched-off one', () => {
    for (const [currentPlan, targetPlan] of [
      [CREATOR, CREATOR],
      [CREATOR, STUDIO],
      [GROWTH, CREATOR],
    ] as const) {
      expect(
        decide({ currentPlan, targetPlan, billingCycle: 'yearly', targetBillingCycle: 'monthly' }),
      ).toBe('down');
    }
  });

  it('the same interval keeps the price rule, and the current plan and interval again releases', () => {
    expect(
      decide({
        currentPlan: CREATOR,
        targetPlan: STUDIO,
        billingCycle: 'yearly',
        targetBillingCycle: 'yearly',
      }),
    ).toBe('up');
    expect(
      decide({
        currentPlan: STUDIO,
        targetPlan: CREATOR,
        billingCycle: 'yearly',
        targetBillingCycle: 'yearly',
      }),
    ).toBe('down');
    expect(
      decide({
        currentPlan: CREATOR,
        targetPlan: CREATOR,
        billingCycle: 'yearly',
        targetBillingCycle: 'yearly',
      }),
    ).toBe('release');
  });
});

describe('route 103 — no kept accounts (change-flowdm-no-limits SB1)', () => {
  it('has no picker check: a move down keeps every account', async () => {
    const planChangeUtil = await import(
      '@/domains/billing/sub-domains/subscription/subscription-plan-change.util.js'
    );
    expect(planChangeUtil).not.toHaveProperty('assertKeptChannelAccounts');
  });

  it('clears the schedule columns — the scheduled interval too (change-billing-and-team D10) — and `downgrade_keep` to null', () => {
    expect(CLEARED_SCHEDULED_CHANGE).toEqual({
      scheduled_plan_id: null,
      scheduled_change_at: null,
      scheduled_billing_cycle: null,
      downgrade_keep: null,
    });
  });
});

describe('PLAN_STATE_CHANGED — whether the entitlement moved (BL8)', () => {
  it('a state, plan or feature change counts; the same entitlement does not', () => {
    expect(hasPlanStateChanged({ previous: access(), current: access() })).toBe(false);
    expect(
      hasPlanStateChanged({ previous: access(), current: access({ state: 'read_only' }) }),
    ).toBe(true);
    expect(
      hasPlanStateChanged({
        previous: access(),
        current: access({ plan: { publicId: 'pln_studio', name: 'Studio' } }),
      }),
    ).toBe(true);
    expect(
      hasPlanStateChanged({
        previous: access(),
        current: access({ features: FREE_PLAN_FEATURES }),
      }),
    ).toBe(true);
    expect(
      hasPlanStateChanged({
        previous: access(),
        current: access({ trialEndsAt: new Date(), isPlanChoiceRequired: true }),
      }),
    ).toBe(false);
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NotFoundError } from '@/shared/errors/index.js';
import { resetPlanCatalogMemoForTests } from '@/domains/billing/sub-domains/plan/plan-catalog-memo.js';
import {
  PlanService,
  findActivePlanPrice,
  isPaidPlan,
  supportsPlanBillingCycle,
  yearlyPricePerMonth,
} from '@/domains/billing/sub-domains/plan/plan.service.js';
import { buildTestPlanPrices } from '@/tests/factories/plan-price.factory.js';
import type { PlanRepository } from '@/domains/billing/sub-domains/plan/plan.repository.js';
import {
  CREATOR_PLAN_FEATURES,
  FREE_PLAN_FEATURES,
} from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';

const planRow = {
  id: 1,
  public_id: 'plan_public',
  name: 'Pro',
  description: null,
  price_monthly: '10',
  price_yearly: '100',
  currency: 'USD',
  is_active: true,
  // BL12 (P83): the typed features flow through toOutput.
  features: CREATOR_PLAN_FEATURES,
  included_seats: null,
  // change-billing-and-team D1: amounts come from the price rows, not the columns above.
  prices: buildTestPlanPrices({ priceMonthly: '10.00', priceYearly: '100.00' }),
  created_at: new Date(),
  updated_at: new Date(),
};

describe('PlanService', () => {
  const repository = {
    findByPublicId: vi.fn().mockResolvedValue(planRow),
    findById: vi.fn().mockResolvedValue(planRow),
    findAllActive: vi.fn().mockResolvedValue([planRow]),
  } as unknown as PlanRepository;

  const service = new PlanService(repository);

  it('advertises Free as monthly only without an annual zero-price offer', async () => {
    vi.mocked(repository.findByPublicId).mockResolvedValueOnce({
      ...planRow,
      name: 'Free',
      price_monthly: '0.00',
      price_yearly: '0.00',
      features: FREE_PLAN_FEATURES,
      stripe_product_id: null,
      stripe_price_monthly_id: null,
      stripe_price_yearly_id: null,
      created_by_user_id: null,
      updated_by_user_id: null,
      prices: [],
    });
    const output = await service.getByPublicId('plan_public');
    expect(output.price_monthly).toBe('0.00');
    expect(output.price_yearly).toBeNull();
    expect(output.price_yearly_per_month).toBeNull();
    expect(output.billing_cycles).toEqual(['monthly']);
    expect(output.prices).toEqual([]);
  });

  it('change-billing-and-team D6: lists every active price, INR before USD, monthly before yearly; the single fields stay USD', async () => {
    vi.mocked(repository.findByPublicId).mockResolvedValueOnce({
      ...planRow,
      price_monthly: '1.00',
      price_yearly: '2.00',
      prices: [
        ...buildTestPlanPrices({ priceMonthly: '29.00', priceYearly: '276.00' }),
        ...buildTestPlanPrices({
          currency: 'INR',
          priceMonthly: '2499.00',
          priceYearly: '23988.00',
        }),
        { ...buildTestPlanPrices({ currency: 'INR', priceMonthly: '1.00' })[0]!, is_active: false },
      ].reverse(),
    } as never);
    const output = await service.getByPublicId('plan_public');
    expect(output.prices).toEqual([
      { currency: 'INR', billing_cycle: 'monthly', amount: '2499.00', amount_per_month: '2499.00' },
      { currency: 'INR', billing_cycle: 'yearly', amount: '23988.00', amount_per_month: '1999.00' },
      { currency: 'USD', billing_cycle: 'monthly', amount: '29.00', amount_per_month: '29.00' },
      { currency: 'USD', billing_cycle: 'yearly', amount: '276.00', amount_per_month: '23.00' },
    ]);
    // The old columns are not read: the single fields come from the USD price rows.
    expect(output.price_monthly).toBe('29.00');
    expect(output.price_yearly).toBe('276.00');
    expect(output.price_yearly_per_month).toBe('23.00');
    expect(output.currency).toBe('USD');
    expect(output.billing_cycles).toEqual(['monthly', 'yearly']);
  });

  beforeEach(() => {
    // `list()` is memoized in process for a minute, so without this the second case in this file
    // would assert against the first case's catalog.
    resetPlanCatalogMemoForTests();
    vi.clearAllMocks();
    vi.mocked(repository.findByPublicId).mockResolvedValue(planRow as never);
    vi.mocked(repository.findById).mockResolvedValue(planRow as never);
  });

  it('list returns active plans', async () => {
    const plans = await service.list();
    expect(plans).toHaveLength(1);
    expect(plans[0]?.id).toBe('plan_public');
  });

  it('list returns an empty array when no active plans exist', async () => {
    vi.mocked(repository.findAllActive).mockResolvedValue([]);
    await expect(service.list()).resolves.toEqual([]);
  });

  it('list maps nullable description to output', async () => {
    vi.mocked(repository.findAllActive).mockResolvedValue([
      { ...planRow, description: 'Annual plan' },
      { ...planRow, public_id: 'plan_basic', description: null },
    ] as never);

    const plans = await service.list();

    expect(plans[0]?.description).toBe('Annual plan');
    expect(plans[1]?.description).toBeNull();
  });

  it('getByPublicId returns plan output', async () => {
    const plan = await service.getByPublicId('plan_public');
    expect(plan.name).toBe('Pro');
  });

  it('BL12: surfaces the typed features verbatim and no `limits` (BL13)', async () => {
    const plan = await service.getByPublicId('plan_public');
    expect(plan.features).toEqual(CREATOR_PLAN_FEATURES);
    expect(plan).not.toHaveProperty('limits');
  });

  it('BL13: answers the yearly price per month — price_yearly ÷ 12, two decimals', async () => {
    vi.mocked(repository.findByPublicId).mockResolvedValue({
      ...planRow,
      prices: buildTestPlanPrices({ priceMonthly: '29.00', priceYearly: '276.00' }),
    } as never);
    const plan = await service.getByPublicId('plan_public');
    expect(plan.price_yearly_per_month).toBe('23.00');
    expect(yearlyPricePerMonth({ priceYearly: '100' })).toBe('8.33');
    expect(yearlyPricePerMonth({ priceYearly: '756.00' })).toBe('63.00');
  });

  it('getByPublicId maps null description values', async () => {
    vi.mocked(repository.findByPublicId).mockResolvedValue({
      ...planRow,
      description: null,
    } as never);

    const plan = await service.getByPublicId('plan_public');

    expect(plan.description).toBeNull();
  });

  it('requirePlanRecordByPublicId returns the plan row', async () => {
    const row = await service.requirePlanRecordByPublicId('plan_public');
    expect(row.public_id).toBe('plan_public');
  });

  it('requirePlanRecordByPublicId throws when missing', async () => {
    vi.mocked(repository.findByPublicId).mockResolvedValue(null);
    await expect(service.requirePlanRecordByPublicId('missing')).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('requirePlanRecordByInternalId returns row', async () => {
    const row = await service.requirePlanRecordByInternalId(1);
    expect(row.public_id).toBe('plan_public');
  });

  it('getByPublicId throws when plan is missing', async () => {
    vi.mocked(repository.findByPublicId).mockResolvedValue(null);
    await expect(service.getByPublicId('missing')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('route-#7: getByPublicId 404s an inactive (retired/draft) plan — public catalog must not leak it', async () => {
    vi.mocked(repository.findByPublicId).mockResolvedValue({
      ...planRow,
      is_active: false,
    } as never);
    await expect(service.getByPublicId('plan_public')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('route-#7: requirePlanRecordByPublicId still returns an inactive row for internal callers', async () => {
    // The internal resolver must NOT 404 inactive plans (the Stripe webhook needs to map them);
    // only the PUBLIC getByPublicId path hides them.
    vi.mocked(repository.findByPublicId).mockResolvedValue({
      ...planRow,
      is_active: false,
    } as never);
    const row = await service.requirePlanRecordByPublicId('plan_public');
    expect(row.is_active).toBe(false);
  });

  it('requirePlanRecordByInternalId throws when plan is missing', async () => {
    vi.mocked(repository.findById).mockResolvedValue(null);
    await expect(service.requirePlanRecordByInternalId(999)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('isPaidPlan — the one definition of a paid plan', () => {
  it('is a price above zero in any currency and cycle; no price above zero is the Free plan', () => {
    expect(isPaidPlan({ plan: { prices: [{ amount: '1999.00' }, { amount: '0.00' }] } })).toBe(
      true,
    );
    expect(isPaidPlan({ plan: { prices: [{ amount: '0.00' }, { amount: '19990.00' }] } })).toBe(
      true,
    );
    expect(isPaidPlan({ plan: { prices: [{ amount: '0.00' }] } })).toBe(false);
    expect(isPaidPlan({ plan: { prices: [] } })).toBe(false);
  });

  it('decides annual billing: the Free plan renews monthly only', () => {
    const free = { prices: [] };
    expect(supportsPlanBillingCycle({ plan: free, billingCycle: 'yearly' })).toBe(false);
    expect(supportsPlanBillingCycle({ plan: free, billingCycle: 'monthly' })).toBe(true);
    expect(supportsPlanBillingCycle({ plan: planRow, billingCycle: 'yearly' })).toBe(true);
  });
});

describe('findActivePlanPrice — the one price pick (change-billing-and-team R1)', () => {
  const prices = [
    ...buildTestPlanPrices({
      priceMonthly: '29.00',
      priceYearly: '276.00',
      stripePriceMonthlyId: 'price_usd_month',
    }),
    ...buildTestPlanPrices({ currency: 'INR', priceMonthly: '2499.00', priceYearly: '23988.00' }),
  ];

  it('picks the active row of the currency and cycle', () => {
    expect(
      findActivePlanPrice({ plan: { prices }, currency: 'USD', billingCycle: 'monthly' }),
    ).toMatchObject({
      currency: 'USD',
      billing_cycle: 'MONTHLY',
      stripe_price_id: 'price_usd_month',
    });
    expect(
      findActivePlanPrice({ plan: { prices }, currency: 'INR', billingCycle: 'yearly' }),
    ).toMatchObject({ currency: 'INR', billing_cycle: 'YEARLY', amount: '23988.00' });
  });

  it('answers null for a retired price or a currency the plan is not priced in', () => {
    const retired = prices.map((price) => ({ ...price, is_active: false }));
    expect(
      findActivePlanPrice({ plan: { prices: retired }, currency: 'USD', billingCycle: 'monthly' }),
    ).toBeNull();
    expect(
      findActivePlanPrice({ plan: { prices: [] }, currency: 'INR', billingCycle: 'monthly' }),
    ).toBeNull();
  });
});

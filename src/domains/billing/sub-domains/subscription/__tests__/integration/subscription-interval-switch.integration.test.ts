import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FAKE_PREVIEW_AMOUNT_DUE_IN_MINOR_UNITS,
  paymentProviderCalls,
  resetPaymentProviderCalls,
} from '@/domains/billing/__tests__/factories/fake-payment-provider.js';
import { createTestSubscription } from '@/domains/billing/__tests__/factories/subscription.factory.js';
import { plans } from '@/domains/billing/sub-domains/plan/plan.schema.js';
import { subscriptions } from '@/domains/billing/sub-domains/subscription/subscription.schema.js';
import {
  createMembership,
  createRoleWithPermissions,
  seedAllPermissions,
} from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestPlan } from '@/tests/factories/plan.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { generateTestToken } from '@/tests/helpers/test-auth.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { injectAuthenticated } from '@/tests/helpers/test-http-inject.helper.js';

vi.mock('@/domains/billing/sub-domains/subscription/stripe-payment-provider.js', async () => {
  const { FakePaymentProvider } = await import(
    '@/domains/billing/__tests__/factories/fake-payment-provider.js'
  );
  return { StripePaymentProvider: FakePaymentProvider };
});

type ScheduledChangeBody = { plan_id: string; billing_cycle: string; change_at: string } | null;

type SubscriptionBody = { id: string; scheduled_change: ScheduledChangeBody };

type PreviewBody = {
  plan_id: string;
  billing_cycle: string;
  currency: string;
  direction: string;
  takes_effect: string;
  takes_effect_at: string;
  amount_due_now: string;
  recurring_amount: string;
};

type ErrorBody = { error: { reason?: string } };

/**
 * change-billing-and-team ROUTE row R3 — routes-final § 3 (SB2–SB5): the interval switch on route
 * 103 (monthly → yearly now, yearly → monthly at the end of the paid year, the current plan and
 * interval again takes the change back — D7, D8), the scheduled interval in the subscription reads
 * (D10) and the change preview (D9) — AC-5 to AC-8. Stripe is the payment-provider fake (the Stripe
 * calls are contract-tested).
 */
describe('Billing — the interval switch and the change preview (change-billing-and-team R3)', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    const { app: testApplication } = await createTestApp();
    app = testApplication;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    resetPaymentProviderCalls();
  });

  /** Free (monthly only) and Creator priced in USD and INR, each interval with its Stripe price. */
  async function catalog() {
    // The migration's own rows are turned off so these are the plans every read resolves.
    await getOperatorDatabase().update(plans).set({ is_active: false });
    const free = await createTestPlan({
      name: `Free ${randomUUID()}`,
      priceMonthly: '0.00',
      priceYearly: '0.00',
    });
    const creator = await createTestPlan({
      name: `Creator ${randomUUID()}`,
      priceMonthly: '29.00',
      priceYearly: '276.00',
      stripePriceMonthlyId: 'price_creator_monthly',
      stripePriceYearlyId: 'price_creator_yearly',
      otherCurrencyPrices: [
        {
          currency: 'INR',
          priceMonthly: '2499.00',
          priceYearly: '23988.00',
          stripePriceMonthlyId: 'price_creator_monthly_inr',
          stripePriceYearlyId: 'price_creator_yearly_inr',
        },
      ],
    });
    return { free, creator };
  }

  /** An owner of a USD (or INR) team workspace with a Stripe-backed subscription on the plan. */
  async function subscribedOwner({
    planId,
    billingCycle,
    currency = 'USD',
  }: {
    planId: number;
    billingCycle: 'MONTHLY' | 'YEARLY';
    currency?: 'USD' | 'INR';
  }) {
    const user = await createTestUser();
    const organization = await createTestOrganization({ ownerUserId: user.id });
    if (currency !== 'USD') {
      await getOperatorDatabase()
        .update(organizations)
        .set({ currency })
        .where(eq(organizations.id, organization.id));
    }
    const role = await createRoleWithPermissions({
      organizationId: organization.id,
      permissionCodes: ['subscription:read', 'subscription:manage'],
      createdByUserId: user.id,
    });
    await createMembership({ userId: user.id, organizationId: organization.id, roleId: role.id });
    const subscription = await createTestSubscription({
      organizationId: organization.id,
      planId,
      billingCycle,
      providerSubscriptionId: `sub_r3_${randomUUID().replaceAll('-', '')}`,
      providerCustomerId: 'cus_r3',
    });
    const token = await generateTestToken({
      userId: user.public_id,
      organizationPublicId: organization.public_id,
    });
    return { subscription, token };
  }

  function changePlan({
    token,
    subscriptionPublicId,
    payload,
  }: {
    token: string;
    subscriptionPublicId: string;
    payload: object;
  }) {
    return injectAuthenticated(app, {
      method: 'POST',
      url: testApiPath(`/billing/subscriptions/${subscriptionPublicId}/change-plan`),
      token,
      headers: { 'x-idempotency-key': `r3-${randomUUID()}` },
      payload,
    });
  }

  function preview({
    token,
    subscriptionPublicId,
    query,
  }: {
    token: string;
    subscriptionPublicId: string;
    query: string;
  }) {
    // No X-Idempotency-Key: the preview is a read.
    return injectAuthenticated(app, {
      method: 'GET',
      url: testApiPath(
        `/billing/subscriptions/${subscriptionPublicId}/change-plan/preview?${query}`,
      ),
      token,
    });
  }

  async function rowOf(subscriptionId: number) {
    const [row] = await getOperatorDatabase()
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, subscriptionId));
    return row!;
  }

  const dataOf = <T>(response: { json: () => unknown }) => (response.json() as { data: T }).data;
  const errorOf = (response: { json: () => unknown }) => (response.json() as ErrorBody).error;

  it('monthly → yearly swaps to the yearly price now and the row takes the yearly interval (AC-5)', async () => {
    const { creator } = await catalog();
    const { subscription, token } = await subscribedOwner({
      planId: creator.id,
      billingCycle: 'MONTHLY',
    });

    const response = await changePlan({
      token,
      subscriptionPublicId: subscription.public_id,
      payload: { plan_id: creator.public_id, billing_cycle: 'yearly' },
    });

    expect(response.statusCode, response.body).toBe(200);
    expect(dataOf<SubscriptionBody>(response).scheduled_change).toBeNull();
    expect(paymentProviderCalls).toEqual([
      {
        method: 'updateSubscriptionPrice',
        providerSubscriptionId: subscription.provider_subscription_id,
        providerPriceId: 'price_creator_yearly',
      },
    ]);
    expect(await rowOf(subscription.id)).toMatchObject({
      plan_id: creator.id,
      billing_cycle: 'YEARLY',
      scheduled_plan_id: null,
      scheduled_billing_cycle: null,
    });
  });

  it('yearly → monthly is scheduled for the end of the paid year, shows its interval in the reads, and the current plan and interval again takes it back (AC-6, AC-7, SB4, SB5)', async () => {
    const { creator } = await catalog();
    const { subscription, token } = await subscribedOwner({
      planId: creator.id,
      billingCycle: 'YEARLY',
    });

    const scheduled = await changePlan({
      token,
      subscriptionPublicId: subscription.public_id,
      payload: { plan_id: creator.public_id, billing_cycle: 'monthly' },
    });
    expect(scheduled.statusCode, scheduled.body).toBe(200);
    const expectedScheduledChange = {
      plan_id: creator.public_id,
      billing_cycle: 'monthly',
      change_at: subscription.current_period_end.toISOString(),
    };
    expect(dataOf<SubscriptionBody>(scheduled).scheduled_change).toEqual(expectedScheduledChange);
    expect(paymentProviderCalls).toEqual([
      {
        method: 'schedulePriceChangeAtPeriodEnd',
        providerSubscriptionId: subscription.provider_subscription_id,
        providerPriceId: 'price_creator_monthly',
      },
    ]);
    // The paid year runs on: the row keeps its interval until the provider applies the change.
    expect(await rowOf(subscription.id)).toMatchObject({
      billing_cycle: 'YEARLY',
      scheduled_plan_id: creator.id,
      scheduled_billing_cycle: 'MONTHLY',
    });

    // SB5 and SB4 read the scheduled interval too.
    const single = await injectAuthenticated(app, {
      method: 'GET',
      url: testApiPath(`/billing/subscriptions/${subscription.public_id}`),
      token,
    });
    expect(single.statusCode, single.body).toBe(200);
    expect(dataOf<SubscriptionBody>(single).scheduled_change).toEqual(expectedScheduledChange);
    const list = await injectAuthenticated(app, {
      method: 'GET',
      url: testApiPath('/billing/subscriptions'),
      token,
    });
    expect(list.statusCode, list.body).toBe(200);
    expect(dataOf<SubscriptionBody[]>(list)[0]?.scheduled_change).toEqual(expectedScheduledChange);

    resetPaymentProviderCalls();
    const released = await changePlan({
      token,
      subscriptionPublicId: subscription.public_id,
      payload: { plan_id: creator.public_id, billing_cycle: 'yearly' },
    });
    expect(released.statusCode, released.body).toBe(200);
    expect(dataOf<SubscriptionBody>(released).scheduled_change).toBeNull();
    expect(paymentProviderCalls).toEqual([
      {
        method: 'releaseScheduledPriceChange',
        providerSubscriptionId: subscription.provider_subscription_id,
      },
    ]);
    expect(await rowOf(subscription.id)).toMatchObject({
      billing_cycle: 'YEARLY',
      scheduled_plan_id: null,
      scheduled_billing_cycle: null,
      scheduled_change_at: null,
    });
  });

  it('the preview of monthly → yearly answers the amount due now, the yearly price, the currency and now — and changes nothing (AC-8)', async () => {
    const { creator } = await catalog();
    const { subscription, token } = await subscribedOwner({
      planId: creator.id,
      billingCycle: 'MONTHLY',
    });
    const before = await rowOf(subscription.id);

    const response = await preview({
      token,
      subscriptionPublicId: subscription.public_id,
      query: `plan_id=${creator.public_id}&billing_cycle=yearly`,
    });

    expect(response.statusCode, response.body).toBe(200);
    const body = dataOf<PreviewBody>(response);
    expect(body).toMatchObject({
      plan_id: creator.public_id,
      billing_cycle: 'yearly',
      currency: 'USD',
      direction: 'up',
      takes_effect: 'now',
      amount_due_now: (FAKE_PREVIEW_AMOUNT_DUE_IN_MINOR_UNITS / 100).toFixed(2),
      recurring_amount: '276.00',
    });
    expect(Number.isNaN(Date.parse(body.takes_effect_at))).toBe(false);
    expect(paymentProviderCalls).toEqual([
      {
        method: 'previewPriceChange',
        providerSubscriptionId: subscription.provider_subscription_id,
        providerPriceId: 'price_creator_yearly',
      },
    ]);
    expect(await rowOf(subscription.id)).toEqual(before);
  });

  it('the preview of yearly → monthly is down at the end of the paid year and charges nothing now', async () => {
    const { creator } = await catalog();
    const { subscription, token } = await subscribedOwner({
      planId: creator.id,
      billingCycle: 'YEARLY',
    });

    const response = await preview({
      token,
      subscriptionPublicId: subscription.public_id,
      query: `plan_id=${creator.public_id}&billing_cycle=monthly`,
    });

    expect(response.statusCode, response.body).toBe(200);
    expect(dataOf<PreviewBody>(response)).toEqual({
      plan_id: creator.public_id,
      billing_cycle: 'monthly',
      currency: 'USD',
      direction: 'down',
      takes_effect: 'period_end',
      takes_effect_at: subscription.current_period_end.toISOString(),
      amount_due_now: '0.00',
      recurring_amount: '29.00',
    });
    expect(paymentProviderCalls).toEqual([]);
  });

  it('an INR workspace previews and switches in INR', async () => {
    const { creator } = await catalog();
    const { subscription, token } = await subscribedOwner({
      planId: creator.id,
      billingCycle: 'MONTHLY',
      currency: 'INR',
    });

    const previewed = await preview({
      token,
      subscriptionPublicId: subscription.public_id,
      query: `plan_id=${creator.public_id}&billing_cycle=yearly`,
    });
    expect(previewed.statusCode, previewed.body).toBe(200);
    expect(dataOf<PreviewBody>(previewed)).toMatchObject({
      currency: 'INR',
      direction: 'up',
      recurring_amount: '23988.00',
    });

    const switched = await changePlan({
      token,
      subscriptionPublicId: subscription.public_id,
      payload: { plan_id: creator.public_id, billing_cycle: 'yearly' },
    });
    expect(switched.statusCode, switched.body).toBe(200);
    expect(paymentProviderCalls.at(-1)).toEqual({
      method: 'updateSubscriptionPrice',
      providerSubscriptionId: subscription.provider_subscription_id,
      providerPriceId: 'price_creator_yearly_inr',
    });
  });

  it('the preview refuses what change-plan refuses: 400, 404 and 422 plan_not_available_for_billing_cycle', async () => {
    const { free, creator } = await catalog();
    const { subscription, token } = await subscribedOwner({
      planId: creator.id,
      billingCycle: 'MONTHLY',
    });
    const previewOf = (subscriptionPublicId: string, query: string) =>
      preview({ token, subscriptionPublicId, query });

    expect((await previewOf(subscription.public_id, '')).statusCode).toBe(400);
    expect(
      (await previewOf(subscription.public_id, `plan_id=${creator.public_id}&billing_cycle=weekly`))
        .statusCode,
    ).toBe(400);
    expect(
      (await previewOf(generatePublicId('subscription'), `plan_id=${creator.public_id}`))
        .statusCode,
    ).toBe(404);
    expect(
      (await previewOf(subscription.public_id, `plan_id=${generatePublicId('plan')}`)).statusCode,
    ).toBe(404);

    // Free has no yearly price.
    const freeYearly = await previewOf(
      subscription.public_id,
      `plan_id=${free.public_id}&billing_cycle=yearly`,
    );
    expect(freeYearly.statusCode, freeYearly.body).toBe(422);
    expect(errorOf(freeYearly).reason).toBe('plan_not_available_for_billing_cycle');
    expect(paymentProviderCalls).toEqual([]);
  });

  it('change-plan refuses 422 plan_not_available_for_billing_cycle for an interval the plan has no provider price for in the workspace currency', async () => {
    const { creator } = await catalog();
    // A plan priced in USD only, its yearly price not at Stripe.
    const monthlyOnlyAtStripe = await createTestPlan({
      name: `Monthly at Stripe ${randomUUID()}`,
      priceMonthly: '49.00',
      priceYearly: '490.00',
      stripePriceMonthlyId: 'price_monthly_only',
    });
    const { subscription, token } = await subscribedOwner({
      planId: creator.id,
      billingCycle: 'MONTHLY',
    });

    const response = await changePlan({
      token,
      subscriptionPublicId: subscription.public_id,
      payload: { plan_id: monthlyOnlyAtStripe.public_id, billing_cycle: 'yearly' },
    });

    expect(response.statusCode, response.body).toBe(422);
    expect(errorOf(response).reason).toBe('plan_not_available_for_billing_cycle');
    expect(paymentProviderCalls).toEqual([]);
    expect(await rowOf(subscription.id)).toMatchObject({
      plan_id: creator.id,
      billing_cycle: 'MONTHLY',
    });
  });
});

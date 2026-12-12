import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Stripe from 'stripe';

/** What the Stripe client rethrows when Stripe itself is failing — the provider maps it to a 503. */
function stripeOutage(message: string): Error {
  return new Stripe.errors.StripeAPIError({ message, type: 'api_error' });
}

vi.mock('@/infrastructure/database/contexts/database-context.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    // Blanket maintenance passthrough: services this suite touches (directly or via
    // cross-domain imports) may enter maintenance contexts (tombstoning, admin reads) —
    // the real wrapper opens a database.transaction() and CI's unit lane has no Postgres.
    withMaintenanceDatabaseContext: vi.fn(
      async ({ scope: _scope, callback }: { scope: unknown; callback: () => Promise<unknown> }) =>
        callback(),
    ),
    withAppDatabaseContext: vi.fn(
      async ({ scope: _scope, callback }: { scope: unknown; callback: () => Promise<unknown> }) =>
        callback(),
    ),
  };
});

// audit-#B4: run the create critical section transparently by default (the lock is exercised in
// redis-lock.util.unit.test.ts). Individual tests override withRedisLock to simulate contention.
const redisLockMocks = vi.hoisted(() => {
  class RedisLockUnavailableError extends Error {}
  return {
    RedisLockUnavailableError,
    withRedisLock: vi.fn(
      async ({ options: _options, fn }: { options: unknown; fn: () => Promise<unknown> }) => fn(),
    ),
  };
});
vi.mock('@/infrastructure/cache/redis-lock.util.js', () => redisLockMocks);

import {
  ConflictError,
  NotFoundError,
  ServiceUnavailableError,
  UnprocessableEntityError,
} from '@/shared/errors/index.js';
import {
  PRINCIPAL_SCOPE,
  type OrganizationPrincipalDatabaseScope,
} from '@/infrastructure/database/contexts/database-context.js';
import { SubscriptionService } from '@/domains/billing/sub-domains/subscription/subscription.service.js';
import { STRIPE_SUBSCRIPTION_QUANTITY } from '@/domains/billing/sub-domains/subscription/subscription.constants.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import type { PlanService } from '@/domains/billing/sub-domains/plan/plan.service.js';
import { StripePaymentProvider } from '@/domains/billing/sub-domains/subscription/stripe-payment-provider.js';
import type { SubscriptionRepository } from '@/domains/billing/sub-domains/subscription/subscription.repository.js';
import { buildTestPlanPrices } from '@/tests/factories/plan-price.factory.js';

const stripeMocks = vi.hoisted(() => ({
  isStripeConfigured: vi.fn(() => false),
  createStripeCustomer: vi.fn().mockResolvedValue({ id: 'cus_stripe' }),
  createStripeSubscription: vi.fn().mockResolvedValue({ id: 'sub_stripe', status: 'incomplete' }),
  updateStripeSubscription: vi.fn().mockResolvedValue({ id: 'sub_stripe' }),
  cancelStripeSubscription: vi.fn().mockResolvedValue({ id: 'sub_stripe' }),
  resumeStripeSubscription: vi.fn().mockResolvedValue({ id: 'sub_stripe' }),
  scheduleStripeSubscriptionPriceChange: vi.fn().mockResolvedValue({ id: 'sub_sched' }),
  releaseStripeSubscriptionSchedule: vi.fn().mockResolvedValue(false),
  // The invoice a monthly → yearly swap makes at once (change-billing-and-team SB3), in paise/cents.
  previewStripeSubscriptionPriceChange: vi.fn().mockResolvedValue({ amount_due: 2216300 }),
}));

vi.mock('@/infrastructure/payment/stripe.client.js', () => stripeMocks);

const organization = {
  id: 1,
  public_id: 'org_public',
  stripe_customer_id: null,
  name: 'Org',
  slug: 'org',
  currency: 'USD' as const,
};
/** The same workspace created from India (change-billing-and-team D3): it is charged in INR. */
const indianOrganization = { ...organization, currency: 'INR' as const };
const plan = {
  id: 2,
  public_id: 'plan_public',
  prices: buildTestPlanPrices({ priceMonthly: '10.00', priceYearly: '100.00' }),
};
/** The plan a change-plan moves away from — cheaper, so moving to {@link plan} is a move up (BL15). */
const previousPlan = {
  ...plan,
  id: 1,
  prices: buildTestPlanPrices({ priceMonthly: '5.00', priceYearly: '50.00' }),
};

/** `base` with these Stripe prices on its USD monthly and yearly rows (none when left out). */
function withStripePrices({
  base,
  monthly = null,
  yearly = null,
}: {
  base: typeof plan;
  monthly?: string | null;
  yearly?: string | null;
}): typeof plan {
  return {
    ...base,
    prices: base.prices.map((price) => ({
      ...price,
      stripe_price_id: price.billing_cycle === 'MONTHLY' ? monthly : yearly,
    })),
  };
}
const subscriptionRow = {
  id: 3,
  public_id: 'sub_public',
  organization_id: 1,
  plan_id: 1,
  billing_cycle: 'MONTHLY',
  status: 'ACTIVE',
  current_period_start: new Date('2026-05-01'),
  current_period_end: new Date('2026-06-01'),
  provider_subscription_id: null,
};

const scope = PRINCIPAL_SCOPE.REQUEST({
  userPublicId: 'user_public',
  organizationPublicId: 'org_public',
}) as OrganizationPrincipalDatabaseScope;

describe('SubscriptionService', () => {
  const organizationService = {
    requireOrganizationByPublicId: vi.fn().mockResolvedValue(organization),
    resolveUserInternalIdByPublicId: vi.fn().mockResolvedValue(10),
    updateStripeCustomerIdForOrganization: vi.fn(),
  } as unknown as OrganizationService;

  const planService = {
    requirePlanRecordByPublicId: vi.fn().mockResolvedValue(plan),
    requireActivePlanByPublicId: vi.fn().mockResolvedValue(plan),
    requirePlanRecordByInternalId: vi.fn().mockResolvedValue(previousPlan),
  } as unknown as PlanService;

  const repository = {
    listByOrganization: vi.fn().mockResolvedValue([subscriptionRow]),
    findActiveByOrganization: vi.fn().mockResolvedValue(null),
    findByPublicId: vi.fn().mockResolvedValue(subscriptionRow),
    create: vi.fn().mockResolvedValue(subscriptionRow),
    update: vi.fn().mockResolvedValue({ ...subscriptionRow, cancel_at_period_end: true }),
    syncFromStripeProviderSubscription: vi.fn(),
    markCanceledByProviderSubscriptionId: vi.fn(),
    // The entitlement read around a change (BL8): no organization row → active with no plan.
    findPlanAccessSubject: vi.fn().mockResolvedValue(null),
  } as unknown as SubscriptionRepository;

  const paymentProvider = new StripePaymentProvider(organizationService);

  const service = new SubscriptionService(
    organizationService,
    planService,
    repository,
    paymentProvider,
  );

  beforeEach(() => {
    vi.clearAllMocks();
    stripeMocks.isStripeConfigured.mockReturnValue(false);
    vi.mocked(repository.findActiveByOrganization).mockResolvedValue(null);
    vi.mocked(repository.findByPublicId).mockResolvedValue(subscriptionRow as never);
    vi.mocked(repository.update).mockResolvedValue(subscriptionRow as never);
  });

  it('list returns subscriptions for organization', async () => {
    const result = await service.list(scope);
    // No seat counters: the rows are the repository's (change-flowdm-no-limits SB3).
    expect(result).toEqual([subscriptionRow]);
    expect(result[0]).not.toHaveProperty('seats_total');
  });

  it('get returns subscription when found', async () => {
    const result = await service.get({ scope, subscription_public_id: 'sub_public' });
    expect(result.public_id).toBe('sub_public');
  });

  it('get throws when subscription missing', async () => {
    vi.mocked(repository.findByPublicId).mockResolvedValue(null);
    await expect(service.get({ scope, subscription_public_id: 'missing' })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it.each([false, true])(
    'rejects Free annual before provider work (Stripe enabled=%s)',
    async (configured) => {
      stripeMocks.isStripeConfigured.mockReturnValue(configured);
      vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValueOnce({
        ...plan,
        prices: [],
      } as never);
      await expect(
        service.create({
          scope,
          body: { plan_id: 'plan_public', billing_cycle: 'yearly' },
          created_by_user_public_id: 'user_public',
        }),
      ).rejects.toMatchObject({ statusCode: 422 });
      expect(stripeMocks.createStripeCustomer).not.toHaveBeenCalled();
      expect(stripeMocks.createStripeSubscription).not.toHaveBeenCalled();
      expect(repository.create).not.toHaveBeenCalled();
    },
  );

  it('rejects a local annual subscription change to monthly-only Free', async () => {
    vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValueOnce({
      ...plan,
      prices: [],
    } as never);
    vi.mocked(repository.findByPublicId).mockResolvedValueOnce({
      ...subscriptionRow,
      billing_cycle: 'YEARLY',
      provider_subscription_id: null,
    } as never);
    await expect(
      service.changePlan({
        scope,
        subscription_public_id: 'sub_public',
        body: { plan_id: 'plan_public' },
      }),
    ).rejects.toMatchObject({ statusCode: 422 });
    expect(stripeMocks.updateStripeSubscription).not.toHaveBeenCalled();
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('create allows re-subscription after cancel when no non-terminal row exists', async () => {
    vi.mocked(repository.findActiveByOrganization).mockResolvedValue(null);
    const result = await service.create({
      scope,
      body: { plan_id: 'plan_public', billing_cycle: 'monthly' },
      created_by_user_public_id: 'user_public',
    });
    expect(repository.findActiveByOrganization).toHaveBeenCalledWith(organization.id);
    expect(repository.create).toHaveBeenCalled();
    // No seat counters on the answer (change-flowdm-no-limits SB3).
    expect(result).toMatchObject(subscriptionRow);
    expect(result).not.toHaveProperty('seats_used');
  });

  it('audit-#B4: create wraps the critical section in a per-organization Redis lock', async () => {
    await service.create({
      scope,
      body: { plan_id: 'plan_public', billing_cycle: 'monthly' },
      created_by_user_public_id: 'user_public',
    });
    expect(redisLockMocks.withRedisLock).toHaveBeenCalledTimes(1);
    const lockOptions = redisLockMocks.withRedisLock.mock.calls[0]![0].options as { key: string };
    expect(lockOptions.key).toBe('billing:subscription:create:org_public');
  });

  it('audit-#B4: create maps lock contention to a retryable 409 without minting a second Stripe sub', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    // Simulate a concurrent create still holding the lock past our wait window.
    redisLockMocks.withRedisLock.mockRejectedValueOnce(
      new redisLockMocks.RedisLockUnavailableError('billing:subscription:create:org_public'),
    );
    await expect(
      service.create({
        scope,
        body: { plan_id: 'plan_public', billing_cycle: 'monthly' },
        created_by_user_public_id: 'user_public',
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    // The critical section never ran, so no Stripe subscription was created for the loser.
    expect(stripeMocks.createStripeSubscription).not.toHaveBeenCalled();
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('create bills a quantity of one whatever the team size — nothing bills per seat (change-flowdm-no-limits SB2, D15)', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValue(
      withStripePrices({ base: plan, monthly: 'price_monthly' }) as never,
    );

    await service.create({
      scope,
      body: { plan_id: 'plan_public', billing_cycle: 'monthly' },
      created_by_user_public_id: 'user_public',
    });

    // No member count is read: the quantity is the constant, never the team's size.
    expect(STRIPE_SUBSCRIPTION_QUANTITY).toBe(1);
    expect(stripeMocks.createStripeSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ quantity: STRIPE_SUBSCRIPTION_QUANTITY }),
    );
  });

  it('a scheduled move down bills the next phase a quantity of one (change-flowdm-no-limits SB2)', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(true);

    await paymentProvider.schedulePriceChangeAtPeriodEnd({
      providerSubscriptionId: 'sub_stripe',
      providerPriceId: 'price_cheaper',
      idempotencyKey: 'idem-move-down',
    });

    expect(stripeMocks.scheduleStripeSubscriptionPriceChange).toHaveBeenCalledExactlyOnceWith({
      subscriptionId: 'sub_stripe',
      priceId: 'price_cheaper',
      quantity: STRIPE_SUBSCRIPTION_QUANTITY,
      idempotencyKey: 'idem-move-down',
    });
  });

  it('create never cancels the Stripe subscription after the row committed', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValue(
      withStripePrices({ base: plan, monthly: 'price_monthly' }) as never,
    );
    const failingAfterCommit = new SubscriptionService(
      organizationService,
      planService,
      repository,
      paymentProvider,
    );
    // The plan-state emit runs after the commit — the one step that fails here.
    vi.spyOn(failingAfterCommit, 'emitPlanStateChanged').mockRejectedValueOnce(
      new Error('plan-state emit failed'),
    );

    // The step fails AFTER the row is committed: the organization has the subscription, so it must
    // not be compensated (cancelled) at Stripe.
    await expect(
      failingAfterCommit.create({
        scope,
        body: { plan_id: 'plan_public', billing_cycle: 'monthly' },
        created_by_user_public_id: 'user_public',
      }),
    ).rejects.toThrow('plan-state emit failed');
    expect(stripeMocks.cancelStripeSubscription).not.toHaveBeenCalled();
  });

  it('create returns the row the webhook already inserted instead of cancelling it', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValue(
      withStripePrices({ base: plan, monthly: 'price_monthly' }) as never,
    );
    vi.mocked(repository.create).mockRejectedValueOnce(
      Object.assign(new Error('duplicate key value violates unique constraint'), {
        code: '23505',
        constraint: 'idx_subscriptions_provider_subscription_id_unique',
      }),
    );
    const findByProviderSubscriptionId = vi.fn().mockResolvedValue(subscriptionRow);
    (
      repository as unknown as { findByProviderSubscriptionId: unknown }
    ).findByProviderSubscriptionId = findByProviderSubscriptionId;

    const result = await service.create({
      scope,
      body: { plan_id: 'plan_public', billing_cycle: 'monthly' },
      created_by_user_public_id: 'user_public',
    });

    expect(findByProviderSubscriptionId).toHaveBeenCalledWith('sub_stripe');
    expect(result.public_id).toBe(subscriptionRow.public_id);
    expect(stripeMocks.cancelStripeSubscription).not.toHaveBeenCalled();
  });

  it('changePlan runs one at a time per subscription and maps contention to a retryable 409', async () => {
    await service.changePlan({
      scope,
      subscription_public_id: 'sub_public',
      body: { plan_id: 'plan_public' },
    });
    const lockOptions = redisLockMocks.withRedisLock.mock.calls.at(-1)![0].options as {
      key: string;
    };
    expect(lockOptions.key).toBe('billing:subscription:change-plan:sub_public');

    redisLockMocks.withRedisLock.mockRejectedValueOnce(
      new redisLockMocks.RedisLockUnavailableError('billing:subscription:change-plan:sub_public'),
    );
    await expect(
      service.changePlan({
        scope,
        subscription_public_id: 'sub_public',
        body: { plan_id: 'plan_public' },
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('changePlan never writes the billing period back (the webhook owns it)', async () => {
    await service.changePlan({
      scope,
      subscription_public_id: 'sub_public',
      body: { plan_id: 'plan_public' },
    });
    const updatePayload = vi.mocked(repository.update).mock.calls.at(-1)![2] as Record<
      string,
      unknown
    >;
    expect(updatePayload).not.toHaveProperty('current_period_start');
    expect(updatePayload).not.toHaveProperty('current_period_end');
  });

  it('create rejects with ConflictError before Stripe when an active subscription exists', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    vi.mocked(repository.findActiveByOrganization).mockResolvedValue(subscriptionRow as never);
    await expect(
      service.create({
        scope,
        body: { plan_id: 'plan_public', billing_cycle: 'monthly' },
        created_by_user_public_id: 'user_public',
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(stripeMocks.createStripeSubscription).not.toHaveBeenCalled();
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('create maps a unique_violation to ConflictError and compensates Stripe', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValue(
      withStripePrices({ base: plan, monthly: 'price_monthly' }) as never,
    );
    vi.mocked(repository.create).mockRejectedValueOnce(
      Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' }),
    );

    await expect(
      service.create({
        scope,
        body: { plan_id: 'plan_public', billing_cycle: 'monthly' },
        created_by_user_public_id: 'user_public',
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    expect(stripeMocks.cancelStripeSubscription).toHaveBeenCalledWith({
      subscriptionId: 'sub_stripe',
      cancelAtPeriodEnd: false,
    });
  });

  it('create persists local subscription without Stripe', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(false);
    const result = await service.create({
      scope,
      body: { plan_id: 'plan_public', billing_cycle: 'monthly' },
      created_by_user_public_id: 'user_public',
    });
    expect(repository.create).toHaveBeenCalled();
    // No seat counters on the answer (change-flowdm-no-limits SB3).
    expect(result).toMatchObject(subscriptionRow);
    expect(result).not.toHaveProperty('seats_used');
    // A subscription made without Stripe starts ACTIVE, never TRIALING — there is no payment to be
    // pending on and no trial (change-flowdm-no-limits SB7, D20); the status is always set.
    const createPayload = vi.mocked(repository.create).mock.calls[0]![0] as unknown as Record<
      string,
      unknown
    >;
    expect(createPayload.status).toBe('ACTIVE');
    expect(createPayload).not.toHaveProperty('trial_end');
  });

  it.each([true, false])(
    'create ignores is_trial %s: a paid subscription, no Stripe trial, no trial end (SB5, D13)',
    async (isTrial) => {
      stripeMocks.isStripeConfigured.mockReturnValue(true);
      vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValueOnce(
        withStripePrices({ base: plan, monthly: 'price_monthly' }) as never,
      );

      await service.create({
        scope,
        body: { plan_id: 'plan_public', billing_cycle: 'monthly', is_trial: isTrial },
        created_by_user_public_id: 'user_public',
        idempotencyKey: 'client-key-0000000000',
      });

      const stripeInput = stripeMocks.createStripeSubscription.mock.calls[0]![0] as Record<
        string,
        unknown
      >;
      expect(Object.keys(stripeInput).filter((key) => key.startsWith('trial'))).toEqual([]);
      expect(stripeInput.idempotencyKey).toBe('sub-create:org_public:client-key-0000000000');
      const createPayload = vi.mocked(repository.create).mock.calls[0]![0] as unknown as Record<
        string,
        unknown
      >;
      expect(createPayload.status).toBe('INCOMPLETE');
      expect(createPayload).not.toHaveProperty('trial_end');
    },
  );

  it('create persists status INCOMPLETE when Stripe backs the subscription (audit-#2)', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValue(
      withStripePrices({ base: plan, monthly: 'price_monthly' }) as never,
    );

    await service.create({
      scope,
      body: { plan_id: 'plan_public', billing_cycle: 'monthly' },
      created_by_user_public_id: 'user_public',
    });

    const createPayload = vi.mocked(repository.create).mock.calls[0]![0] as unknown as Record<
      string,
      unknown
    >;
    // The Stripe subscription is `incomplete` (default_incomplete) with no payment
    // yet, so the local row must NOT over-report as the entitled TRIALING state.
    expect(createPayload.status).toBe('INCOMPLETE');
    expect(createPayload.provider_subscription_id).toBe('sub_stripe');
  });

  it.each([
    'active',
    'trialing',
    'incomplete',
    'past_due',
    'unpaid',
    'canceled',
    'incomplete_expired',
    'paused',
  ])(
    'create persists authoritative initial %s state without granting an unpaid subscription entitlement',
    async (status) => {
      stripeMocks.isStripeConfigured.mockReturnValue(true);
      stripeMocks.createStripeSubscription.mockResolvedValueOnce({ id: 'sub_stripe', status });
      vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValueOnce(
        withStripePrices({ base: plan, monthly: 'price_monthly' }) as never,
      );
      await service.create({
        scope,
        body: { plan_id: 'plan_public', billing_cycle: 'monthly' },
        created_by_user_public_id: 'user_public',
      });
      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          status: status.toUpperCase(),
          provider_subscription_id: 'sub_stripe',
        }),
      );
    },
  );

  it.each(['monthly', 'yearly'] as const)(
    'create rejects missing %s provider price without local or provider mutations',
    async (billingCycle) => {
      stripeMocks.isStripeConfigured.mockReturnValue(true);
      vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValueOnce(plan as never);
      await expect(
        service.create({
          scope,
          body: { plan_id: 'plan_public', billing_cycle: billingCycle },
          created_by_user_public_id: 'user_public',
        }),
      ).rejects.toMatchObject({
        statusCode: 422,
        message: 'errors:planNotAvailableForBillingCycle',
      });
      expect(stripeMocks.createStripeCustomer).not.toHaveBeenCalled();
      expect(stripeMocks.createStripeSubscription).not.toHaveBeenCalled();
      expect(organizationService.updateStripeCustomerIdForOrganization).not.toHaveBeenCalled();
      expect(repository.create).not.toHaveBeenCalled();
    },
  );

  it('changePlan updates plan on subscription', async () => {
    await service.changePlan({
      scope,
      subscription_public_id: 'sub_public',
      body: { plan_id: 'plan_public' },
    });
    expect(repository.update).toHaveBeenCalled();
  });

  it('cancel marks subscription to cancel at period end', async () => {
    await service.cancel({ scope, subscription_public_id: 'sub_public' });
    expect(repository.update).toHaveBeenCalledWith(
      'sub_public',
      1,
      expect.objectContaining({ cancel_at_period_end: true }),
    );
  });

  it('resume clears cancel_at_period_end but does NOT force status=ACTIVE (sec-B4)', async () => {
    await service.resume({ scope, subscription_public_id: 'sub_public' });
    expect(repository.update).toHaveBeenCalledWith(
      'sub_public',
      1,
      expect.objectContaining({ cancel_at_period_end: false }),
    );
    // sec-B4: status is no longer force-written; the upcoming Stripe webhook reconciles it.
    const updatePayload = vi.mocked(repository.update).mock.calls[0]![2];
    expect(updatePayload.status).toBeUndefined();
    // sec-B3: HTTP mutations stamp the watermark so a stale Stripe event cannot regress.
    expect(updatePayload.last_stripe_event_created_at).toBeInstanceOf(Date);
  });

  it('create uses Stripe when configured and plan has price id', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValue(
      withStripePrices({ base: plan, monthly: 'price_monthly' }) as never,
    );

    await service.create({
      scope,
      body: { plan_id: 'plan_public', billing_cycle: 'monthly' },
      created_by_user_public_id: 'user_public',
    });

    expect(stripeMocks.createStripeCustomer).toHaveBeenCalled();
    expect(stripeMocks.createStripeSubscription).toHaveBeenCalled();
    expect(organizationService.updateStripeCustomerIdForOrganization).toHaveBeenCalled();
  });

  it('create forwards the request idempotency key to Stripe and uses a deterministic customer-create key', async () => {
    // Money-path regression (C1): the X-Idempotency-Key threaded controller -> service ->
    // provider must land on Stripe's subscription-create. A dropped key lets a retry or a
    // double-click that crosses the in-flight window mint a SECOND paid subscription.
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValue(
      withStripePrices({ base: plan, monthly: 'price_monthly' }) as never,
    );

    await service.create({
      scope,
      body: { plan_id: 'plan_public', billing_cycle: 'monthly' },
      created_by_user_public_id: 'user_public',
      idempotencyKey: 'idem-create-key',
    });

    // audit #3: the client key is namespaced by operation + organization before reaching Stripe's
    // account-global idempotency space (no cross-tenant key collision).
    expect(stripeMocks.createStripeSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: 'sub-create:org_public:idem-create-key' }),
    );
    // The customer-create uses a deterministic per-organization key (`customer-create:<organization>`) so a
    // retried create after a crash returns the same Stripe customer instead of minting a
    // duplicate (organization has no stripe_customer_id in this fixture).
    expect(stripeMocks.createStripeCustomer).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: 'customer-create:org_public' }),
    );
  });

  it('changePlan forwards the request idempotency key to the Stripe price update', async () => {
    // Money-path regression (C4): updateStripeSubscription is a non-atomic retrieve-then-update;
    // a retried change-plan WITHOUT the forwarded key can double-apply the proration. The key
    // must reach the Stripe price swap's options.
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    vi.mocked(repository.findByPublicId).mockResolvedValue({
      ...subscriptionRow,
      provider_subscription_id: 'sub_stripe',
    } as never);
    vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValue(
      withStripePrices({ base: plan, monthly: 'price_monthly' }) as never,
    );

    await service.changePlan({
      scope,
      subscription_public_id: 'sub_public',
      body: { plan_id: 'plan_public' },
      idempotencyKey: 'idem-change-key',
    });

    // audit #3: namespaced by operation + organization before reaching Stripe's account-global key space.
    expect(stripeMocks.updateStripeSubscription).toHaveBeenCalledWith({
      subscriptionId: 'sub_stripe',
      options: expect.objectContaining({
        idempotencyKey: 'sub-change-plan:org_public:idem-change-key',
      }),
    });
  });

  it('cancel calls Stripe when provider subscription id exists', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    vi.mocked(repository.findByPublicId).mockResolvedValue({
      ...subscriptionRow,
      provider_subscription_id: 'sub_stripe',
    } as never);

    await service.cancel({ scope, subscription_public_id: 'sub_public' });
    expect(stripeMocks.cancelStripeSubscription).toHaveBeenCalledWith({
      subscriptionId: 'sub_stripe',
      cancelAtPeriodEnd: true,
      options: undefined,
    });
  });

  it('resume calls Stripe when provider subscription id exists', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    vi.mocked(repository.findByPublicId).mockResolvedValue({
      ...subscriptionRow,
      provider_subscription_id: 'sub_stripe',
    } as never);

    await service.resume({ scope, subscription_public_id: 'sub_public' });
    expect(stripeMocks.resumeStripeSubscription).toHaveBeenCalledWith({
      subscriptionId: 'sub_stripe',
      options: undefined,
    });
  });

  it('changePlan updates Stripe subscription when configured', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    vi.mocked(repository.findByPublicId).mockResolvedValue({
      ...subscriptionRow,
      provider_subscription_id: 'sub_stripe',
    } as never);
    vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValue(
      withStripePrices({ base: plan, monthly: 'price_monthly' }) as never,
    );

    await service.changePlan({
      scope,
      subscription_public_id: 'sub_public',
      body: { plan_id: 'plan_public' },
    });
    expect(stripeMocks.updateStripeSubscription).toHaveBeenCalled();
  });

  it('create compensates Stripe subscription when local create fails', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValue(
      withStripePrices({ base: plan, monthly: 'price_monthly' }) as never,
    );
    vi.mocked(repository.create).mockRejectedValueOnce(new Error('database unavailable'));

    await expect(
      service.create({
        scope,
        body: { plan_id: 'plan_public', billing_cycle: 'monthly' },
        created_by_user_public_id: 'user_public',
      }),
    ).rejects.toThrow('database unavailable');

    expect(stripeMocks.cancelStripeSubscription).toHaveBeenCalledWith({
      subscriptionId: 'sub_stripe',
      cancelAtPeriodEnd: false,
    });
  });

  it('changePlan reverts Stripe price when local update fails after Stripe update', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    vi.mocked(repository.findByPublicId).mockResolvedValue({
      ...subscriptionRow,
      provider_subscription_id: 'sub_stripe',
      billing_cycle: 'MONTHLY',
    } as never);
    vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValue(
      withStripePrices({ base: plan, monthly: 'price_new' }) as never,
    );
    vi.mocked(planService.requirePlanRecordByInternalId).mockResolvedValue(
      withStripePrices({ base: previousPlan, monthly: 'price_old' }) as never,
    );
    vi.mocked(repository.update).mockResolvedValueOnce(null);

    await expect(
      service.changePlan({
        scope,
        subscription_public_id: 'sub_public',
        body: { plan_id: 'plan_public' },
      }),
    ).rejects.toBeInstanceOf(NotFoundError);

    expect(stripeMocks.updateStripeSubscription).toHaveBeenCalledTimes(2);
    expect(stripeMocks.updateStripeSubscription).toHaveBeenLastCalledWith({
      subscriptionId: 'sub_stripe',
      options: {
        priceId: 'price_old',
      },
    });
  });

  it('create fails closed when Stripe create fails — no local subscription committed', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValue(
      withStripePrices({ base: plan, monthly: 'price_monthly' }) as never,
    );
    stripeMocks.createStripeSubscription.mockRejectedValueOnce(stripeOutage('stripe down'));

    await expect(
      service.create({
        scope,
        body: { plan_id: 'plan_public', billing_cycle: 'monthly' },
        created_by_user_public_id: 'user_public',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableError);
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('syncFromStripeProviderSubscription and markCanceled delegate to repository', async () => {
    const eventDate = new Date();
    await service.syncFromStripeProviderSubscription({
      provider_subscription_id: 'sub_stripe',
      data: { status: 'ACTIVE' },
      stripe_event_created_at: eventDate,
    });
    await service.markCanceledByStripeProviderSubscriptionId({
      provider_subscription_id: 'sub_stripe',
      stripe_event_created_at: eventDate,
    });
    expect(repository.syncFromStripeProviderSubscription).toHaveBeenCalled();
    expect(repository.markCanceledByProviderSubscriptionId).toHaveBeenCalled();
  });

  it('cancel and resume fail closed when Stripe calls fail — local state unchanged', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    vi.mocked(repository.findByPublicId).mockResolvedValue({
      ...subscriptionRow,
      provider_subscription_id: 'sub_stripe',
    } as never);
    stripeMocks.cancelStripeSubscription.mockRejectedValueOnce(
      stripeOutage('stripe cancel failed'),
    );
    stripeMocks.resumeStripeSubscription.mockRejectedValueOnce(
      stripeOutage('stripe resume failed'),
    );

    await expect(
      service.cancel({ scope, subscription_public_id: 'sub_public' }),
    ).rejects.toBeInstanceOf(ServiceUnavailableError);
    await expect(
      service.resume({ scope, subscription_public_id: 'sub_public' }),
    ).rejects.toBeInstanceOf(ServiceUnavailableError);
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('changePlan throws when subscription is missing', async () => {
    vi.mocked(repository.findByPublicId).mockResolvedValue(null);
    await expect(
      service.changePlan({
        scope,
        subscription_public_id: 'sub_public',
        body: { plan_id: 'plan_public' },
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('changePlan throws when update returns no row', async () => {
    vi.mocked(repository.update).mockResolvedValue(null);
    await expect(
      service.changePlan({
        scope,
        subscription_public_id: 'sub_public',
        body: { plan_id: 'plan_public' },
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('cancel and resume throw when subscription is missing or update fails', async () => {
    vi.mocked(repository.findByPublicId).mockResolvedValue(null);
    await expect(
      service.cancel({ scope, subscription_public_id: 'sub_public' }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      service.resume({ scope, subscription_public_id: 'sub_public' }),
    ).rejects.toBeInstanceOf(NotFoundError);

    vi.mocked(repository.findByPublicId).mockResolvedValue(subscriptionRow as never);
    vi.mocked(repository.update).mockResolvedValue(null);
    await expect(
      service.cancel({ scope, subscription_public_id: 'sub_public' }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      service.resume({ scope, subscription_public_id: 'sub_public' }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('create reuses existing Stripe customer and supports yearly price', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    vi.mocked(organizationService.requireOrganizationByPublicId).mockResolvedValue({
      ...organization,
      stripe_customer_id: 'cus_existing',
    } as never);
    vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValue(
      withStripePrices({ base: plan, yearly: 'price_yearly' }) as never,
    );

    await service.create({
      scope,
      body: { plan_id: 'plan_public', billing_cycle: 'yearly' },
      created_by_user_public_id: 'user_public',
    });

    expect(stripeMocks.createStripeCustomer).not.toHaveBeenCalled();
    expect(stripeMocks.createStripeSubscription).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: 'cus_existing',
        priceId: 'price_yearly',
      }),
    );
  });

  describe('the workspace currency picks the price (change-billing-and-team SB1, K2)', () => {
    /** {@link plan} priced in USD and INR, each interval with its own Stripe price. */
    const planInBothCurrencies = {
      ...plan,
      prices: [
        ...buildTestPlanPrices({
          priceMonthly: '10.00',
          priceYearly: '100.00',
          stripePriceMonthlyId: 'price_usd_monthly',
          stripePriceYearlyId: 'price_usd_yearly',
        }),
        ...buildTestPlanPrices({
          currency: 'INR',
          priceMonthly: '850.00',
          priceYearly: '8500.00',
          stripePriceMonthlyId: 'price_inr_monthly',
          stripePriceYearlyId: 'price_inr_yearly',
        }),
      ],
    };

    it.each([
      { workspace: organization, cycle: 'monthly', priceId: 'price_usd_monthly' },
      { workspace: organization, cycle: 'yearly', priceId: 'price_usd_yearly' },
      { workspace: indianOrganization, cycle: 'monthly', priceId: 'price_inr_monthly' },
      { workspace: indianOrganization, cycle: 'yearly', priceId: 'price_inr_yearly' },
    ])(
      'create charges a $workspace.currency workspace the $cycle $workspace.currency price',
      async ({ workspace, cycle, priceId }) => {
        stripeMocks.isStripeConfigured.mockReturnValue(true);
        vi.mocked(organizationService.requireOrganizationByPublicId).mockResolvedValueOnce(
          workspace as never,
        );
        vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValueOnce(
          planInBothCurrencies as never,
        );

        await service.create({
          scope,
          body: { plan_id: 'plan_public', billing_cycle: cycle },
          created_by_user_public_id: 'user_public',
        });

        expect(stripeMocks.createStripeSubscription).toHaveBeenCalledWith(
          expect.objectContaining({ priceId }),
        );
      },
    );

    it('create refuses an INR workspace 422 when the plan has no INR provider price — never the USD one', async () => {
      stripeMocks.isStripeConfigured.mockReturnValue(true);
      vi.mocked(organizationService.requireOrganizationByPublicId).mockResolvedValueOnce(
        indianOrganization as never,
      );
      // Priced in INR (D2) but no Stripe price for it yet; the USD row has one.
      vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValueOnce({
        ...plan,
        prices: [
          ...buildTestPlanPrices({ priceMonthly: '10.00', stripePriceMonthlyId: 'price_usd' }),
          ...buildTestPlanPrices({ currency: 'INR', priceMonthly: '850.00' }),
        ],
      } as never);

      await expect(
        service.create({
          scope,
          body: { plan_id: 'plan_public', billing_cycle: 'monthly' },
          created_by_user_public_id: 'user_public',
        }),
      ).rejects.toMatchObject({
        statusCode: 422,
        message: 'errors:planNotAvailableForBillingCycle',
      });
      expect(stripeMocks.createStripeCustomer).not.toHaveBeenCalled();
      expect(stripeMocks.createStripeSubscription).not.toHaveBeenCalled();
      expect(repository.create).not.toHaveBeenCalled();
    });

    it('changePlan swaps an INR workspace to the target plan INR price', async () => {
      stripeMocks.isStripeConfigured.mockReturnValue(true);
      vi.mocked(organizationService.requireOrganizationByPublicId).mockResolvedValueOnce(
        indianOrganization as never,
      );
      vi.mocked(repository.findByPublicId).mockResolvedValue({
        ...subscriptionRow,
        provider_subscription_id: 'sub_stripe',
      } as never);
      vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValueOnce(
        planInBothCurrencies as never,
      );
      // The current plan, cheaper in INR too: the change is a move up, so the price swaps now.
      vi.mocked(planService.requirePlanRecordByInternalId).mockResolvedValueOnce({
        ...previousPlan,
        prices: [
          ...previousPlan.prices,
          ...buildTestPlanPrices({ currency: 'INR', priceMonthly: '400.00' }),
        ],
      } as never);

      await service.changePlan({
        scope,
        subscription_public_id: 'sub_public',
        body: { plan_id: 'plan_public' },
      });

      expect(stripeMocks.updateStripeSubscription).toHaveBeenCalledWith({
        subscriptionId: 'sub_stripe',
        options: expect.objectContaining({ priceId: 'price_inr_monthly' }),
      });
    });
  });

  describe('the interval switch and its preview (change-billing-and-team SB2, SB3, D7–D9)', () => {
    /** {@link plan} with a Stripe price on both USD intervals. */
    const pricedPlan = withStripePrices({
      base: plan,
      monthly: 'price_monthly',
      yearly: 'price_yearly',
    });
    /** A Stripe-backed row already on {@link pricedPlan}. */
    const rowOnPlan = ({
      billingCycle,
      extra = {},
    }: {
      billingCycle: 'MONTHLY' | 'YEARLY';
      extra?: Record<string, unknown>;
    }) => ({
      ...subscriptionRow,
      plan_id: pricedPlan.id,
      billing_cycle: billingCycle,
      provider_subscription_id: 'sub_stripe',
      ...extra,
    });
    const lastUpdatePayload = () =>
      vi.mocked(repository.update).mock.calls.at(-1)![2] as Record<string, unknown>;

    beforeEach(() => {
      stripeMocks.isStripeConfigured.mockReturnValue(true);
      vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValue(pricedPlan as never);
      vi.mocked(planService.requirePlanRecordByInternalId).mockResolvedValue(pricedPlan as never);
    });

    afterEach(() => {
      vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValue(plan as never);
      vi.mocked(planService.requirePlanRecordByInternalId).mockResolvedValue(previousPlan as never);
    });

    it('monthly → yearly on the same plan swaps to the yearly price now, with the forwarded key, and writes the interval (AC-5)', async () => {
      vi.mocked(repository.findByPublicId).mockResolvedValue(
        rowOnPlan({ billingCycle: 'MONTHLY' }) as never,
      );

      await service.changePlan({
        scope,
        subscription_public_id: 'sub_public',
        body: { plan_id: 'plan_public', billing_cycle: 'yearly' },
        idempotencyKey: 'idem-yearly',
      });

      expect(stripeMocks.updateStripeSubscription).toHaveBeenCalledWith({
        subscriptionId: 'sub_stripe',
        options: expect.objectContaining({
          priceId: 'price_yearly',
          idempotencyKey: 'sub-change-plan:org_public:idem-yearly',
        }),
      });
      expect(stripeMocks.scheduleStripeSubscriptionPriceChange).not.toHaveBeenCalled();
      expect(lastUpdatePayload()).toMatchObject({
        plan_id: pricedPlan.id,
        billing_cycle: 'YEARLY',
        scheduled_plan_id: null,
        scheduled_billing_cycle: null,
      });
    });

    it('yearly → monthly schedules the monthly price at the period end and records the plan and interval (AC-6)', async () => {
      vi.mocked(repository.findByPublicId).mockResolvedValue(
        rowOnPlan({ billingCycle: 'YEARLY' }) as never,
      );

      await service.changePlan({
        scope,
        subscription_public_id: 'sub_public',
        body: { plan_id: 'plan_public', billing_cycle: 'monthly' },
        idempotencyKey: 'idem-monthly',
      });

      expect(stripeMocks.updateStripeSubscription).not.toHaveBeenCalled();
      expect(stripeMocks.scheduleStripeSubscriptionPriceChange).toHaveBeenCalledExactlyOnceWith({
        subscriptionId: 'sub_stripe',
        priceId: 'price_monthly',
        quantity: STRIPE_SUBSCRIPTION_QUANTITY,
        idempotencyKey: 'sub-move-down:org_public:idem-monthly',
      });
      expect(lastUpdatePayload()).toMatchObject({
        scheduled_plan_id: pricedPlan.id,
        scheduled_billing_cycle: 'MONTHLY',
        scheduled_change_at: subscriptionRow.current_period_end,
      });
      // The paid year runs on: neither the plan nor the interval moves now.
      expect(lastUpdatePayload()).not.toHaveProperty('billing_cycle');
      expect(lastUpdatePayload()).not.toHaveProperty('plan_id');
    });

    it('the current plan and interval again takes the scheduled change back (AC-7, D8)', async () => {
      vi.mocked(repository.findByPublicId).mockResolvedValue(
        rowOnPlan({
          billingCycle: 'YEARLY',
          extra: {
            scheduled_plan_id: pricedPlan.id,
            scheduled_billing_cycle: 'MONTHLY',
            scheduled_change_at: subscriptionRow.current_period_end,
          },
        }) as never,
      );

      await service.changePlan({
        scope,
        subscription_public_id: 'sub_public',
        body: { plan_id: 'plan_public', billing_cycle: 'yearly' },
      });

      expect(stripeMocks.releaseStripeSubscriptionSchedule).toHaveBeenCalledOnce();
      expect(stripeMocks.updateStripeSubscription).not.toHaveBeenCalled();
      expect(stripeMocks.scheduleStripeSubscriptionPriceChange).not.toHaveBeenCalled();
      expect(lastUpdatePayload()).toMatchObject({
        scheduled_plan_id: null,
        scheduled_billing_cycle: null,
        scheduled_change_at: null,
      });
    });

    it('an INR workspace switches to the INR yearly price', async () => {
      vi.mocked(organizationService.requireOrganizationByPublicId).mockResolvedValueOnce(
        indianOrganization as never,
      );
      const inrPlan = {
        ...plan,
        prices: buildTestPlanPrices({
          currency: 'INR',
          priceMonthly: '2499.00',
          priceYearly: '23988.00',
          stripePriceMonthlyId: 'price_inr_monthly',
          stripePriceYearlyId: 'price_inr_yearly',
        }),
      };
      vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValueOnce(inrPlan as never);
      vi.mocked(planService.requirePlanRecordByInternalId).mockResolvedValueOnce(inrPlan as never);
      vi.mocked(repository.findByPublicId).mockResolvedValue(
        rowOnPlan({ billingCycle: 'MONTHLY' }) as never,
      );

      await service.changePlan({
        scope,
        subscription_public_id: 'sub_public',
        body: { plan_id: 'plan_public', billing_cycle: 'yearly' },
      });

      expect(stripeMocks.updateStripeSubscription).toHaveBeenCalledWith({
        subscriptionId: 'sub_stripe',
        options: expect.objectContaining({ priceId: 'price_inr_yearly' }),
      });
    });

    it('refuses 422 plan_not_available_for_billing_cycle when the target has no price for the interval — before Stripe', async () => {
      vi.mocked(repository.findByPublicId).mockResolvedValue(
        rowOnPlan({ billingCycle: 'MONTHLY' }) as never,
      );
      // Free: monthly only.
      vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValueOnce({
        ...plan,
        prices: [],
      } as never);

      await expect(
        service.changePlan({
          scope,
          subscription_public_id: 'sub_public',
          body: { plan_id: 'plan_public', billing_cycle: 'yearly' },
        }),
      ).rejects.toMatchObject({
        statusCode: 422,
        message: 'errors:planNotAvailableForBillingCycle',
        reason: 'plan_not_available_for_billing_cycle',
      });
      expect(stripeMocks.updateStripeSubscription).not.toHaveBeenCalled();
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('the preview of monthly → yearly asks Stripe for the invoice it makes now and changes nothing (AC-8)', async () => {
      vi.mocked(repository.findByPublicId).mockResolvedValue(
        rowOnPlan({ billingCycle: 'MONTHLY' }) as never,
      );

      const preview = await service.previewChangePlan({
        scope,
        subscription_public_id: 'sub_public',
        query: { plan_id: 'plan_public', billing_cycle: 'yearly' },
      });

      expect(stripeMocks.previewStripeSubscriptionPriceChange).toHaveBeenCalledExactlyOnceWith({
        subscriptionId: 'sub_stripe',
        priceId: 'price_yearly',
      });
      expect(preview).toMatchObject({
        planPublicId: 'plan_public',
        billingCycle: 'yearly',
        currency: 'USD',
        direction: 'up',
        takesEffect: 'now',
        amountDueNowInMinorUnits: 2216300,
        recurringAmount: '100.00',
      });
      expect(redisLockMocks.withRedisLock).not.toHaveBeenCalled();
      expect(stripeMocks.updateStripeSubscription).not.toHaveBeenCalled();
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('the preview of yearly → monthly is down at the period end, charges nothing now and asks Stripe nothing', async () => {
      vi.mocked(repository.findByPublicId).mockResolvedValue(
        rowOnPlan({ billingCycle: 'YEARLY' }) as never,
      );

      const preview = await service.previewChangePlan({
        scope,
        subscription_public_id: 'sub_public',
        query: { plan_id: 'plan_public', billing_cycle: 'monthly' },
      });

      expect(preview).toMatchObject({
        billingCycle: 'monthly',
        direction: 'down',
        takesEffect: 'period_end',
        takesEffectAt: subscriptionRow.current_period_end,
        amountDueNowInMinorUnits: 0,
        recurringAmount: '10.00',
      });
      expect(stripeMocks.previewStripeSubscriptionPriceChange).not.toHaveBeenCalled();
    });

    it('the preview of a move up on the same interval charges nothing now — the difference goes on the next invoice (D7)', async () => {
      vi.mocked(repository.findByPublicId).mockResolvedValue({
        ...rowOnPlan({ billingCycle: 'MONTHLY' }),
        plan_id: previousPlan.id,
      } as never);
      vi.mocked(planService.requirePlanRecordByInternalId).mockResolvedValueOnce(
        previousPlan as never,
      );

      const preview = await service.previewChangePlan({
        scope,
        subscription_public_id: 'sub_public',
        query: { plan_id: 'plan_public' },
      });

      expect(preview).toMatchObject({
        billingCycle: 'monthly',
        direction: 'up',
        takesEffect: 'now',
        amountDueNowInMinorUnits: 0,
        recurringAmount: '10.00',
      });
      expect(stripeMocks.previewStripeSubscriptionPriceChange).not.toHaveBeenCalled();
    });

    it('the preview of the current plan and interval is a release that charges nothing', async () => {
      vi.mocked(repository.findByPublicId).mockResolvedValue(
        rowOnPlan({ billingCycle: 'YEARLY' }) as never,
      );

      const preview = await service.previewChangePlan({
        scope,
        subscription_public_id: 'sub_public',
        query: { plan_id: 'plan_public' },
      });

      expect(preview).toMatchObject({
        billingCycle: 'yearly',
        direction: 'release',
        takesEffect: 'now',
        amountDueNowInMinorUnits: 0,
        recurringAmount: '100.00',
      });
    });

    it('the preview prices an INR workspace in INR', async () => {
      vi.mocked(organizationService.requireOrganizationByPublicId).mockResolvedValueOnce(
        indianOrganization as never,
      );
      const inrPlan = {
        ...plan,
        prices: buildTestPlanPrices({
          currency: 'INR',
          priceMonthly: '2499.00',
          priceYearly: '23988.00',
          stripePriceMonthlyId: 'price_inr_monthly',
          stripePriceYearlyId: 'price_inr_yearly',
        }),
      };
      vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValueOnce(inrPlan as never);
      vi.mocked(planService.requirePlanRecordByInternalId).mockResolvedValueOnce(inrPlan as never);
      vi.mocked(repository.findByPublicId).mockResolvedValue(
        rowOnPlan({ billingCycle: 'MONTHLY' }) as never,
      );

      const preview = await service.previewChangePlan({
        scope,
        subscription_public_id: 'sub_public',
        query: { plan_id: 'plan_public', billing_cycle: 'yearly' },
      });

      expect(stripeMocks.previewStripeSubscriptionPriceChange).toHaveBeenCalledWith({
        subscriptionId: 'sub_stripe',
        priceId: 'price_inr_yearly',
      });
      expect(preview).toMatchObject({ currency: 'INR', recurringAmount: '23988.00' });
    });

    it('the preview refuses what change-plan refuses: no price for the interval (422) and a missing subscription (404)', async () => {
      vi.mocked(repository.findByPublicId).mockResolvedValue(
        rowOnPlan({ billingCycle: 'MONTHLY' }) as never,
      );
      vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValueOnce({
        ...plan,
        prices: [],
      } as never);
      await expect(
        service.previewChangePlan({
          scope,
          subscription_public_id: 'sub_public',
          query: { plan_id: 'plan_public', billing_cycle: 'yearly' },
        }),
      ).rejects.toMatchObject({ statusCode: 422, reason: 'plan_not_available_for_billing_cycle' });

      vi.mocked(repository.findByPublicId).mockResolvedValueOnce(null);
      await expect(
        service.previewChangePlan({
          scope,
          subscription_public_id: 'missing',
          query: { plan_id: 'plan_public' },
        }),
      ).rejects.toBeInstanceOf(NotFoundError);
      expect(stripeMocks.previewStripeSubscriptionPriceChange).not.toHaveBeenCalled();
    });

    it('a Stripe outage during the preview is a 503', async () => {
      vi.mocked(repository.findByPublicId).mockResolvedValue(
        rowOnPlan({ billingCycle: 'MONTHLY' }) as never,
      );
      stripeMocks.previewStripeSubscriptionPriceChange.mockRejectedValueOnce(
        stripeOutage('stripe preview failed'),
      );

      await expect(
        service.previewChangePlan({
          scope,
          subscription_public_id: 'sub_public',
          query: { plan_id: 'plan_public', billing_cycle: 'yearly' },
        }),
      ).rejects.toBeInstanceOf(ServiceUnavailableError);
    });
  });

  it('create rejects a configured Stripe plan without a price id as 422, before any mutation', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValue(
      withStripePrices({ base: plan }) as never,
    );

    await expect(
      service.create({
        scope,
        body: { plan_id: 'plan_public', billing_cycle: 'monthly' },
        created_by_user_public_id: 'user_public',
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      message: 'errors:planNotAvailableForBillingCycle',
    });
    expect(stripeMocks.createStripeCustomer).not.toHaveBeenCalled();
    expect(stripeMocks.createStripeSubscription).not.toHaveBeenCalled();
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('changePlan compensates with yearly Stripe price when billing cycle is yearly', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    vi.mocked(repository.findByPublicId).mockResolvedValue({
      ...subscriptionRow,
      provider_subscription_id: 'sub_stripe',
      billing_cycle: 'YEARLY',
    } as never);
    vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValue(
      withStripePrices({ base: plan, yearly: 'price_new_yearly' }) as never,
    );
    vi.mocked(planService.requirePlanRecordByInternalId).mockResolvedValue(
      withStripePrices({ base: previousPlan, yearly: 'price_old_yearly' }) as never,
    );
    vi.mocked(repository.update).mockRejectedValueOnce(new Error('database unavailable'));

    await expect(
      service.changePlan({
        scope,
        subscription_public_id: 'sub_public',
        body: { plan_id: 'plan_public' },
      }),
    ).rejects.toThrow('database unavailable');

    expect(stripeMocks.updateStripeSubscription).toHaveBeenLastCalledWith({
      subscriptionId: 'sub_stripe',
      options: {
        priceId: 'price_old_yearly',
      },
    });
  });

  it('changePlan does not compensate when previous plan has no Stripe price id', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    vi.mocked(repository.findByPublicId).mockResolvedValue({
      ...subscriptionRow,
      provider_subscription_id: 'sub_stripe',
    } as never);
    vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValue(
      withStripePrices({ base: plan, monthly: 'price_new' }) as never,
    );
    vi.mocked(planService.requirePlanRecordByInternalId).mockResolvedValue(
      withStripePrices({ base: previousPlan }) as never,
    );
    vi.mocked(repository.update).mockRejectedValueOnce(new Error('database unavailable'));

    await expect(
      service.changePlan({
        scope,
        subscription_public_id: 'sub_public',
        body: { plan_id: 'plan_public' },
      }),
    ).rejects.toThrow('database unavailable');

    expect(stripeMocks.updateStripeSubscription).toHaveBeenCalledTimes(1);
  });

  it('create persists without created_by_user_id when user cannot be resolved', async () => {
    vi.mocked(organizationService.resolveUserInternalIdByPublicId).mockResolvedValue(null);
    await service.create({
      scope,
      body: { plan_id: 'plan_public', billing_cycle: 'monthly' },
      created_by_user_public_id: 'missing_user',
    });
    const createPayload = vi.mocked(repository.create).mock.calls[0]![0] as unknown as Record<
      string,
      unknown
    >;
    expect(createPayload).not.toHaveProperty('created_by_user_id');
  });

  // audit H2: a Stripe-backed subscription changing to a plan with no Stripe price id
  // for its cycle must FAIL CLOSED — otherwise the local plan_id is updated while
  // Stripe keeps billing the old price (un-self-healing divergence). The old test
  // enshrined the buggy "proceeds local-only" behavior; flipped to assert the throw.
  it('changePlan fails closed when a Stripe-backed subscription targets a plan with no Stripe price id (audit H2)', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    vi.mocked(repository.findByPublicId).mockResolvedValue({
      ...subscriptionRow,
      provider_subscription_id: 'sub_stripe',
    } as never);
    vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValue(
      withStripePrices({ base: plan }) as never,
    );

    await expect(
      service.changePlan({
        scope,
        subscription_public_id: 'sub_public',
        body: { plan_id: 'plan_public' },
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);
    expect(stripeMocks.updateStripeSubscription).not.toHaveBeenCalled();
    // Local entitlement must NOT diverge from Stripe.
    expect(repository.update).not.toHaveBeenCalled();
  });

  // The genuinely local-only path (no provider_subscription_id) may still change to a
  // plan without a Stripe price — there is no Stripe state to diverge from.
  it('changePlan proceeds local-only for a subscription with no provider_subscription_id', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    vi.mocked(repository.findByPublicId).mockResolvedValue({
      ...subscriptionRow,
      provider_subscription_id: null,
    } as never);
    vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValue(
      withStripePrices({ base: plan }) as never,
    );

    await service.changePlan({
      scope,
      subscription_public_id: 'sub_public',
      body: { plan_id: 'plan_public' },
    });
    expect(stripeMocks.updateStripeSubscription).not.toHaveBeenCalled();
    expect(repository.update).toHaveBeenCalled();
  });

  it('changePlan fails closed when Stripe price update fails — local plan unchanged', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    vi.mocked(repository.findByPublicId).mockResolvedValue({
      ...subscriptionRow,
      provider_subscription_id: 'sub_stripe',
    } as never);
    vi.mocked(planService.requireActivePlanByPublicId).mockResolvedValue(
      withStripePrices({ base: plan, monthly: 'price_new' }) as never,
    );
    stripeMocks.updateStripeSubscription.mockRejectedValueOnce(
      stripeOutage('stripe update failed'),
    );

    await expect(
      service.changePlan({
        scope,
        subscription_public_id: 'sub_public',
        body: { plan_id: 'plan_public' },
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableError);
    expect(repository.update).not.toHaveBeenCalled();
  });
});

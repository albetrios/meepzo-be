import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * sec-B11: the Stripe customer email used to be derived from the tenant-
 * controlled `organization.slug` — `billing@${slug}.com` — so an organization with
 * slug `google` would be registered with Stripe as `billing@google.com`,
 * routing every Stripe-originated email (receipts, dunning, dispute
 * notifications) to a third-party domain. Bounces accumulated, deliverability
 * on the legitimate domain degraded, and the platform took third-party
 * abuse complaints. The fix swaps in a per-organization plus-addressed
 * mailbox on the domain we already use for outbound transactional mail
 * (derived from `EMAIL_FROM_ADDRESS`).
 */

const stripeMocks = vi.hoisted(() => ({
  isStripeConfigured: vi.fn(() => true),
  createStripeCustomer: vi.fn(),
  createStripeSubscription: vi.fn(),
  cancelStripeSubscription: vi.fn(),
  resumeStripeSubscription: vi.fn(),
  updateStripeSubscription: vi.fn(),
}));

vi.mock('@/infrastructure/payment/stripe.client.js', () => stripeMocks);

const envMock = vi.hoisted(() => ({
  env: { EMAIL_FROM_ADDRESS: 'noreply@platform.example.com' },
}));

vi.mock('@/shared/config/env.config.js', () => envMock);

// The failure mapping drags in the circuit breaker (and its Redis client); this suite is about the
// customer email, so it maps nothing.
vi.mock('@/infrastructure/outbound/outbound-error.js', () => ({
  toClientFacingOutboundError: () => null,
}));

vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { StripePaymentProvider } from '@/domains/billing/sub-domains/subscription/stripe-payment-provider.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { ConfigurationError } from '@/shared/errors/index.js';
import { buildTestPlanPrices } from '@/tests/factories/plan-price.factory.js';

const baseOrganization = {
  public_id: 'org_pub_abc',
  slug: 'google', // sec-B11: the historical foot-gun input — must NOT show up in the email
  name: 'Test Organization',
  stripe_customer_id: null as string | null,
};

const basePlan = {
  id: 1,
  public_id: 'plan_pub_test',
  name: 'Test Plan',
  prices: buildTestPlanPrices({
    priceMonthly: '29.00',
    priceYearly: '276.00',
    stripePriceMonthlyId: 'price_monthly',
    stripePriceYearlyId: 'price_yearly',
  }),
};

function makeProvider() {
  const organizationService = {
    updateStripeCustomerIdForOrganization: vi.fn().mockResolvedValue(undefined),
  } as unknown as OrganizationService;
  return new StripePaymentProvider(organizationService);
}

describe('StripePaymentProvider.createSubscription — sec-B11 customer email', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    stripeMocks.createStripeCustomer.mockResolvedValue({ id: 'cus_new' });
    stripeMocks.createStripeSubscription.mockResolvedValue({
      id: 'sub_new',
      status: 'active',
      latest_invoice: { hosted_invoice_url: null },
    });
  });

  it('uses billing+<public_id>@<EMAIL_FROM_ADDRESS domain> and never embeds the tenant slug', async () => {
    envMock.env.EMAIL_FROM_ADDRESS = 'noreply@platform.example.com';
    const provider = makeProvider();

    await provider.createSubscription({
      organization: baseOrganization as never,
      plan: basePlan as never,
      currency: 'USD',
      billingCycle: 'monthly',
    });

    expect(stripeMocks.createStripeCustomer).toHaveBeenCalledOnce();
    const [args] = stripeMocks.createStripeCustomer.mock.calls[0] as [{ email: string }];
    // Plus-addressed mailbox on the platform's transactional-mail domain.
    expect(args.email).toBe('billing+org_pub_abc@platform.example.com');
    // The tenant-controlled slug MUST NOT appear in the address — that was
    // the original B11 foot-gun.
    expect(args.email).not.toContain('google');
  });

  it('refuses to mint a Stripe customer when EMAIL_FROM_ADDRESS is unset — fail closed (sec-B #19)', async () => {
    // The prior fallback to `@invalid` sent Stripe receipts/dunning/refund notifications
    // to a reserved-TLD address (RFC 6761) that bounces permanently. The cross-field env-
    // schema refine (Stripe ⇒ EMAIL_FROM_ADDRESS) is the canonical guard; this throw is
    // the boot-time-late fallback so a future loosening of the refine still fails closed
    // rather than silently fanning `@invalid` customers into Stripe.
    envMock.env.EMAIL_FROM_ADDRESS = undefined as never;
    const provider = makeProvider();

    // createSubscription rethrows the ConfigurationError from its catch block (an AppError passes
    // through unmapped) — the security property is that no Stripe customer is created with a
    // bogus domain. We assert the createStripeCustomer was NEVER called.
    await expect(
      provider.createSubscription({
        organization: baseOrganization as never,
        plan: basePlan as never,
        currency: 'USD',
        billingCycle: 'monthly',
      }),
    ).rejects.toThrow();

    expect(stripeMocks.createStripeCustomer).not.toHaveBeenCalled();
  });
});

describe('StripePaymentProvider.createSubscription — configuration and initial state', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    envMock.env.EMAIL_FROM_ADDRESS = 'noreply@platform.example.com';
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    stripeMocks.createStripeCustomer.mockResolvedValue({ id: 'cus_new' });
    stripeMocks.createStripeSubscription.mockResolvedValue({ id: 'sub_new', status: 'incomplete' });
  });

  it.each(
    (['monthly', 'yearly'] as const).flatMap((billingCycle) =>
      [null, ''].flatMap((missingPrice) =>
        [null, 'cus_existing'].map((stripeCustomerId) => ({
          billingCycle,
          missingPrice,
          stripeCustomerId,
        })),
      ),
    ),
  )(
    'rejects missing $billingCycle price $missingPrice before mutations with customer $stripeCustomerId',
    async ({ billingCycle, missingPrice, stripeCustomerId }) => {
      const organizationService = {
        updateStripeCustomerIdForOrganization: vi.fn(),
      } as unknown as OrganizationService;
      const provider = new StripePaymentProvider(organizationService);
      await expect(
        provider.createSubscription({
          organization: { ...baseOrganization, stripe_customer_id: stripeCustomerId } as never,
          plan: {
            ...basePlan,
            prices: basePlan.prices.map((price) =>
              price.billing_cycle === billingCycle.toUpperCase()
                ? { ...price, stripe_price_id: missingPrice }
                : price,
            ),
          } as never,
          currency: 'USD',
          billingCycle,
        }),
      ).rejects.toBeInstanceOf(ConfigurationError);
      expect(stripeMocks.createStripeCustomer).not.toHaveBeenCalled();
      expect(stripeMocks.createStripeSubscription).not.toHaveBeenCalled();
      expect(organizationService.updateStripeCustomerIdForOrganization).not.toHaveBeenCalled();
    },
  );

  it.each(['monthly', 'yearly'] as const)(
    'uses the selected valid %s price and returns provider initial state',
    async (billingCycle) => {
      const result = await makeProvider().createSubscription({
        organization: baseOrganization as never,
        plan: basePlan as never,
        currency: 'USD',
        billingCycle,
      });
      expect(stripeMocks.createStripeSubscription).toHaveBeenCalledWith(
        expect.objectContaining({
          priceId: billingCycle === 'monthly' ? 'price_monthly' : 'price_yearly',
        }),
      );
      expect(result).toEqual({
        providerSubscriptionId: 'sub_new',
        providerCustomerId: 'cus_new',
        initialStatus: 'INCOMPLETE',
      });
    },
  );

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
    'carries authoritative Stripe creation status %s without inferring activation from plan price',
    async (status) => {
      stripeMocks.createStripeSubscription.mockResolvedValueOnce({ id: 'sub_new', status });
      const result = await makeProvider().createSubscription({
        organization: baseOrganization as never,
        plan: basePlan as never,
        currency: 'USD',
        billingCycle: 'monthly',
      });
      expect(result).toMatchObject({ initialStatus: status.toUpperCase() });
    },
  );

  it('keeps deliberately disabled provider creation as a no-op even without prices', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(false);
    const result = await makeProvider().createSubscription({
      organization: baseOrganization as never,
      plan: { ...basePlan, prices: [] } as never,
      currency: 'USD',
      billingCycle: 'monthly',
    });
    expect(result).toEqual({});
    expect(stripeMocks.createStripeCustomer).not.toHaveBeenCalled();
    expect(stripeMocks.createStripeSubscription).not.toHaveBeenCalled();
  });
});

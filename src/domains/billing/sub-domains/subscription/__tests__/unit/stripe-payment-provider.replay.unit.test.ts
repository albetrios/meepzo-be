import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * change-billing-and-team review (idempotency): a failed local write after a price swap moves the
 * Stripe subscription back (`compensatePlanChange`) and the error response releases the client's
 * `X-Idempotency-Key`. The client's same-key retry then reaches Stripe with the same key and the
 * same parameters, and Stripe answers its first response from the idempotency cache
 * (`Idempotent-Replayed: true`) without swapping again — the row would record a price Stripe no
 * longer bills. `updateSubscriptionPrice` applies the price once more, without the replayed key.
 */

const stripeMocks = vi.hoisted(() => ({
  isStripeConfigured: vi.fn(() => true),
  updateStripeSubscription: vi.fn(),
}));

vi.mock('@/infrastructure/payment/stripe.client.js', () => stripeMocks);

vi.mock('@/infrastructure/outbound/outbound-error.js', () => ({
  toClientFacingOutboundError: () => null,
}));

vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { StripePaymentProvider } from '@/domains/billing/sub-domains/subscription/stripe-payment-provider.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';

function makeProvider() {
  return new StripePaymentProvider({} as OrganizationService);
}

function stripeResponse({ replayed }: { replayed: boolean }) {
  return {
    id: 'sub_stripe',
    lastResponse: { headers: replayed ? { 'idempotent-replayed': 'true' } : {} },
  };
}

describe('StripePaymentProvider.updateSubscriptionPrice — a replayed swap is applied again', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stripeMocks.isStripeConfigured.mockReturnValue(true);
  });

  it('swaps once under the client key when Stripe applies it', async () => {
    stripeMocks.updateStripeSubscription.mockResolvedValueOnce(stripeResponse({ replayed: false }));

    await makeProvider().updateSubscriptionPrice({
      providerSubscriptionId: 'sub_stripe',
      providerPriceId: 'price_yearly',
      idempotencyKey: 'sub-change-plan:org_x:key',
    });

    expect(stripeMocks.updateStripeSubscription).toHaveBeenCalledTimes(1);
    expect(stripeMocks.updateStripeSubscription).toHaveBeenCalledWith({
      subscriptionId: 'sub_stripe',
      options: {
        priceId: 'price_yearly',
        paymentBehavior: 'error_if_incomplete',
        idempotencyKey: 'sub-change-plan:org_x:key',
      },
    });
  });

  it('sets the price again without the key when Stripe answers from its idempotency cache', async () => {
    stripeMocks.updateStripeSubscription
      .mockResolvedValueOnce(stripeResponse({ replayed: true }))
      .mockResolvedValueOnce(stripeResponse({ replayed: false }));

    await makeProvider().updateSubscriptionPrice({
      providerSubscriptionId: 'sub_stripe',
      providerPriceId: 'price_yearly',
      idempotencyKey: 'sub-change-plan:org_x:key',
    });

    expect(stripeMocks.updateStripeSubscription).toHaveBeenCalledTimes(2);
    expect(stripeMocks.updateStripeSubscription).toHaveBeenLastCalledWith({
      subscriptionId: 'sub_stripe',
      options: { priceId: 'price_yearly', paymentBehavior: 'error_if_incomplete' },
    });
  });

  it('fails closed when the second swap fails, so the caller writes no row', async () => {
    stripeMocks.updateStripeSubscription
      .mockResolvedValueOnce(stripeResponse({ replayed: true }))
      .mockRejectedValueOnce(new Error('stripe down'));

    await expect(
      makeProvider().updateSubscriptionPrice({
        providerSubscriptionId: 'sub_stripe',
        providerPriceId: 'price_yearly',
        idempotencyKey: 'sub-change-plan:org_x:key',
      }),
    ).rejects.toThrow();
  });
});

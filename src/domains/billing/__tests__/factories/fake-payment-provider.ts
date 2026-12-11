import { randomUUID } from 'node:crypto';
import type {
  PaymentProvider,
  PaymentProviderCreateResult,
} from '@/domains/billing/sub-domains/subscription/payment-provider.port.js';
import {
  findActivePlanPrice,
  type PlanRecord,
} from '@/domains/billing/sub-domains/plan/plan.service.js';
import type { PlanPriceCurrency } from '@/domains/billing/sub-domains/plan/plan.constants.js';

/** One call the subscription service made to the payment provider, as the test reads it back. */
export type PaymentProviderCall =
  | {
      method: 'createSubscription';
      providerPriceId: string | null;
      billingCycle: 'monthly' | 'yearly';
      quantity: number | undefined;
    }
  | {
      method: 'schedulePriceChangeAtPeriodEnd';
      providerSubscriptionId: string;
      providerPriceId: string;
    }
  | { method: 'releaseScheduledPriceChange'; providerSubscriptionId: string }
  | { method: 'previewPriceChange'; providerSubscriptionId: string; providerPriceId: string }
  | { method: 'detachPaymentMethod'; paymentMethodId: string }
  | {
      method: 'setDefaultPaymentMethod';
      providerCustomerId: string;
      providerSubscriptionId: string | null;
      paymentMethodId: string;
    }
  | { method: 'updateSubscriptionPrice'; providerSubscriptionId: string; providerPriceId: string }
  | {
      method:
        | 'cancelSubscriptionAtPeriodEnd'
        | 'cancelSubscriptionImmediately'
        | 'resumeSubscription'
        | 'compensateFailedCreate';
      providerSubscriptionId: string;
    }
  | {
      method: 'compensatePlanChange';
      providerSubscriptionId: string;
      previousProviderPriceId: string;
    };

/**
 * What {@link FakePaymentProvider.previewPriceChange} answers is charged at once, in the minor unit
 * (4,200 → `42.00`) — a fixed amount a test can tell from the plan prices.
 */
export const FAKE_PREVIEW_AMOUNT_DUE_IN_MINOR_UNITS = 4200;

/** Every call made to any {@link FakePaymentProvider} since the last {@link resetPaymentProviderCalls}. */
export const paymentProviderCalls: PaymentProviderCall[] = [];

/** Clears {@link paymentProviderCalls}; call it in `beforeEach`. */
export function resetPaymentProviderCalls(): void {
  paymentProviderCalls.length = 0;
}

/**
 * A configured payment provider that keeps Stripe's rules without the network: a plan is billed
 * only through its own provider price for the cycle, a new subscription starts `ACTIVE` (Stripe's
 * answer for a paid-up or zero-price subscription), and every call is recorded in
 * {@link paymentProviderCalls}.
 *
 * @remarks
 * Typed against {@link PaymentProvider}, so a method added to the port fails to compile here
 * instead of leaving an integration suite on a fake that silently lacks it. Swap it in with
 * `vi.mock('@/domains/billing/sub-domains/subscription/stripe-payment-provider.js', async () => ({
 * StripePaymentProvider: (await import('…/fake-payment-provider.js')).FakePaymentProvider }))`.
 */
export class FakePaymentProvider implements PaymentProvider {
  isConfigured(): boolean {
    return true;
  }

  getProviderPriceId({
    plan,
    currency,
    billingCycle,
  }: {
    plan: Pick<PlanRecord, 'prices'>;
    currency: PlanPriceCurrency;
    billingCycle: 'monthly' | 'yearly';
  }): string | null {
    return findActivePlanPrice({ plan, currency, billingCycle })?.stripe_price_id ?? null;
  }

  async createSubscription(input: {
    plan: PlanRecord;
    currency: PlanPriceCurrency;
    billingCycle: 'monthly' | 'yearly';
    quantity?: number;
  }): Promise<PaymentProviderCreateResult> {
    paymentProviderCalls.push({
      method: 'createSubscription',
      providerPriceId: this.getProviderPriceId({
        plan: input.plan,
        currency: input.currency,
        billingCycle: input.billingCycle,
      }),
      billingCycle: input.billingCycle,
      quantity: input.quantity,
    });
    return {
      providerSubscriptionId: `sub_fake_${randomUUID()}`,
      providerCustomerId: `cus_fake_${randomUUID()}`,
      // Never `TRIALING`: no new trial starts (change-flowdm-no-limits SB5).
      initialStatus: 'ACTIVE',
    };
  }

  async cancelSubscriptionAtPeriodEnd({
    providerSubscriptionId,
  }: {
    providerSubscriptionId: string;
  }): Promise<void> {
    paymentProviderCalls.push({ method: 'cancelSubscriptionAtPeriodEnd', providerSubscriptionId });
  }

  async cancelSubscriptionImmediately({
    providerSubscriptionId,
  }: {
    providerSubscriptionId: string;
  }): Promise<void> {
    paymentProviderCalls.push({ method: 'cancelSubscriptionImmediately', providerSubscriptionId });
  }

  async resumeSubscription({
    providerSubscriptionId,
  }: {
    providerSubscriptionId: string;
  }): Promise<void> {
    paymentProviderCalls.push({ method: 'resumeSubscription', providerSubscriptionId });
  }

  async updateSubscriptionPrice({
    providerSubscriptionId,
    providerPriceId,
  }: {
    providerSubscriptionId: string;
    providerPriceId: string;
  }): Promise<void> {
    paymentProviderCalls.push({
      method: 'updateSubscriptionPrice',
      providerSubscriptionId,
      providerPriceId,
    });
  }

  async schedulePriceChangeAtPeriodEnd({
    providerSubscriptionId,
    providerPriceId,
  }: {
    providerSubscriptionId: string;
    providerPriceId: string;
  }): Promise<void> {
    paymentProviderCalls.push({
      method: 'schedulePriceChangeAtPeriodEnd',
      providerSubscriptionId,
      providerPriceId,
    });
  }

  async previewPriceChange({
    providerSubscriptionId,
    providerPriceId,
  }: {
    providerSubscriptionId: string;
    providerPriceId: string;
  }): Promise<{ amountDueInMinorUnits: number }> {
    paymentProviderCalls.push({
      method: 'previewPriceChange',
      providerSubscriptionId,
      providerPriceId,
    });
    return { amountDueInMinorUnits: FAKE_PREVIEW_AMOUNT_DUE_IN_MINOR_UNITS };
  }

  async releaseScheduledPriceChange({
    providerSubscriptionId,
  }: {
    providerSubscriptionId: string;
  }): Promise<void> {
    paymentProviderCalls.push({ method: 'releaseScheduledPriceChange', providerSubscriptionId });
  }

  async detachPaymentMethod({ paymentMethodId }: { paymentMethodId: string }): Promise<void> {
    paymentProviderCalls.push({ method: 'detachPaymentMethod', paymentMethodId });
  }

  async setDefaultPaymentMethod({
    providerCustomerId,
    providerSubscriptionId,
    paymentMethodId,
  }: {
    providerCustomerId: string;
    providerSubscriptionId: string | null;
    paymentMethodId: string;
  }): Promise<void> {
    paymentProviderCalls.push({
      method: 'setDefaultPaymentMethod',
      providerCustomerId,
      providerSubscriptionId,
      paymentMethodId,
    });
  }

  async compensateFailedCreate(providerSubscriptionId: string): Promise<void> {
    paymentProviderCalls.push({ method: 'compensateFailedCreate', providerSubscriptionId });
  }

  async compensatePlanChange({
    providerSubscriptionId,
    previousProviderPriceId,
  }: {
    providerSubscriptionId: string;
    previousProviderPriceId: string;
  }): Promise<void> {
    paymentProviderCalls.push({
      method: 'compensatePlanChange',
      providerSubscriptionId,
      previousProviderPriceId,
    });
  }
}

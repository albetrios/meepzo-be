import type { OrganizationBillingContext } from '@/domains/tenancy/sub-domains/organization/organization.types.js';
import type { PlanRecord } from '@/domains/billing/sub-domains/plan/plan.service.js';
import type { PlanPriceCurrency } from '@/domains/billing/sub-domains/plan/plan.constants.js';

/**
 * Authoritative initial state and identifiers returned by {@link PaymentProvider.createSubscription}.
 * A configured provider supplies all fields; an unconfigured provider returns an empty no-op result.
 * Requiring the state with a provider subscription prevents the repository default from granting
 * entitlement to an unpaid subscription.
 */
export type PaymentProviderCreateResult =
  | {
      providerSubscriptionId: string;
      providerCustomerId: string;
      initialStatus: string;
    }
  | {
      providerSubscriptionId?: never;
      providerCustomerId?: never;
      initialStatus?: never;
    };

/**
 * Port for external payment provider subscription lifecycle (Stripe today; others later).
 */
export interface PaymentProvider {
  isConfigured(): boolean;

  /**
   * The provider price of the plan's offered price in `currency` for `billingCycle`
   * (`findActivePlanPrice`), or `null` when the plan has no such price or it has no provider price.
   */
  getProviderPriceId(options: {
    plan: Pick<PlanRecord, 'prices'>;
    currency: PlanPriceCurrency;
    billingCycle: 'monthly' | 'yearly';
  }): string | null;

  createSubscription(input: {
    organization: OrganizationBillingContext;
    plan: PlanRecord;
    /** The currency charged — the price is the plan's in this currency (routes-final § 1.10). */
    currency: PlanPriceCurrency;
    billingCycle: 'monthly' | 'yearly';
    /**
     * The quantity billed — always `STRIPE_SUBSCRIPTION_QUANTITY` (1): nothing bills per seat
     * (change-flowdm-no-limits SB2).
     */
    quantity?: number;
    idempotencyKey?: string;
  }): Promise<PaymentProviderCreateResult>;

  cancelSubscriptionAtPeriodEnd(options: {
    providerSubscriptionId: string;
    idempotencyKey?: string | undefined;
  }): Promise<void>;

  /**
   * Cancels the subscription immediately (reaudit-#6). Used for never-activated `INCOMPLETE`
   * subscriptions where `cancel_at_period_end` is a no-op — the organization needs the slot freed now.
   */
  cancelSubscriptionImmediately(options: {
    providerSubscriptionId: string;
    idempotencyKey?: string | undefined;
  }): Promise<void>;

  resumeSubscription(options: {
    providerSubscriptionId: string;
    idempotencyKey?: string | undefined;
  }): Promise<void>;

  updateSubscriptionPrice(options: {
    providerSubscriptionId: string;
    providerPriceId: string;
    idempotencyKey?: string | undefined;
  }): Promise<void>;

  /**
   * Moves the subscription to `providerPriceId` at the end of its current period (a move down, BL5 —
   * a Stripe subscription schedule, P77); a second call replaces the target. The new phase is billed
   * at `STRIPE_SUBSCRIPTION_QUANTITY` (change-flowdm-no-limits SB2).
   */
  schedulePriceChangeAtPeriodEnd(options: {
    providerSubscriptionId: string;
    providerPriceId: string;
    idempotencyKey?: string | undefined;
  }): Promise<void>;

  /**
   * The provider's preview of {@link updateSubscriptionPrice} made now, without making it
   * (change-billing-and-team D9): what the swap charges at once, in the currency's minor unit
   * (cents, paise). `null` when the provider is not configured. Changes nothing.
   */
  previewPriceChange(options: {
    providerSubscriptionId: string;
    providerPriceId: string;
  }): Promise<{ amountDueInMinorUnits: number } | null>;

  /** Takes back a scheduled price change, if any (BL5, BL15); the current price and period stay. */
  releaseScheduledPriceChange(options: {
    providerSubscriptionId: string;
    idempotencyKey?: string | undefined;
  }): Promise<void>;

  /**
   * Removes a card from the organization's customer (feat-instagram-dm-sending BL20, route 105). The
   * caller has already checked that the card is the customer's.
   */
  detachPaymentMethod(options: {
    paymentMethodId: string;
    idempotencyKey?: string | undefined;
  }): Promise<void>;

  /**
   * Makes a card the customer's default and, given one, the live subscription's (BL21, route 106);
   * repeating it for the card already the default is harmless.
   */
  setDefaultPaymentMethod(options: {
    providerCustomerId: string;
    providerSubscriptionId: string | null;
    paymentMethodId: string;
    idempotencyKey?: string | undefined;
  }): Promise<void>;

  compensateFailedCreate(providerSubscriptionId: string): Promise<void>;

  compensatePlanChange(options: {
    providerSubscriptionId: string;
    previousProviderPriceId: string;
  }): Promise<void>;
}

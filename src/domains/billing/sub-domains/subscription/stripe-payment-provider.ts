import type { OrganizationBillingContext } from '@/domains/tenancy/sub-domains/organization/organization.types.js';
import {
  findActivePlanPrice,
  type PlanRecord,
} from '@/domains/billing/sub-domains/plan/plan.service.js';
import type { PlanPriceCurrency } from '@/domains/billing/sub-domains/plan/plan.constants.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import type { PaymentProvider, PaymentProviderCreateResult } from './payment-provider.port.js';
import { omitUndefined } from '@/shared/utils/validation/omit-undefined.util.js';
import {
  isStripeConfigured,
  createStripeCustomer,
  createStripeSubscription,
  cancelStripeSubscription,
  resumeStripeSubscription,
  updateStripeSubscription,
  scheduleStripeSubscriptionPriceChange,
  releaseStripeSubscriptionSchedule,
  previewStripeSubscriptionPriceChange,
  detachStripePaymentMethod,
  setStripeCustomerDefaultPaymentMethod,
} from '@/infrastructure/payment/stripe.client.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { AppError, ConfigurationError } from '@/shared/errors/index.js';
import { toClientFacingOutboundError } from '@/infrastructure/outbound/outbound-error.js';
import { env } from '@/shared/config/env.config.js';
import { STRIPE_SUBSCRIPTION_QUANTITY } from './subscription.constants.js';

/**
 * Stripe's `payment_behavior` on a plan-change swap: an invoice the swap makes at once must be paid,
 * or Stripe refuses the swap and changes nothing (a declined card → 422 `payment_declined`).
 */
const PLAN_CHANGE_PAYMENT_BEHAVIOR = 'error_if_incomplete';

/**
 * The error a failed Stripe mutation surfaces as — the status it means rather than a blanket 503.
 *
 * @remarks
 * An open circuit or a raw Stripe error maps through `toClientFacingOutboundError` (a declined
 * card → 422, a record Stripe no longer has → 409, an outage → 503 with `Retry-After`); a timeout
 * or network failure is already a 503 from `outboundCall`. One that is our own fault — a bad
 * request, bad credentials — stays the original error: a 500 that reaches Sentry instead of a 503
 * that reads as a Stripe outage.
 */
function toPaymentProviderFailure(error: unknown): unknown {
  if (error instanceof AppError) return error;
  return toClientFacingOutboundError(error) ?? error;
}

/**
 * Builds the Stripe customer email address from the platform's outbound
 * transactional mail domain.
 *
 * @remarks
 * sec-B11: the previous implementation interpolated the tenant-controlled
 * `organization.slug` directly: `billing@${slug}.com`. An organization with
 * slug `google` would be registered with Stripe as `billing@google.com`, and
 * every Stripe-originated email (receipts, dunning, dispute notifications)
 * would land at that external domain. The result is bounced mail, deliverability
 * damage on the legitimate domain, and third-party complaints to AWS / Stripe.
 *
 * Switch to a per-organization plus-addressed mailbox on a domain we own.
 * The domain is derived from `EMAIL_FROM_ADDRESS` (the same address auth /
 * notification mail comes from), so an operator that sets up Stripe MUST
 * already have a verified outbound sender — no new env variable is required.
 * The organization public id is embedded so admin tooling can map a stuck Stripe email
 * back to a local organization at a glance.
 *
 * sec-B finding #19: the prior fallback to a `*@invalid` literal silently
 * accepted a misconfigured environment — Stripe receipts, dunning, and refund
 * notifications would land on a reserved-TLD address (RFC 6761) and bounce
 * permanently. The cross-field env-schema refine (Stripe ⇒ `EMAIL_FROM_ADDRESS`)
 * is the canonical guard; this throw is the boot-time-late fallback so a future
 * loosening of the refine still fails closed rather than silently fanning
 * `@invalid` customers into Stripe.
 */
function buildStripeCustomerEmail(organizationPublicId: string): string {
  const fromAddress = env.EMAIL_FROM_ADDRESS;
  if (!fromAddress) {
    throw new ConfigurationError(
      'EMAIL_FROM_ADDRESS must be configured before creating Stripe customers — otherwise ' +
        'Stripe receipts/dunning land on an unowned domain.',
    );
  }
  const atIndex = fromAddress.lastIndexOf('@');
  if (atIndex < 0) {
    throw new ConfigurationError(
      `EMAIL_FROM_ADDRESS=${fromAddress} is not a valid email — cannot derive Stripe customer domain.`,
    );
  }
  return `billing+${organizationPublicId}@${fromAddress.slice(atIndex + 1)}`;
}

/** Whether Stripe answered a request from its idempotency cache (`Idempotent-Replayed: true`). */
function wasIdempotentReplay(response: unknown): boolean {
  const headers = (response as { lastResponse?: { headers?: Record<string, string | undefined> } })
    ?.lastResponse?.headers;
  return headers?.['idempotent-replayed'] === 'true';
}

/**
 * Stripe implementation of {@link PaymentProvider}.
 *
 * @remarks
 * Mutation paths (`createSubscription`, `cancelSubscriptionAtPeriodEnd`,
 * `resumeSubscription`, `updateSubscriptionPrice`) are **fail-closed**: a Stripe
 * API failure is logged and re-surfaced as a {@link ServiceUnavailableError} so
 * the caller never persists local billing state for a provider mutation that did
 * not succeed. Compensation
 * helpers (`compensateFailedCreate`, `compensatePlanChange`) intentionally swallow
 * their own errors because they run on an already-failing path where the
 * Stripe webhook remains the reconciliation source of truth. A price swap that
 * Stripe answers as an idempotent replay is applied once more without the key:
 * after a compensation, the same-key retry would otherwise record a price Stripe
 * no longer bills (change-billing-and-team review).
 */
export class StripePaymentProvider implements PaymentProvider {
  constructor(private readonly organizationService: OrganizationService) {}

  isConfigured(): boolean {
    return isStripeConfigured();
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
    organization: OrganizationBillingContext;
    plan: PlanRecord;
    currency: PlanPriceCurrency;
    billingCycle: 'monthly' | 'yearly';
    quantity?: number;
    idempotencyKey?: string;
  }): Promise<PaymentProviderCreateResult> {
    if (!isStripeConfigured()) return {};

    const stripePriceId = this.getProviderPriceId({
      plan: input.plan,
      currency: input.currency,
      billingCycle: input.billingCycle,
    });
    if (!stripePriceId) {
      throw new ConfigurationError('Selected billing cycle has no configured Stripe price ID');
    }

    try {
      let stripeCustomerId = input.organization.stripe_customer_id;
      if (!stripeCustomerId) {
        const customer = await createStripeCustomer({
          email: buildStripeCustomerEmail(input.organization.public_id),
          name: input.organization.name,
          metadata: { organization_id: input.organization.public_id },
          // One customer per organization: keying on the organization public id makes a retried create
          // (after a crash between the Stripe call and the local organization-row commit) return the same
          // customer instead of minting a duplicate.
          idempotencyKey: `customer-create:${input.organization.public_id}`,
        });
        stripeCustomerId = customer.id;
        await this.organizationService.updateStripeCustomerIdForOrganization({
          organization_public_id: input.organization.public_id,
          stripe_customer_id: stripeCustomerId,
        });
      }

      const stripeSubscription = await createStripeSubscription(
        omitUndefined({
          customerId: stripeCustomerId,
          priceId: stripePriceId,
          quantity: input.quantity,
          metadata: { organization_id: input.organization.public_id },
          idempotencyKey: input.idempotencyKey,
        }),
      );

      return {
        providerSubscriptionId: stripeSubscription.id,
        providerCustomerId: stripeCustomerId,
        initialStatus: stripeSubscription.status.toUpperCase(),
      };
    } catch (error) {
      logger.error({ error }, 'stripe.subscription.create.failed');
      throw toPaymentProviderFailure(error);
    }
  }

  async cancelSubscriptionAtPeriodEnd({
    providerSubscriptionId,
    idempotencyKey,
  }: {
    providerSubscriptionId: string;
    idempotencyKey?: string | undefined;
  }): Promise<void> {
    if (!isStripeConfigured()) return;
    try {
      await cancelStripeSubscription({
        subscriptionId: providerSubscriptionId,
        cancelAtPeriodEnd: true,
        options: idempotencyKey !== undefined ? { idempotencyKey } : undefined,
      });
    } catch (error) {
      logger.error({ error }, 'stripe.subscription.cancel.failed');
      throw toPaymentProviderFailure(error);
    }
  }

  async cancelSubscriptionImmediately({
    providerSubscriptionId,
    idempotencyKey,
  }: {
    providerSubscriptionId: string;
    idempotencyKey?: string | undefined;
  }): Promise<void> {
    if (!isStripeConfigured()) return;
    try {
      // reaudit-#6: `false` = cancel now (not at period end), the only meaningful cancel for a
      // never-activated INCOMPLETE subscription.
      await cancelStripeSubscription({
        subscriptionId: providerSubscriptionId,
        cancelAtPeriodEnd: false,
        options: idempotencyKey !== undefined ? { idempotencyKey } : undefined,
      });
    } catch (error) {
      logger.error({ error }, 'stripe.subscription.cancel_immediate.failed');
      throw toPaymentProviderFailure(error);
    }
  }

  async resumeSubscription({
    providerSubscriptionId,
    idempotencyKey,
  }: {
    providerSubscriptionId: string;
    idempotencyKey?: string | undefined;
  }): Promise<void> {
    if (!isStripeConfigured()) return;
    try {
      await resumeStripeSubscription({
        subscriptionId: providerSubscriptionId,
        options: idempotencyKey !== undefined ? { idempotencyKey } : undefined,
      });
    } catch (error) {
      logger.error({ error }, 'stripe.subscription.resume.failed');
      throw toPaymentProviderFailure(error);
    }
  }

  async schedulePriceChangeAtPeriodEnd({
    providerSubscriptionId,
    providerPriceId,
    idempotencyKey,
  }: {
    providerSubscriptionId: string;
    providerPriceId: string;
    idempotencyKey?: string | undefined;
  }): Promise<void> {
    if (!isStripeConfigured()) return;
    try {
      await scheduleStripeSubscriptionPriceChange(
        omitUndefined({
          subscriptionId: providerSubscriptionId,
          priceId: providerPriceId,
          // The new phase bills one, whatever the current quantity (change-flowdm-no-limits SB2).
          quantity: STRIPE_SUBSCRIPTION_QUANTITY,
          idempotencyKey,
        }),
      );
    } catch (error) {
      logger.error({ error }, 'stripe.subscription.schedule_change.failed');
      throw toPaymentProviderFailure(error);
    }
  }

  async previewPriceChange({
    providerSubscriptionId,
    providerPriceId,
  }: {
    providerSubscriptionId: string;
    providerPriceId: string;
  }): Promise<{ amountDueInMinorUnits: number } | null> {
    if (!isStripeConfigured()) return null;
    try {
      const invoice = await previewStripeSubscriptionPriceChange({
        subscriptionId: providerSubscriptionId,
        priceId: providerPriceId,
      });
      return { amountDueInMinorUnits: invoice.amount_due };
    } catch (error) {
      logger.error({ error }, 'stripe.subscription.preview_change.failed');
      throw toPaymentProviderFailure(error);
    }
  }

  async releaseScheduledPriceChange({
    providerSubscriptionId,
    idempotencyKey,
  }: {
    providerSubscriptionId: string;
    idempotencyKey?: string | undefined;
  }): Promise<void> {
    if (!isStripeConfigured()) return;
    try {
      await releaseStripeSubscriptionSchedule(
        omitUndefined({ subscriptionId: providerSubscriptionId, idempotencyKey }),
      );
    } catch (error) {
      logger.error({ error }, 'stripe.subscription.release_schedule.failed');
      throw toPaymentProviderFailure(error);
    }
  }

  async detachPaymentMethod({
    paymentMethodId,
    idempotencyKey,
  }: {
    paymentMethodId: string;
    idempotencyKey?: string | undefined;
  }): Promise<void> {
    if (!isStripeConfigured()) return;
    try {
      await detachStripePaymentMethod({
        paymentMethodId,
        options: omitUndefined({ idempotencyKey }),
      });
    } catch (error) {
      logger.error({ error }, 'stripe.payment_method.detach.failed');
      throw toPaymentProviderFailure(error);
    }
  }

  async setDefaultPaymentMethod({
    providerCustomerId,
    providerSubscriptionId,
    paymentMethodId,
    idempotencyKey,
  }: {
    providerCustomerId: string;
    providerSubscriptionId: string | null;
    paymentMethodId: string;
    idempotencyKey?: string | undefined;
  }): Promise<void> {
    if (!isStripeConfigured()) return;
    try {
      await setStripeCustomerDefaultPaymentMethod({
        customerId: providerCustomerId,
        subscriptionId: providerSubscriptionId,
        paymentMethodId,
        idempotencyKey,
      });
    } catch (error) {
      logger.error({ error }, 'stripe.payment_method.set_default.failed');
      throw toPaymentProviderFailure(error);
    }
  }

  async updateSubscriptionPrice({
    providerSubscriptionId,
    providerPriceId,
    idempotencyKey,
  }: {
    providerSubscriptionId: string;
    providerPriceId: string;
    idempotencyKey?: string | undefined;
  }): Promise<void> {
    if (!isStripeConfigured()) return;
    try {
      // A swap Stripe invoices at once (a change of interval restarts the period) is paid now or
      // refused: Stripe's default would keep the new price on an unpaid invoice (review RV-5).
      const updated = await updateStripeSubscription({
        subscriptionId: providerSubscriptionId,
        options: omitUndefined({
          priceId: providerPriceId,
          paymentBehavior: PLAN_CHANGE_PAYMENT_BEHAVIOR,
          idempotencyKey,
        }),
      });
      if (wasIdempotentReplay(updated)) {
        // Stripe answered this key's first response without applying the swap again. A failed
        // local write may have moved the subscription back since (compensatePlanChange) and
        // released the client's key, so the replay proves nothing about the price Stripe bills
        // now: set it once more, under no replayed key, before the caller writes the row.
        logger.warn({ providerSubscriptionId }, 'stripe.subscription.change_plan.replay_reapplied');
        await updateStripeSubscription({
          subscriptionId: providerSubscriptionId,
          options: { priceId: providerPriceId, paymentBehavior: PLAN_CHANGE_PAYMENT_BEHAVIOR },
        });
      }
    } catch (error) {
      logger.error({ error }, 'stripe.subscription.change_plan.failed');
      throw toPaymentProviderFailure(error);
    }
  }

  async compensateFailedCreate(providerSubscriptionId: string): Promise<void> {
    try {
      await cancelStripeSubscription({
        subscriptionId: providerSubscriptionId,
        cancelAtPeriodEnd: false,
      });
    } catch (compensationError) {
      logger.error(
        { error: compensationError, providerSubscriptionId },
        'stripe.subscription.create.compensation_failed',
      );
    }
  }

  async compensatePlanChange({
    providerSubscriptionId,
    previousProviderPriceId,
  }: {
    providerSubscriptionId: string;
    previousProviderPriceId: string;
  }): Promise<void> {
    try {
      await updateStripeSubscription({
        subscriptionId: providerSubscriptionId,
        options: {
          priceId: previousProviderPriceId,
        },
      });
    } catch (compensationError) {
      logger.error(
        { error: compensationError, providerSubscriptionId },
        'stripe.subscription.change_plan.compensation_failed',
      );
    }
  }
}

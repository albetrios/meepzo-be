import { z } from 'zod';
import { PAGINATION } from '@/shared/constants/pagination.constants.js';
import { trimmedString, trimmedStringMinMax } from '@/shared/utils/validation/validation.util.js';
import { publicIdPatternFor } from '@/shared/utils/identity/public-id.util.js';
import { PAYMENT_METHOD_ID_PATTERN } from './subscription.constants.js';

/**
 * The shape bound of the ignored `keep_channel_account_ids` (routes-final § 8.B.8), kept for one
 * release while the field is accepted and ignored (change-flowdm-no-limits SB1, D13).
 */
const KEEP_CHANNEL_ACCOUNT_IDS_MAX = 10;

/** Zod schema for the `:subscription_id` path param (get/update/change-plan/cancel/resume). */
export const subscriptionIdParamsDto = z
  .object({
    subscription_id: trimmedStringMinMax({ min: 1, max: 28 }),
  })
  .strict();

/**
 * Zod schema for the `:payment_method_id` path param of routes 105 and 106 (routes-final § 8.C, P78):
 * Stripe's `pm_…` card id, checked by shape here — a malformed one is a `400` naming the field.
 */
export const paymentMethodIdParamsDto = z
  .object({
    payment_method_id: z
      .string()
      .regex(PAYMENT_METHOD_ID_PATTERN, 'errors:validation.invalidPaymentMethodId'),
  })
  .strict();

/** Body of `POST /billing/payment-methods/:payment_method_id/default` (route 106): none — absent, `null` or `{}`. */
export const emptyPaymentMethodBodyDto = z.object({}).strict().nullish();

/** The billing interval on the wire — lowercase (change-billing-and-team K3); stored upper-case. */
const billingCycleDto = z.enum(['monthly', 'yearly']);

/**
 * Zod schema for `POST /api/v1/billing/subscriptions` request body (routes-final § 8.B BL14).
 * `is_trial` (a boolean) keeps today's shape check but is accepted and ignored for one release: no
 * new trial starts (change-flowdm-no-limits SB5, D13); release 2 stops accepting it.
 */
export const CreateSubscriptionDto = z
  .object({
    plan_id: trimmedString().max(255),
    billing_cycle: billingCycleDto,
    is_trial: z.boolean().optional(),
  })
  .strict();

/** Inferred input type from {@link CreateSubscriptionDto}. */
export type CreateSubscriptionInput = z.infer<typeof CreateSubscriptionDto>;

/**
 * Zod schema for `POST /api/v1/billing/subscriptions/:subscription_id/change-plan` — the target plan's
 * `public_id` and, optionally, the interval to move to (`billing_cycle`, default the subscription's
 * own — change-billing-and-team routes-final § 3.8). `keep_channel_account_ids` (0–10 `cha_…` ids, no
 * repeats) keeps today's shape check but is accepted and ignored: a move down keeps every account
 * (change-flowdm-no-limits SB1, D13).
 */
export const ChangePlanDto = z
  .object({
    plan_id: trimmedString().max(255),
    billing_cycle: billingCycleDto.optional(),
    keep_channel_account_ids: z
      .array(
        z.string().regex(publicIdPatternFor('channelAccount'), 'errors:validation.invalidPublicId'),
      )
      .max(KEEP_CHANNEL_ACCOUNT_IDS_MAX)
      .refine((identifiers) => new Set(identifiers).size === identifiers.length, {
        message: 'errors:validation.eachValueOnce',
      })
      .optional(),
  })
  .strict();

/** Inferred input type from {@link ChangePlanDto}. */
export type ChangePlanInput = z.infer<typeof ChangePlanDto>;

/**
 * Zod schema for the `GET /api/v1/billing/subscriptions/:subscription_id/change-plan/preview` query
 * (change-billing-and-team routes-final § 3.8): the target plan's `public_id` and, optionally, the
 * interval to move to (default the subscription's own) — change-plan's body without the ignored field.
 */
export const changePlanPreviewQueryDto = z
  .object({
    plan_id: trimmedString().max(255),
    billing_cycle: billingCycleDto.optional(),
  })
  .strict();

/** Validated query inferred from {@link changePlanPreviewQueryDto}. */
export type ChangePlanPreviewQueryInput = z.infer<typeof changePlanPreviewQueryDto>;

/**
 * Zod schema for the `GET /api/v1/billing/invoices` cursor pagination query. Invoices are proxied
 * from Stripe, so `after` is a Stripe invoice id (`in_*`) fed to Stripe's `starting_after`, and
 * `limit` is capped at Stripe's page maximum (MAX_LIMIT = 100).
 *
 * @remarks
 * `limit` is `.optional()` (not `.default`): a defaulted param serializes as `required` in the
 * OpenAPI document, which misdescribes an optional parameter. The default is applied in the
 * service instead.
 */
export const listInvoicesQueryDto = z
  .object({
    after: z.string().max(512).optional(),
    limit: z.coerce.number().int().min(1).max(PAGINATION.MAX_LIMIT).optional(),
  })
  .strict();

/** Validated query inferred from {@link listInvoicesQueryDto}. */
export type ListInvoicesQueryInput = z.infer<typeof listInvoicesQueryDto>;

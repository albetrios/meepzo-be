import type {
  ChangePlanPreview,
  ChangePlanPreviewOutput,
  PlanAccess,
  PlanAccessOutput,
} from './subscription.types.js';
import { moneyFromCents } from './billing-account.serializer.js';

/** A timestamp as the row carries it: a `Date` or its text form. */
type RowTimestamp = Date | string;

/**
 * Subscription row fields exposed to API consumers. Mirrors the live Drizzle row but with
 * the public-id rename baked in and every leak-class field excluded — see sec-T finding #17
 * and sec-re-07 (plan public id surfaced after the prior strip-only fix dropped the bigserial
 * plan reference with no substitute).
 */
interface SubscriptionRow {
  public_id: string;
  status: string;
  billing_cycle: string;
  current_period_start: RowTimestamp;
  current_period_end: RowTimestamp;
  trial_end: RowTimestamp | null;
  cancel_at_period_end: boolean;
  canceled_at: RowTimestamp | null;
  provider: string | null;
  /** Joined `billing.plans.public_id` — surfaced as `plan_id` in the response (sec-re-07). */
  plan_public_id: string | null;
  /** BL5: the scheduled plan's public id (joined), `null` with no scheduled change. */
  scheduled_plan_public_id?: string | null;
  scheduled_change_at?: RowTimestamp | null;
  /** The interval the scheduled change moves to (change-billing-and-team D10); `null` reads as `billing_cycle`. */
  scheduled_billing_cycle?: string | null;
  created_at: RowTimestamp;
  updated_at: RowTimestamp;
}

/**
 * The move down waiting for the period end (8.B.6), or `null`: the plan, the interval it moves to
 * (lowercase on the wire, change-billing-and-team K3, D10 — a change scheduled before the column
 * moves on the row's own interval) and when. No kept accounts: a move down keeps every account
 * (change-flowdm-no-limits SB1), so `keep_channel_account_ids` left the answer.
 */
function serializeScheduledChange(row: SubscriptionRow) {
  if (!(row.scheduled_plan_public_id && row.scheduled_change_at)) return null;
  const scheduledBillingCycle = row.scheduled_billing_cycle ?? row.billing_cycle;
  return {
    plan_id: row.scheduled_plan_public_id,
    billing_cycle: scheduledBillingCycle.toUpperCase() === 'YEARLY' ? 'yearly' : 'monthly',
    change_at: toIsoString(row.scheduled_change_at),
  };
}

function toIsoString(value: RowTimestamp | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  return value;
}

function serializeOne<T extends SubscriptionRow>(row: T) {
  return {
    // sec-T #17: emit the 21-char public_id, NOT the internal bigserial. The
    // bigserial `id`, the bigserial `organization_id`, the bigserial
    // `created_by_user_id` / `updated_by_user_id`, the Stripe-side
    // `provider_subscription_id` / `provider_customer_id`, and the internal
    // `last_stripe_event_created_at` watermark are all DROPPED — they leak
    // platform growth (sequential ids), correlate to Stripe customer activity
    // (Stripe SDKs treat `cus_*`/`sub_*` as private), and reveal worker
    // ordering state. Public consumers join on `public_id` only.
    id: row.public_id,
    status: row.status,
    billing_cycle: row.billing_cycle,
    current_period_start: toIsoString(row.current_period_start),
    current_period_end: toIsoString(row.current_period_end),
    trial_end: toIsoString(row.trial_end),
    cancel_at_period_end: row.cancel_at_period_end,
    canceled_at: toIsoString(row.canceled_at),
    // Provider is kept as a string literal (e.g. `"stripe"`) so callers can
    // route conditional UI without ever seeing the Stripe object ids.
    provider: row.provider,
    // sec-re-07: surface the joined `billing.plans.public_id` as the documented
    // `plan_id` public field. sec-T #17 correctly stripped the bigserial
    // plan_id, but left clients without ANY plan reference in the response —
    // ChangePlanDto round-trips that they could no longer verify against.
    // Defensive `?? null` keeps the contract stable when an unexpectedly
    // joined row carries `undefined`.
    plan_id: row.plan_public_id ?? null,
    // No seat counters: a team has any number of members (change-flowdm-no-limits SB4).
    // feat-instagram-dm-sending 8.B.6: the move down waiting for the period end, and the trial.
    scheduled_change: serializeScheduledChange(row),
    is_trial: row.status === 'TRIALING',
    created_at: toIsoString(row.created_at),
    updated_at: toIsoString(row.updated_at),
  };
}

/**
 * Strip-only response serializer for `billing.subscriptions` rows that drops every
 * internal bigserial, every Stripe-side id, and the watermark column before reaching
 * the client (sec-T finding #17 — replaces the prior identity passthrough).
 */
export const SubscriptionSerializer = {
  one(row: SubscriptionRow) {
    return serializeOne(row);
  },
  many(rows: readonly SubscriptionRow[]) {
    return rows.map((row) => serializeOne(row));
  },
};

/**
 * Serializes route SB3's change preview (change-billing-and-team routes-final § 3.6): snake_case
 * keys, the target plan's public id as `plan_id`, an ISO 8601 `takes_effect_at`, and both amounts as
 * two-place decimal strings in the workspace currency's major unit (K1) — the provider's minor
 * units never reach the answer.
 */
export function serializeChangePlanPreview(preview: ChangePlanPreview): ChangePlanPreviewOutput {
  return {
    plan_id: preview.planPublicId,
    billing_cycle: preview.billingCycle,
    currency: preview.currency,
    direction: preview.direction,
    takes_effect: preview.takesEffect,
    takes_effect_at: preview.takesEffectAt.toISOString(),
    amount_due_now: moneyFromCents(preview.amountDueNowInMinorUnits),
    recurring_amount: Number(preview.recurringAmount).toFixed(2),
  };
}

/**
 * Serializes an organization's {@link PlanAccess} into the public `plan_access` body
 * (`active_organization.plan_access` on `GET /auth/me/context` and the organization switches,
 * routes-final BL16): snake_case keys, an ISO 8601 `grace_ends_at` (`null` when the organization is
 * `active`) and `trial_ends_at` (`null` unless a trial runs), the plan (`{ id, name }`), its typed
 * `features` and `is_plan_choice_required` (BL24).
 */
export function serializePlanAccess(access: PlanAccess): PlanAccessOutput {
  return {
    state: access.state,
    grace_ends_at: toIsoString(access.graceEndsAt),
    trial_ends_at: toIsoString(access.trialEndsAt),
    plan: access.plan ? { id: access.plan.publicId, name: access.plan.name } : null,
    features: access.features,
    is_plan_choice_required: access.isPlanChoiceRequired,
  };
}

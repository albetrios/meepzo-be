import type { ChangePlanDirection } from './subscription-plan-change.util.js';
import type { PlanFeatures } from '@/domains/billing/sub-domains/plan/plan.types.js';
import type { PlanSwitchKey } from '@/domains/billing/sub-domains/plan/plan.constants.js';
import type { EntitlementOverrideEntry } from '@/domains/billing/sub-domains/entitlement/entitlement-override.util.js';
/** MVCC token and provider watermark used to guard an authoritative same-second reconciliation. */
export interface StripeSubscriptionOrderingState {
  version: string;
  watermark: Date | null;
  status: string;
}

/**
 * The subscription fields a Stripe sync can change that the public JSON shows — compared before and
 * after a sync so an event is emitted only when a customer-visible field moved.
 */
export interface SubscriptionPublicState {
  status: string;
  cancel_at_period_end: boolean;
  canceled_at: Date | null;
  current_period_start: Date;
  current_period_end: Date;
  plan_id: number;
}

/**
 * A Stripe-backed row before a webhook sync or cancel (routes-final § 8.D BL22): its public state
 * plus what decides the plan-state case — the trial end, the scheduled move down and the billing
 * cycle. No kept accounts: `downgrade_keep` is no longer read (change-flowdm-no-limits SW3).
 */
export interface StripeSubscriptionPriorState extends SubscriptionPublicState {
  billing_cycle: string;
  trial_end: Date | null;
  scheduled_plan_id: number | null;
  /**
   * The interval the scheduled change moves to (change-billing-and-team D10); `null` with no
   * scheduled change, or on one scheduled before the column (read as the row's `billing_cycle`).
   */
  scheduled_billing_cycle: string | null;
}

/** Repository-level input for {@link SubscriptionRepository.create} — already-resolved numeric IDs. */
export interface SubscriptionCreateData {
  organization_id: number;
  plan_id: number;
  billing_cycle: string;
  status?: string;
  current_period_start: Date;
  current_period_end: Date;
  trial_end?: Date;
  /**
   * Set only by the Stripe `customer.subscription.deleted` tombstone path
   * (audit-#1) when materialising a CANCELED row whose local subscription never
   * existed. The regular create paths leave this unset (defaults to `NULL`).
   */
  /** `null` clears it (a resumed subscription). */
  canceled_at?: Date | null;
  /**
   * Set alongside {@link canceled_at} on the deletion tombstone path so the
   * CANCELED row is unambiguously terminal. Defaults to `false` for every other
   * create path.
   */
  cancel_at_period_end?: boolean;
  created_by_user_id?: number;
  provider?: string;
  provider_subscription_id?: string;
  provider_customer_id?: string;
  /**
   * Initial watermark for the Stripe-event reconciliation guard. Set to `new Date()`
   * by the HTTP `create()` path when Stripe accepted the subscription (sec-B2) so a
   * late-arriving `customer.subscription.created` whose `created` timestamp is older
   * than this value cannot clobber the row. Unset when Stripe is not configured.
   */
  last_stripe_event_created_at?: Date;
}

/**
 * Partial update set for {@link SubscriptionRepository.update} and the
 * webhook-driven sync paths; all fields are optional so callers can apply
 * narrow patches.
 */
export interface SubscriptionUpdateData {
  cancel_at_period_end?: boolean;
  status?: string;
  /** `null` clears it (a resumed subscription). */
  canceled_at?: Date | null;
  current_period_start?: Date;
  current_period_end?: Date;
  plan_id?: number;
  billing_cycle?: string;
  /** BL5 (P77): the plan a move down goes to at the period end; `null` clears the scheduled change. */
  scheduled_plan_id?: number | null;
  /** When the scheduled change applies (the period end); set exactly with `scheduled_plan_id`. */
  scheduled_change_at?: Date | null;
  /**
   * The interval the scheduled change moves to (`MONTHLY` | `YEARLY`, change-billing-and-team D10);
   * set only with `scheduled_plan_id`, `null` clears it with the plan.
   */
  scheduled_billing_cycle?: 'MONTHLY' | 'YEARLY' | null;
  /**
   * BL6: the `cha_…` ids kept active after the move down — only ever written `null` since
   * change-flowdm-no-limits SB1 (a move down keeps every account); the column goes in release 2.
   */
  downgrade_keep?: null;
  updated_at?: Date;
  /**
   * Set by HTTP-side mutations (`cancel`/`resume`/`changePlan`) to `new Date()` so a
   * stale Stripe event delivered later cannot regress the row state (sec-B3). The
   * webhook-driven `syncFromStripeProviderSubscription` path sets this from the event's
   * own `created` timestamp instead — both write through the same column but only the
   * HTTP path uses the current wall clock.
   */
  last_stripe_event_created_at?: Date;
}

/**
 * An organization's plan state (owner decision D3, 2026-10-17; routes-final BL3): `active` on a live
 * plan — Free never ends — (and always while `LAPSED_PLAN_READ_ONLY_ENABLED` is off, and for a PERSONAL
 * organization), `grace` while a lapsed paid plan's dunning grace runs, `read_only` once it has ended
 * or a cancelled paid plan passed its period end — the automation writes under
 * `/api/v1/app/automations` are then refused (launch D27).
 */
export type PlanAccessState = 'active' | 'grace' | 'read_only';

/**
 * An organization's plan entitlement (routes-final BL2) — the one plan read every decision uses:
 * the state, its dates, the plan the organization's features come from and those typed features.
 * Produced by `resolvePlanAccess`.
 */
export interface PlanAccess {
  state: PlanAccessState;
  /** When the grace ends (`grace`) or ended, i.e. when read-only began (`read_only`); `null` when `active`. */
  graceEndsAt: Date | null;
  /** When the trial ends while the subscription is `TRIALING`; `null` otherwise. */
  trialEndsAt: Date | null;
  /**
   * The plan whose features apply — the subscription's plan, or Free when there is none or it no
   * longer grants its plan; `null` only when the catalog holds no Free plan.
   */
  plan: { publicId: string; name: string } | null;
  /**
   * That plan's typed features (BL12) with the organization's active overrides laid over them
   * (P270); `null` exactly when `plan` is.
   */
  features: PlanFeatures | null;
  /**
   * The feature switches the plan row whose features apply did not carry, so they read their
   * entitlement registry default — off (change-plan-gates P19, P36); empty when the row carried every
   * switch, and always empty with no plan. An override on one of them still wins.
   */
  defaultedKeys: PlanSwitchKey[];
  /**
   * The organization's overrides in force now (P270) — already laid over `features`; empty when
   * none. Listed so `GET /billing/entitlements` can name them.
   */
  overrides: EntitlementOverrideEntry[];
  /**
   * BL24 (P80): the live subscription points at a switched-off plan (Starter, Growth, Pro) — the
   * organization is held to Free's features until it picks Creator or Studio.
   */
  isPlanChoiceRequired: boolean;
}

/**
 * Public `plan_access` body — `active_organization.plan_access` on `GET /auth/me/context` and the two
 * organization switches (routes-final BL16, 8.B.6).
 */
export interface PlanAccessOutput {
  state: PlanAccessState;
  /** ISO 8601 timestamp; `null` when `state` is `active`. */
  grace_ends_at: string | null;
  /** ISO 8601 timestamp — when the 7-day trial ends while it runs; `null` otherwise (BL3). */
  trial_ends_at: string | null;
  /** The plan whose features apply (`pln_…` id and name); `null` only with no Free plan in the catalog. */
  plan: { id: string; name: string } | null;
  /** That plan's typed features (8.A.6); `null` exactly when `plan` is. */
  features: PlanFeatures | null;
  /** `true` while the live subscription is on a switched-off plan — "Choose Creator or Studio" (BL24). */
  is_plan_choice_required: boolean;
}

/**
 * The accounts port (routes-final § 8.10): billing never reads app tables — the app's channel account
 * service implements this and the composition roots wire it (`wireChannelAccounts`). Read by route 108
 * (`channel_accounts_count`) only: route 103 no longer checks kept accounts (change-flowdm-no-limits
 * SB1) and route 102 no longer starts a trial over the accounts (SB5, SB6).
 */
export interface BillingChannelAccountsPort {
  /** How many not-revoked channel accounts the organization has. */
  countConnectedChannelAccounts(options: { organizationPublicId: string }): Promise<number>;
}

/** A plan row as the plan entitlement reads it (its features parsed, BL12). */
export interface PlanAccessPlan {
  public_id: string;
  name: string;
  /** `false` for a switched-off row (Starter, Growth, Pro — BL24). */
  is_active: boolean;
  /**
   * The amount of every one of the plan's prices (`billing.plan_prices`, every currency, interval
   * and state) — what `isPaidPlan` decides "paid" from; empty for Free.
   */
  prices: { amount: string }[];
  features: PlanFeatures;
  /**
   * The feature switches the stored row lacked, filled with their registry default (off) before the
   * strict parse (change-plan-gates P19); empty when it carried every switch.
   */
  defaulted_keys: PlanSwitchKey[];
}

/**
 * What an organization's plan entitlement is decided from — read by
 * `SubscriptionRepository.findPlanAccessSubject` in one query.
 */
export interface PlanAccessSubject {
  organization: { type: string };
  /**
   * The organization's current subscription: its live (non-terminal) row when it has one, else its
   * most recent; `null` when it never had one.
   */
  subscription: {
    status: string;
    current_period_end: Date;
    trial_end: Date | null;
    /** The subscription's plan; `null` only when the plan row is gone. */
    plan: PlanAccessPlan | null;
  } | null;
  /** The catalog's Free plan (active, priced zero on both cycles); `null` when there is none. */
  freePlan: PlanAccessPlan | null;
  /**
   * The organization's stored, not-deleted entitlement overrides (P270), expired ones included —
   * read in the same query; `resolvePlanAccess` keeps those in force.
   */
  overrides: EntitlementOverrideEntry[];
}

/**
 * What a plan or interval change would do, computed without making it (change-billing-and-team D9,
 * routes-final § 3.6) — `SubscriptionService.previewChangePlan`'s answer, before serialization.
 */
export interface ChangePlanPreview {
  /** The target plan's public id. */
  planPublicId: string;
  /** The interval the change moves to. */
  billingCycle: 'monthly' | 'yearly';
  /** The workspace currency every amount is in (K2). */
  currency: string;
  direction: ChangePlanDirection;
  /** `now` for a move up or a take-back; `period_end` for a move down. */
  takesEffect: 'now' | 'period_end';
  /** When it takes effect: the preview's own time (`now`) or the current period's end. */
  takesEffectAt: Date;
  /** What the provider charges at once, in the currency's minor unit (cents, paise); `0` when nothing is. */
  amountDueNowInMinorUnits: number;
  /** The target plan's price per interval, a two-place decimal string (`0.00` for Free). */
  recurringAmount: string;
}

/** The public body of the change preview (routes-final § 3.6) — snake_case, amounts as decimal strings (K1). */
export interface ChangePlanPreviewOutput {
  plan_id: string;
  billing_cycle: 'monthly' | 'yearly';
  currency: string;
  direction: ChangePlanDirection;
  takes_effect: 'now' | 'period_end';
  takes_effect_at: string;
  amount_due_now: string;
  recurring_amount: string;
}

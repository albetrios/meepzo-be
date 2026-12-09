import type { PlanFeatures } from '@/domains/billing/sub-domains/plan/plan.types.js';
import type {
  PlanAccess,
  PlanAccessState,
} from '@/domains/billing/sub-domains/subscription/subscription.types.js';
import type {
  EntitlementKey,
  EntitlementLimitKey,
  EntitlementOverrideKey,
  EntitlementSwitchKey,
} from './entitlement.constants.js';

/**
 * One plan gate a write route declares (change-plan-gates RG1) — typed from the registry, so an
 * unknown key fails to compile: `read_only` (the one route guard refuses a read-only organization,
 * `403 organization_read_only`), `feature:<switch key>` (a plan feature switch the route's work
 * needs) or `limit:<limit key>` (a plan limit it counts against).
 */
export type PlanGate =
  | 'read_only'
  | `feature:${EntitlementSwitchKey}`
  | `limit:${EntitlementLimitKey}`;

/**
 * A write route's plan-gate declaration (change-plan-gates RG1) — `config.planGate` on every
 * non-`GET` route: the gates it meets, or the one-line reason it meets none (`open`). Exactly one
 * of the two.
 */
export type PlanGateDeclaration =
  | { gates: readonly [PlanGate, ...PlanGate[]]; open?: never }
  | { open: string; gates?: never };

/**
 * Where a resolved entitlement value came from (change-plan-gates EN2, P19) — the merge order:
 * `override` (an active organization override set it) → `plan` (the plan row carried it) →
 * `default` (the registry default filled it).
 */
export type EntitlementSource = 'override' | 'plan' | 'default';

/** One resolved registry key: its value and where it came from (EN2). */
export interface EntitlementResolvedValue<Value> {
  value: Value;
  source: EntitlementSource;
}

/**
 * Every registry key resolved (EN2): a switch is on or off; a limit is a whole number, or `null` for
 * unlimited (seats by default, D55; and every limit with no plan in the catalog).
 */
export type EntitlementSnapshotValues = {
  [Key in EntitlementSwitchKey]: EntitlementResolvedValue<boolean>;
} & {
  [Key in EntitlementLimitKey]: EntitlementResolvedValue<number | null>;
};

/**
 * An organization's resolved entitlement (change-plan-gates EN2, P24) — what `resolve` answers from
 * the one plan read: the plan state and its dates, the plan, and every registry key with its source.
 * `can` and `limit` read it; a caller with several gates passes it on instead of reading again (K2).
 */
export interface EntitlementSnapshot {
  state: PlanAccessState;
  /** When the grace ends (`grace`) or ended (`read_only`); `null` when `active`. */
  graceEndsAt: Date | null;
  /** When the trial ends while it runs; `null` otherwise. */
  trialEndsAt: Date | null;
  /** The plan whose features apply; `null` only with no Free plan in the catalog. */
  plan: { publicId: string; name: string } | null;
  /** Every registry key's value and source. */
  values: EntitlementSnapshotValues;
  /** The plan read the snapshot was built from (features, overrides in force, plan choice). */
  planAccess: PlanAccess;
}

/** The source of every registry key, keyed by key — `sources` on `GET /billing/entitlements` (EN6). */
export type EntitlementSourcesOutput = Record<EntitlementKey, EntitlementSource>;

/**
 * Public body of one organization entitlement override (plan-gating close, P270) — the admin
 * list, set and remove answer it.
 */
export interface EntitlementOverrideOutput {
  /** `ovr_…` */
  id: string;
  /** The organization's `org_…` id. */
  organization_id: string;
  key: EntitlementOverrideKey;
  /**
   * A boolean — every settable key is a switch (change-flowdm-no-limits EN5). A number only on a
   * row the previous release stored for a retired limit key during the rollout (EN4); the plan read
   * skips such a row.
   */
  value: boolean | number;
  /** ISO 8601; `null` = no end. */
  expires_at: string | null;
  /** Whether it is in force now (not removed and not past `expires_at`). */
  is_active: boolean;
  reason: string;
  created_at: string;
  updated_at: string;
}

/** One limit with what the organization uses of it (`GET /billing/entitlements`, P271). */
export interface EntitlementLimitOutput {
  used: number;
  /** The plan's limit after overrides; `null` = unlimited (or no plan in the catalog). */
  limit: number | null;
}

/**
 * Public body of `GET /api/v1/billing/entitlements` (plan-gating close, P271): the organization's
 * plan state, the plan, its features after overrides, each limit with its usage, the dates and the
 * overrides in force.
 */
export interface EntitlementsOutput {
  state: PlanAccessState;
  /** The plan whose features apply (`pln_…` and name); `null` only with no Free plan in the catalog. */
  plan: { id: string; name: string } | null;
  /** The typed features with the active overrides laid over them; `null` exactly when `plan` is. */
  features: PlanFeatures | null;
  limits: {
    /**
     * This period's DMs — the count only, sending has no month limit (change-flowdm-no-limits EN7,
     * D9); `resets_on` (`YYYY-MM-DD`) is the next 1st of the organization's month, or the billing
     * period's end with `BILLING_PERIOD_COUNTERS_ENABLED`.
     */
    direct_messages: { used: number; resets_on: string };
    /**
     * Channel accounts in the plan — the count only, there is no account cap
     * (change-flowdm-no-limits EN7).
     */
    channel_accounts: { used: number };
    /** Members (active + invited) against the plan's seats (`null` = unlimited, D55). */
    seats: EntitlementLimitOutput;
  };
  /** ISO 8601 — while a trial runs; `null` otherwise. */
  trial_ends_at: string | null;
  /** ISO 8601 — when the grace ends (`grace`) or ended (`read_only`); `null` when `active`. */
  grace_ends_at: string | null;
  is_plan_choice_required: boolean;
  /** The overrides in force now (their keys are already in `features`). */
  overrides: { key: EntitlementOverrideKey; expires_at: string | null }[];
  /**
   * Where each registry key's value came from (change-plan-gates EN6): `override`, `plan` or
   * `default` — the 12 switches (`audit_log` among them) and `seats`.
   */
  sources: EntitlementSourcesOutput;
}

/** What the app reports of an organization's use of its plan — billing's usage port (P271). */
export interface EntitlementPlanUsage {
  /** DMs sent this period (the organization's month count, or its quota period's). */
  directMessagesUsed: number;
  /**
   * When the count starts again, `YYYY-MM-DD` — the next 1st, or the billing period's end with
   * `BILLING_PERIOD_COUNTERS_ENABLED`.
   */
  directMessagesResetsOn: string;
  /** Channel accounts in the plan (active, not stopped by the plan). */
  channelAccountsUsed: number;
}

import {
  ORGANIZATION_CURRENCIES,
  type OrganizationCurrency,
} from '@/domains/tenancy/sub-domains/organization/organization.constants.js';

/**
 * The plan switches that are PRO (plan:L2088, P83): on for Creator and Studio, off on Free except
 * `broadcasts` and `segments` (on for Free since change-plan-gates P13). "PRO" is a label for these
 * switches, not a field — each is its own key in `features.feature_switches`.
 */
export const PRO_PLAN_FEATURE_KEYS = [
  'email_ask',
  'phone_ask',
  'reply_like_person',
  'multiple_public_reply_lines',
  'message_versions',
  'broadcasts',
  'segments',
  'past_comments',
  'extra_delay',
] as const;

/**
 * Every feature key a plan row switches on or off (routes-final BL12, P83) — one boolean per key in
 * `billing.plans.features.feature_switches`, exactly this set.
 *
 * @remarks
 * The PRO switches ({@link PRO_PLAN_FEATURE_KEYS}) plus the channel features every plan has
 * (`starter_questions`, `mark_seen`). The channel-account capability list (`CHANNEL_FEATURES`,
 * iteration row R5, routes-final CA11) names the plan switch each feature reads; a unit test added
 * with that list pins that the two sets agree. A key added here is a new billing migration that
 * writes the switch into every plan row — the typed read refuses a row without it.
 */
export const PLAN_FEATURE_KEYS = [
  ...PRO_PLAN_FEATURE_KEYS,
  'starter_questions',
  'mark_seen',
] as const;

/** One of {@link PLAN_FEATURE_KEYS}. */
export type PlanFeatureKey = (typeof PLAN_FEATURE_KEYS)[number];

/**
 * The core plan switches (change-flowdm-no-limits PL4, D26) — features of the workspace itself, not of
 * a connected channel: `audit_log`, the organization's audit-log list.
 *
 * @remarks
 * Kept apart from {@link PLAN_FEATURE_KEYS}, which the channel-account capability list pins to the
 * channel features. Release 1 only teaches the plan read the key (off by default — no stored row and
 * no seed writes it), so release 2 can write `audit_log: true` into Studio while release-1 code still
 * runs; the gate on the audit-log list is release 2 too (D16).
 */
export const PLAN_CORE_FEATURE_KEYS = ['audit_log'] as const;

/** One of {@link PLAN_CORE_FEATURE_KEYS}. */
export type PlanCoreFeatureKey = (typeof PLAN_CORE_FEATURE_KEYS)[number];

/**
 * Every switch a plan row's `features.feature_switches` may carry, in registry order: the channel
 * features ({@link PLAN_FEATURE_KEYS}) then the core ones ({@link PLAN_CORE_FEATURE_KEYS}).
 */
export const PLAN_SWITCH_KEYS = [...PLAN_FEATURE_KEYS, ...PLAN_CORE_FEATURE_KEYS] as const;

/** One of {@link PLAN_SWITCH_KEYS}. */
export type PlanSwitchKey = (typeof PLAN_SWITCH_KEYS)[number];

/**
 * The value a feature switch a plan row lacks reads (change-plan-gates P19): `false`, off — the one
 * default of `billing.plans.features`; the two stored limit keys have none (P36, PL3).
 *
 * @remarks
 * Filled by `parsePlanFeaturesWithDefaults` (`plan-features.util.ts`) before the strict parse, and
 * the entitlement registry builds its switch entries' `default` from this same constant, so the plan
 * read and the registry cannot disagree.
 */
export const PLAN_FEATURE_SWITCH_DEFAULT = false;

/**
 * The highest `channel_accounts_max` a plan row may carry (routes-final BL12) — it bounds only the
 * write shape (`planFeaturesWriteSchema`) until release 2 strips the key: no read answers the key
 * and no override sets it (change-flowdm-no-limits PL3, PLC4).
 */
export const PLAN_CHANNEL_ACCOUNTS_MAX_LIMIT = 100;

/**
 * The currencies a plan is priced in (`billing.plan_prices.currency`, change-billing-and-team D1,
 * D2), in the order the plan read lists them: INR before USD — the workspace currencies
 * (`ORGANIZATION_CURRENCIES`, D3), one list, since a workspace is charged in its own currency (K2).
 */
export const PLAN_PRICE_CURRENCIES = ORGANIZATION_CURRENCIES;

/** One of {@link PLAN_PRICE_CURRENCIES} — the same union as the workspace currency. */
export type PlanPriceCurrency = OrganizationCurrency;

/**
 * The billing intervals a plan is priced on, stored upper-case as `billing.subscriptions` stores
 * them (`billing.plan_prices.billing_cycle`), in the order the plan read lists them: monthly first.
 * The wire spells them lower-case (routes-final K3).
 */
export const PLAN_PRICE_BILLING_CYCLES = ['MONTHLY', 'YEARLY'] as const;

/** One of {@link PLAN_PRICE_BILLING_CYCLES}. */
export type PlanPriceBillingCycle = (typeof PLAN_PRICE_BILLING_CYCLES)[number];

/**
 * The currency of the plan read's single price fields (`price_monthly`, `price_yearly`,
 * `currency` — kept USD for compatibility, D6) and of the seeds' plan ordering.
 *
 * @remarks
 * Every caller that picks a price passes a currency down to `getProviderPriceId` and the change-plan
 * comparison. Subscribe and change-plan pass the workspace's own currency
 * (`tenancy.organizations.currency`, change-billing-and-team R2, K2); the plan read keeps this one.
 */
export const DEFAULT_PLAN_PRICE_CURRENCY: PlanPriceCurrency = 'USD';

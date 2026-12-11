import { z } from 'zod';
import {
  PLAN_CHANNEL_ACCOUNTS_MAX_LIMIT,
  PLAN_CORE_FEATURE_KEYS,
  PLAN_FEATURE_KEYS,
  type PlanCoreFeatureKey,
  type PlanFeatureKey,
  type PlanPriceCurrency,
} from './plan.constants.js';

const featureSwitchShape = Object.fromEntries(
  PLAN_FEATURE_KEYS.map((key) => [key, z.boolean()]),
) as Record<PlanFeatureKey, z.ZodBoolean>;

const optionalCoreSwitchShape = Object.fromEntries(
  PLAN_CORE_FEATURE_KEYS.map((key) => [key, z.boolean().optional()]),
) as Record<PlanCoreFeatureKey, z.ZodOptional<z.ZodBoolean>>;

const messageMonthLimitSchema = z.number().int().min(0);
const channelAccountsMaxSchema = z.number().int().min(1).max(PLAN_CHANNEL_ACCOUNTS_MAX_LIMIT);

/**
 * The typed `billing.plans.features` as every plan read sees it (routes-final BL12, P83;
 * change-flowdm-no-limits PL3, PL4): priority support and one on / off switch per key of
 * `PLAN_SWITCH_KEYS` — no limit.
 *
 * @remarks
 * `.strict()` at both levels: an unknown key or a missing channel switch is a loud error, never a
 * silent default (the read fills every switch a row lacks with its default before this parse —
 * `parsePlanFeaturesWithDefaults`). The two old limit keys are **optional** (change-flowdm-no-limits
 * PL3, D12): release 2 strips them from the stored rows while release-1 code still runs, so the read
 * must accept a row without them. Both have left the read with their last reader
 * (`message_month_limit` in PLC3, `channel_accounts_max` in PLC4): a row that still carries one is
 * checked as before and the key is dropped from the parsed features, so no answer and no reader sees
 * it. The core
 * switches (`audit_log`) are optional in the type too, because no release-1 row, seed or test plan
 * carries them (PL4): the plan read always fills them, and every reader treats a missing one as the
 * switch default, off. Writes use {@link planFeaturesWriteSchema}.
 */
export const planFeaturesSchema = z
  .object({
    message_month_limit: messageMonthLimitSchema.optional(),
    channel_accounts_max: channelAccountsMaxSchema.optional(),
    has_priority_support: z.boolean(),
    feature_switches: z.object({ ...featureSwitchShape, ...optionalCoreSwitchShape }).strict(),
  })
  .strict()
  .transform(
    ({
      message_month_limit: _retiredMessageMonthLimit,
      channel_accounts_max: _retiredChannelAccountsMax,
      ...features
    }) => features,
  );

/** A plan's typed features as read — the output of {@link planFeaturesSchema}. */
export type PlanFeatures = z.infer<typeof planFeaturesSchema>;

/**
 * A plan's features as a stored row may carry them — the input of {@link planFeaturesSchema}: the
 * read's shape plus the stored `message_month_limit` and `channel_accounts_max` it drops
 * (change-flowdm-no-limits PL3). The
 * type of the `billing.plans.features` column; a row is only ever used after the plan read parses it.
 */
export type PlanFeaturesStored = z.input<typeof planFeaturesSchema>;

/**
 * The typed `billing.plans.features` a write must carry (change-flowdm-no-limits PL3, PL4): both
 * limit keys required and every channel switch, the core switches optional.
 *
 * @remarks
 * Until release 2, `chk_plans_features` requires `message_month_limit` and `channel_accounts_max` in
 * every stored row, so the reference seed and the test plan factory write them — nothing reads them
 * (change-flowdm-no-limits PLC3, PLC4); `PLAN_CHANNEL_ACCOUNTS_MAX_LIMIT` bounds only this write
 * shape. No release-1 row writes a core switch: the code running before release 1
 * reads `feature_switches` strictly and would refuse it. Parsed by the seed before every insert.
 */
export const planFeaturesWriteSchema = z
  .object({
    message_month_limit: messageMonthLimitSchema,
    channel_accounts_max: channelAccountsMaxSchema,
    has_priority_support: z.boolean(),
    feature_switches: z.object({ ...featureSwitchShape, ...optionalCoreSwitchShape }).strict(),
  })
  .strict();

/** A plan's typed features as written — inferred from {@link planFeaturesWriteSchema}. */
export type PlanFeaturesWrite = z.infer<typeof planFeaturesWriteSchema>;

/**
 * One price of a plan on the wire (change-billing-and-team routes-final § 1.6): a currency, an
 * interval (lower-case, K3) and two-place decimal amounts in the currency's major unit (K1).
 */
export interface PlanPriceOutput {
  currency: PlanPriceCurrency;
  billing_cycle: 'monthly' | 'yearly';
  /** The whole interval's price — a yearly price is the whole year. */
  amount: string;
  /** The price per month: `amount` for monthly, `amount` ÷ 12 (two decimals) for yearly. */
  amount_per_month: string;
}

/**
 * Public response shape for plan endpoints (routes-final 8.A.6). Uses the plan's `public_id` as `id`
 * and emits ISO-string timestamps so the type is JSON-safe over the wire.
 *
 * @remarks
 * The single price fields (`price_monthly`, `price_yearly`, `price_yearly_per_month`, `currency`)
 * come from the plan's active USD prices and stay USD for compatibility (change-billing-and-team D6);
 * `prices` lists every active price, INR before USD, monthly before yearly — Free answers `[]`.
 */
export interface PlanOutput {
  id: string;
  name: string;
  description: string | null;
  price_monthly: string;
  /** Null when the plan does not offer annual billing. */
  price_yearly: string | null;
  /** `price_yearly` ÷ 12, two decimals (BL13); null when the plan does not offer annual billing. */
  price_yearly_per_month: string | null;
  /** Available purchase intervals. */
  billing_cycles: ('monthly' | 'yearly')[];
  currency: string;
  /** Every active price of the plan in every currency (change-billing-and-team D6). */
  prices: PlanPriceOutput[];
  is_active: boolean;
  /** The typed features (BL12, P83). */
  features: PlanFeatures;
  created_at: string;
  updated_at: string;
}

import type { PlanAccess, SubscriptionUpdateData } from './subscription.types.js';
import {
  findActivePlanPrice,
  type PlanPriceFields,
} from '@/domains/billing/sub-domains/plan/plan.service.js';
import type { PlanPriceCurrency } from '@/domains/billing/sub-domains/plan/plan.constants.js';

/**
 * The columns of a scheduled move down, cleared (BL5) — by route 103's up move and release, and by
 * the Stripe webhook when the move is applied at the period end (§ 8.D BL22). The scheduled interval
 * (change-billing-and-team D10) clears with the plan.
 *
 * @remarks
 * `downgrade_keep` is never written with a pick any more (change-flowdm-no-limits SB1): a move down
 * keeps every account, so there is no pick to store. It is still cleared here, because `chk_subs_downgrade_keep` allows it only with
 * a scheduled plan, and a move down scheduled before the release may still carry one until it
 * applies; release 2 drops the column.
 */
export const CLEARED_SCHEDULED_CHANGE = {
  scheduled_plan_id: null,
  scheduled_change_at: null,
  scheduled_billing_cycle: null,
  downgrade_keep: null,
} as const satisfies SubscriptionUpdateData;

/**
 * How route 103 changes a plan (routes-final § 8.B BL15): `up` at once (a dearer plan, or leaving a
 * switched-off one — BL24), `down` at the period end (a cheaper paid plan or Free — BL5), `release`
 * (the current plan again — the scheduled move is taken back).
 */
export type ChangePlanDirection = 'up' | 'down' | 'release';

/** The plan fields the direction is decided from: its id, its state and its prices. */
interface ChangePlanPlan {
  id: number;
  is_active: boolean;
  prices: readonly PlanPriceFields[];
}

/** The plan's offered amount in `currency` on `billingCycle`; `0` when it has none (Free). */
function priceForCycle({
  plan,
  currency,
  billingCycle,
}: {
  plan: ChangePlanPlan;
  currency: PlanPriceCurrency;
  billingCycle: 'monthly' | 'yearly';
}): number {
  return Number(findActivePlanPrice({ plan, currency, billingCycle })?.amount ?? 0);
}

/**
 * Decides route 103's direction (BL15). An interval change decides first (change-billing-and-team
 * D7): monthly → yearly is `up` (the provider swaps the price now and invoices at once), yearly →
 * monthly is `down` (at the end of the paid year), whatever the plans' prices. On the same interval:
 * the same plan → `release` (D8); from a switched-off plan (Starter, Growth, Pro) → `up` whatever
 * its old price (picking Creator or Studio ends the "choose a plan" notice at once, BL24); a target
 * cheaper on that interval in the charged `currency` → `down`; otherwise `up` (an equal price changes
 * at once, as built). Both plans' amounts come from their `billing.plan_prices` rows in that one
 * currency (K2: nothing converts between currencies).
 *
 * @remarks
 * `billingCycle` is the subscription's interval today; `targetBillingCycle` the one asked for —
 * `billingCycle` when left out (the Stripe webhook compares a Dashboard plan change on the row's own
 * interval).
 */
export function decideChangePlanDirection({
  currentPlan,
  targetPlan,
  currency,
  billingCycle,
  targetBillingCycle = billingCycle,
}: {
  currentPlan: ChangePlanPlan;
  targetPlan: ChangePlanPlan;
  currency: PlanPriceCurrency;
  billingCycle: 'monthly' | 'yearly';
  targetBillingCycle?: 'monthly' | 'yearly';
}): ChangePlanDirection {
  if (targetBillingCycle !== billingCycle) return targetBillingCycle === 'yearly' ? 'up' : 'down';
  if (targetPlan.id === currentPlan.id) return 'release';
  if (!currentPlan.is_active) return 'up';
  return priceForCycle({ plan: targetPlan, currency, billingCycle }) <
    priceForCycle({ plan: currentPlan, currency, billingCycle })
    ? 'down'
    : 'up';
}

/**
 * Whether the plan entitlement moved (BL8): its state, the plan its features come from, or the
 * features themselves.
 */
export function hasPlanStateChanged({
  previous,
  current,
}: {
  previous: PlanAccess;
  current: PlanAccess;
}): boolean {
  return (
    previous.state !== current.state ||
    (previous.plan?.publicId ?? null) !== (current.plan?.publicId ?? null) ||
    JSON.stringify(previous.features) !== JSON.stringify(current.features)
  );
}

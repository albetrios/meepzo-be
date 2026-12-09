import type { PlanAccess, SubscriptionUpdateData } from './subscription.types.js';

/**
 * The three columns of a scheduled move down, cleared (BL5) — by route 103's up move and release,
 * and by the Stripe webhook when the move is applied at the period end (§ 8.D BL22).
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
  downgrade_keep: null,
} as const satisfies SubscriptionUpdateData;

/**
 * How route 103 changes a plan (routes-final § 8.B BL15): `up` at once (a dearer plan, or leaving a
 * switched-off one — BL24), `down` at the period end (a cheaper paid plan or Free — BL5), `release`
 * (the current plan again — the scheduled move is taken back).
 */
export type ChangePlanDirection = 'up' | 'down' | 'release';

/** The plan fields the direction is decided from. */
interface ChangePlanPlan {
  id: number;
  is_active: boolean;
  price_monthly: string;
  price_yearly: string;
}

function priceForCycle({
  plan,
  billingCycle,
}: {
  plan: ChangePlanPlan;
  billingCycle: 'monthly' | 'yearly';
}): number {
  return Number(billingCycle === 'yearly' ? plan.price_yearly : plan.price_monthly);
}

/**
 * Decides route 103's direction (BL15): the same plan → `release`; from a switched-off plan (Starter,
 * Growth, Pro) → `up` whatever its old price (picking Creator or Studio ends the "choose a plan"
 * notice at once, BL24); a target cheaper on the subscription's cycle → `down`; otherwise `up` (an
 * equal price changes at once, as built).
 */
export function decideChangePlanDirection({
  currentPlan,
  targetPlan,
  billingCycle,
}: {
  currentPlan: ChangePlanPlan;
  targetPlan: ChangePlanPlan;
  billingCycle: 'monthly' | 'yearly';
}): ChangePlanDirection {
  if (targetPlan.id === currentPlan.id) return 'release';
  if (!currentPlan.is_active) return 'up';
  return priceForCycle({ plan: targetPlan, billingCycle }) <
    priceForCycle({ plan: currentPlan, billingCycle })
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

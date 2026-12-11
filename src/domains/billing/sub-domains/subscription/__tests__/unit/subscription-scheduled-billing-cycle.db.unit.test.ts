import { beforeEach, describe, expect, it } from 'vitest';
import { createTestSubscription } from '@/domains/billing/__tests__/factories/subscription.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestPlan } from '@/tests/factories/plan.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/** A Stripe-backed yearly subscription on a plan, and the plan's id for a scheduled change. */
async function createYearlySubscription(): Promise<{ subscriptionId: number; planId: number }> {
  const owner = await createTestUser();
  const organization = await createTestOrganization({ ownerUserId: owner.id });
  const plan = await createTestPlan();
  const subscription = await createTestSubscription({
    organizationId: organization.id,
    planId: plan.id,
    billingCycle: 'YEARLY',
    providerSubscriptionId: `sub_scheduled_cycle_${plan.id}`,
  });
  return { subscriptionId: subscription.id, planId: plan.id };
}

async function readScheduledChange(subscriptionId: number) {
  const [row] = await operatorQuery<
    { scheduled_plan_id: string | null; scheduled_billing_cycle: string | null }[]
  >`SELECT scheduled_plan_id, scheduled_billing_cycle FROM billing.subscriptions WHERE id = ${subscriptionId}`;
  return row;
}

/**
 * change-billing-and-team db-changes Stage 3 (D10): `billing.subscriptions.scheduled_billing_cycle`
 * — the interval a scheduled change moves to — is set only together with `scheduled_plan_id`
 * (`chk_subs_scheduled_billing_cycle`) and cleared with it, also by a write of the previous release
 * that clears `scheduled_plan_id` alone (the expand-phase trigger).
 */
describe('billing.subscriptions.scheduled_billing_cycle (change-billing-and-team D10)', () => {
  beforeEach(async () => {
    await cleanupDatabase();
  });

  it('stores the interval of a scheduled change beside its plan', async () => {
    const { subscriptionId, planId } = await createYearlySubscription();

    await operatorQuery`UPDATE billing.subscriptions SET scheduled_plan_id = ${planId}, scheduled_change_at = now(), scheduled_billing_cycle = 'MONTHLY' WHERE id = ${subscriptionId}`;

    expect(await readScheduledChange(subscriptionId)).toEqual({
      scheduled_plan_id: String(planId),
      scheduled_billing_cycle: 'MONTHLY',
    });
  });

  it('clears the interval when a write clears only the scheduled plan (the previous release)', async () => {
    const { subscriptionId, planId } = await createYearlySubscription();
    await operatorQuery`UPDATE billing.subscriptions SET scheduled_plan_id = ${planId}, scheduled_change_at = now(), scheduled_billing_cycle = 'MONTHLY' WHERE id = ${subscriptionId}`;

    await operatorQuery`UPDATE billing.subscriptions SET scheduled_plan_id = NULL, scheduled_change_at = NULL WHERE id = ${subscriptionId}`;

    expect(await readScheduledChange(subscriptionId)).toEqual({
      scheduled_plan_id: null,
      scheduled_billing_cycle: null,
    });
  });

  it('keeps no interval without a scheduled plan', async () => {
    const { subscriptionId } = await createYearlySubscription();

    await operatorQuery`UPDATE billing.subscriptions SET scheduled_billing_cycle = 'MONTHLY' WHERE id = ${subscriptionId}`;

    expect((await readScheduledChange(subscriptionId))?.scheduled_billing_cycle).toBeNull();
  });

  it('refuses an interval other than MONTHLY or YEARLY', async () => {
    const { subscriptionId, planId } = await createYearlySubscription();

    await expect(
      operatorQuery`UPDATE billing.subscriptions SET scheduled_plan_id = ${planId}, scheduled_billing_cycle = 'monthly' WHERE id = ${subscriptionId}`,
    ).rejects.toMatchObject({ code: '23514', constraint: 'chk_subs_scheduled_billing_cycle' });
  });
});

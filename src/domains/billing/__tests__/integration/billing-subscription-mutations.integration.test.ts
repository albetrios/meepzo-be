import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import {
  injectAuthenticated,
  injectUnauthenticated,
} from '@/tests/helpers/test-http-inject.helper.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestPlan } from '@/tests/factories/plan.factory.js';
import { generateTestToken } from '@/tests/helpers/test-auth.js';
import {
  seedPermissions,
  createRoleWithPermissions,
  createMembership,
} from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { createTestSubscription } from '@/domains/billing/__tests__/factories/subscription.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { memberships } from '@/domains/tenancy/sub-domains/membership/membership.schema.js';
import { subscriptions } from '@/domains/billing/sub-domains/subscription/subscription.schema.js';
import { plans } from '@/domains/billing/sub-domains/plan/plan.schema.js';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';

// Stripe is unreachable for every Stripe-backed mutation here: the calls the payment provider makes
// fail with the Stripe SDK's own connection error — what a network failure surfaces as — so its
// fail-closed 503 path runs without ever reaching the real Stripe API (the harness's placeholder
// key would otherwise make it a live, failing call).
vi.mock('@/infrastructure/payment/stripe.client.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/infrastructure/payment/stripe.client.js')>();
  const { default: Stripe } = await import('stripe');
  const unreachable = async (): Promise<never> => {
    throw new Stripe.errors.StripeConnectionError({
      message: 'Stripe is unreachable (test stub)',
    });
  };
  return {
    ...actual,
    cancelStripeSubscription: unreachable,
    resumeStripeSubscription: unreachable,
    updateStripeSubscription: unreachable,
  };
});

/**
 * Billing permissions imported inline to avoid cross-domain coupling in test setup.
 */
const BILLING_PERMISSIONS = {
  SUBSCRIPTION_READ: 'subscription:read',
  SUBSCRIPTION_MANAGE: 'subscription:manage',
} as const;

const ALL_BILLING_PERMISSIONS = Object.values(BILLING_PERMISSIONS);

/**
 * A test plan whose stored `included_seats` is `includedSeats` — written straight to the column,
 * which nothing reads since change-flowdm-no-limits PL5 (the test plan factory no longer sets it;
 * the column stays until release 2). Proves a stored seat value changes nothing.
 */
async function createTestPlanWithStoredSeats({
  name,
  includedSeats,
}: {
  name?: string;
  includedSeats: number;
}) {
  const plan = await createTestPlan(name === undefined ? {} : { name });
  await getOperatorDatabase()
    .update(plans)
    .set({ included_seats: includedSeats })
    .where(eq(plans.id, plan.id));
  return plan;
}

/**
 * Integration tests for subscription mutation endpoints:
 * - POST /billing/subscriptions/:subscription_id/change-plan
 * - POST /billing/subscriptions/:subscription_id/cancel
 * - POST /billing/subscriptions/:subscription_id/resume
 *
 * Covers positive paths, negative auth/permission/404 paths, idempotency enforcement,
 * and a full cancel → resume lifecycle.
 */
describe('Billing Subscription Mutations — Integration', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    const { app: testApplication } = await createTestApp();
    app = testApplication;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedPermissions(ALL_BILLING_PERMISSIONS);
  });

  /**
   * Creates a user, organization, plan, subscription, role with subscription:manage
   * permission, and a membership — returns everything needed to drive a mutation test.
   *
   * @remarks
   * Subscriptions default to **local-only** (`providerSubscriptionId: null`) so the
   * fail-closed subscription service skips the external Stripe call on
   * cancel/resume/change-plan and the endpoints exercise the database transition
   * logic deterministically (200). Pass `providerSubscriptionId` to create a
   * Stripe-backed subscription that drives the fail-closed 503 path (Stripe is
   * unconfigured in CI and local test runs).
   */
  async function createBillingMutationContext(
    options: { status?: string; providerSubscriptionId?: string | null } = {},
  ) {
    const user = await createTestUser();
    const organization = await createTestOrganization({ ownerUserId: user.id });
    const plan = await createTestPlan();
    const subscription = await createTestSubscription({
      organizationId: organization.id,
      planId: plan.id,
      status: options.status ?? 'ACTIVE',
      providerSubscriptionId:
        options.providerSubscriptionId !== undefined ? options.providerSubscriptionId : null,
    });
    const role = await createRoleWithPermissions({
      organizationId: organization.id,
      permissionCodes: ALL_BILLING_PERMISSIONS,
    });
    await createMembership({
      userId: user.id,
      organizationId: organization.id,
      roleId: role.id,
    });
    const token = await generateTestToken({
      userId: user.public_id,
      organizationPublicId: organization.public_id,
    });
    return { user, organization, plan, subscription, role, token };
  }

  /**
   * Same shape as {@link createBillingMutationContext} but on a **PERSONAL** organization, which
   * `assertTeamOrganization({ organization, capability: 'BILLING' })` rejects with 422. Every branch of that
   * guard was covered at the service layer (`subscription.service.billing-guard.unit.test.ts`)
   * with a stubbed organization service; nothing confirmed the guard is still *wired* behind the
   * HTTP routes. A refactor that moved billing reads off the guarded `resolveStripeCustomerId`
   * path, or dropped the assert from one mutation, would have shipped green.
   */
  async function createPersonalOrganizationContext() {
    const user = await createTestUser();
    const organization = await createTestOrganization({
      ownerUserId: user.id,
      type: 'PERSONAL',
    });
    const plan = await createTestPlan();
    const subscription = await createTestSubscription({
      organizationId: organization.id,
      planId: plan.id,
      status: 'ACTIVE',
      providerSubscriptionId: null,
      providerCustomerId: 'cus_test_personal_guard',
    });
    const role = await createRoleWithPermissions({
      organizationId: organization.id,
      permissionCodes: ALL_BILLING_PERMISSIONS,
    });
    await createMembership({
      userId: user.id,
      organizationId: organization.id,
      roleId: role.id,
    });
    const token = await generateTestToken({
      userId: user.public_id,
      organizationPublicId: organization.public_id,
    });
    return { user, organization, plan, subscription, token };
  }

  // ─── POST create (organization already subscribed) ─────────────────────────

  describe('POST /api/v1/billing/subscriptions', () => {
    it('should return 409 when the organization already has an active subscription', async () => {
      // The duplicate guard runs before any provider call, so the unreachable Stripe stub above is
      // never reached — the refusal is the service's own `subscriptionAlreadyExists`.
      const { organization, plan, token } = await createBillingMutationContext();

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/billing/subscriptions'),
        token,
        payload: { plan_id: plan.public_id, billing_cycle: 'monthly' },
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });
      expect(response.statusCode, response.body).toBe(409);

      const organizationSubscriptions = await getOperatorDatabase()
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.organization_id, organization.id));
      expect(organizationSubscriptions).toHaveLength(1);
    });
  });

  // ─── POST change-plan ──────────────────────────────────────────────────────

  describe('POST /api/v1/billing/subscriptions/:subscription_id/change-plan', () => {
    it('should return 400 when plan_id is missing (validator wired at the boundary)', async () => {
      // ChangePlanDto's refusal was unit-proven only — no 400 was ever observed on this route.
      // Key supplied → the idempotency 422 cannot fire; the body validator runs before the
      // subscription lookup, so the refusal is the validator's own.
      const { subscription, token } = await createBillingMutationContext();

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/change-plan`),
        token,
        payload: {},
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });
      expect(response.statusCode, response.body).toBe(400);
    });

    it('should return 400 when billing_cycle is neither monthly nor yearly', async () => {
      const { subscription, plan, token } = await createBillingMutationContext();

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/change-plan`),
        token,
        payload: { plan_id: plan.public_id, billing_cycle: 'weekly' },
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });
      expect(response.statusCode, response.body).toBe(400);
    });

    it('moves a monthly subscription to yearly on the same plan at once and answers the yearly interval (change-billing-and-team SB2, AC-5)', async () => {
      // A cycle switch is a change-plan since change-billing-and-team D7: monthly → yearly is up.
      const { subscription, plan, token } = await createBillingMutationContext();

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/change-plan`),
        token,
        payload: { plan_id: plan.public_id, billing_cycle: 'yearly' },
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });
      expect(response.statusCode, response.body).toBe(200);

      const [row] = await getOperatorDatabase()
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, subscription.id));
      expect(row).toMatchObject({
        plan_id: plan.id,
        billing_cycle: 'YEARLY',
        scheduled_plan_id: null,
        scheduled_billing_cycle: null,
      });
    });

    it('should change the plan and return 200 with a valid X-Idempotency-Key', async () => {
      const { subscription, token } = await createBillingMutationContext();
      const newPlan = await createTestPlan({ name: 'New Plan' });

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/change-plan`),
        token,
        payload: { plan_id: newPlan.public_id },
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json() as { data?: { plan_id?: number } };
      expect(body.data).toBeDefined();
    });

    it('suspends no member when the organization moves to a plan storing one seat (BL9 — F2 retired at R24)', async () => {
      // Owner + 2 active members. A move to a 1-seat plan used to suspend the 2 non-owner members
      // (F2); feat-instagram-dm-sending BL9 removed that, and since change-flowdm-no-limits (D15)
      // nothing reads a plan's stored seats at all — nobody is suspended.
      const {
        user: owner,
        organization,
        subscription,
        token,
      } = await createBillingMutationContext();
      const memberRole = await createRoleWithPermissions({
        organizationId: organization.id,
        permissionCodes: ALL_BILLING_PERMISSIONS,
      });
      const memberA = await createTestUser({
        email: `member-a-${generatePublicId('user')}@test.com`,
      });
      const memberB = await createTestUser({
        email: `member-b-${generatePublicId('user')}@test.com`,
      });
      await createMembership({
        userId: memberA.id,
        organizationId: organization.id,
        roleId: memberRole.id,
      });
      await createMembership({
        userId: memberB.id,
        organizationId: organization.id,
        roleId: memberRole.id,
      });

      const oneSeatPlan = await createTestPlanWithStoredSeats({
        name: 'Solo Plan',
        includedSeats: 1,
      });
      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/change-plan`),
        token,
        payload: { plan_id: oneSeatPlan.public_id },
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(200);
      // feat-instagram-dm-sending BL9 (R24): a plan change suspends nobody — plans carry no seats.
      const statusOf = async (userId: number) =>
        (
          await getOperatorDatabase()
            .select({ status: memberships.status })
            .from(memberships)
            .where(
              and(
                eq(memberships.organization_id, organization.id),
                eq(memberships.user_id, userId),
              ),
            )
        )[0]?.status;
      expect(await statusOf(memberA.id)).toBe('active');
      expect(await statusOf(memberB.id)).toBe('active');
      expect(await statusOf(owner.id)).toBe('active');
    });

    it('keeps every member active on a two-seat plan change (BL9 — no downgrade suspension)', async () => {
      const {
        user: owner,
        organization,
        subscription,
        token,
      } = await createBillingMutationContext();
      const memberRole = await createRoleWithPermissions({
        organizationId: organization.id,
        permissionCodes: ALL_BILLING_PERMISSIONS,
      });
      const olderUser = await createTestUser();
      const newerUser = await createTestUser();
      const olderMembership = await createMembership({
        userId: olderUser.id,
        organizationId: organization.id,
        roleId: memberRole.id,
      });
      const newerMembership = await createMembership({
        userId: newerUser.id,
        organizationId: organization.id,
        roleId: memberRole.id,
      });
      await getOperatorDatabase()
        .update(memberships)
        .set({ joined_at: new Date('2026-01-01T00:00:00Z') })
        .where(eq(memberships.id, olderMembership.id));
      await getOperatorDatabase()
        .update(memberships)
        .set({ joined_at: new Date('2026-02-01T00:00:00Z') })
        .where(eq(memberships.id, newerMembership.id));
      const twoSeatPlan = await createTestPlanWithStoredSeats({ includedSeats: 2 });

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/change-plan`),
        token,
        payload: { plan_id: twoSeatPlan.public_id },
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });
      expect(response.statusCode, response.body).toBe(200);
      const rows = await getOperatorDatabase()
        .select({
          userId: memberships.user_id,
          status: memberships.status,
        })
        .from(memberships)
        .where(eq(memberships.organization_id, organization.id));
      const statuses = new Map(rows.map((row) => [row.userId, row.status]));
      expect(statuses.get(owner.id)).toBe('active');
      expect(statuses.get(olderUser.id)).toBe('active');
      expect(statuses.get(newerUser.id)).toBe('active');
    });

    it('downgrade of an owner-only organization to a 0-seat plan succeeds without suspending the owner (F2)', async () => {
      // Only the owner holds a seat; the owner is never suspended, so an over-cap downgrade still
      // succeeds (the organization simply remains at its owner-only floor).
      const {
        user: owner,
        organization,
        subscription,
        token,
      } = await createBillingMutationContext();
      const zeroSeatPlan = await createTestPlanWithStoredSeats({
        name: 'Tiny Plan',
        includedSeats: 0,
      });

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/change-plan`),
        token,
        payload: { plan_id: zeroSeatPlan.public_id },
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(200);
      const ownerStatus = (
        await getOperatorDatabase()
          .select({ status: memberships.status })
          .from(memberships)
          .where(
            and(
              eq(memberships.organization_id, organization.id),
              eq(memberships.user_id, owner.id),
            ),
          )
      )[0]?.status;
      expect(ownerStatus).toBe('active');
    });

    it('allows a move to a plan storing five seats — the stored value is never read (change-flowdm-no-limits PL5)', async () => {
      const { subscription, token } = await createBillingMutationContext();
      const fittingPlan = await createTestPlanWithStoredSeats({
        name: 'Roomy Plan',
        includedSeats: 5,
      });

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/change-plan`),
        token,
        payload: { plan_id: fittingPlan.public_id },
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(200);
    });

    it('should return 401 when no auth header is provided', async () => {
      const { subscription } = await createBillingMutationContext();
      const newPlan = await createTestPlan();

      const response = await injectUnauthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/change-plan`),
        payload: { plan_id: newPlan.public_id },
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(401);
    });

    it('should return 403 when the user lacks subscription:manage permission', async () => {
      const { organization, subscription } = await createBillingMutationContext();
      const newPlan = await createTestPlan();

      // New user with no role in this organization.
      const unprivilegedUser = await createTestUser();
      const unprivilegedToken = await generateTestToken({
        userId: unprivilegedUser.public_id,
        organizationPublicId: organization.public_id,
      });

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/change-plan`),
        token: unprivilegedToken,
        payload: { plan_id: newPlan.public_id },
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(403);
    });

    it('should return 404 for a non-existent subscriptionId', async () => {
      const { token } = await createBillingMutationContext();
      const newPlan = await createTestPlan();
      const nonExistentSubscriptionId = generatePublicId('subscription');

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${nonExistentSubscriptionId}/change-plan`),
        token,
        payload: { plan_id: newPlan.public_id },
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(404);
    });

    it('should return 422 when the X-Idempotency-Key header is missing', async () => {
      const { subscription, token } = await createBillingMutationContext();
      const newPlan = await createTestPlan();

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/change-plan`),
        token,
        payload: { plan_id: newPlan.public_id },
      });

      expect(response.statusCode).toBe(422);
    });
  });

  // ─── POST cancel ──────────────────────────────────────────────────────────

  describe('POST /api/v1/billing/subscriptions/:subscription_id/cancel', () => {
    it('should cancel an active subscription and return 200 with a valid X-Idempotency-Key', async () => {
      const { subscription, token } = await createBillingMutationContext({
        status: 'ACTIVE',
      });

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/cancel`),
        token,
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json() as { data?: { cancel_at_period_end?: boolean } };
      expect(body.data?.cancel_at_period_end).toBe(true);
    });

    it('should return 401 when no auth header is provided', async () => {
      const { subscription } = await createBillingMutationContext();

      const response = await injectUnauthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/cancel`),
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(401);
    });

    it('should return 403 when the user lacks subscription:manage permission', async () => {
      const { organization, subscription } = await createBillingMutationContext();
      const unprivilegedUser = await createTestUser();
      const unprivilegedToken = await generateTestToken({
        userId: unprivilegedUser.public_id,
        organizationPublicId: organization.public_id,
      });

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/cancel`),
        token: unprivilegedToken,
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(403);
    });

    it('should return 404 for a non-existent subscriptionId', async () => {
      const { token } = await createBillingMutationContext();
      const nonExistentSubscriptionId = generatePublicId('subscription');

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${nonExistentSubscriptionId}/cancel`),
        token,
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(404);
    });

    it('should return 422 when the X-Idempotency-Key header is missing', async () => {
      const { subscription, token } = await createBillingMutationContext();

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/cancel`),
        token,
      });

      expect(response.statusCode).toBe(422);
    });

    it('should return 200 when cancelling a subscription that is already scheduled to cancel (cancel_at_period_end=true)', async () => {
      // The service sets cancel_at_period_end=true but does NOT change status to CANCELED.
      // A subscription with cancel_at_period_end=true is still ACTIVE — cancel is idempotent
      // from the perspective of the service (it sets the same flag again).
      const { subscription, token } = await createBillingMutationContext({
        status: 'ACTIVE',
      });

      // First cancel — sets cancel_at_period_end=true
      await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/cancel`),
        token,
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      // Second cancel — subscription is still ACTIVE in the DB (just cancel_at_period_end=true),
      // so the service can fetch it and set cancel_at_period_end=true again → 200.
      const secondCancelResponse = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/cancel`),
        token,
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(secondCancelResponse.statusCode).toBe(200);
    });
  });

  // ─── POST resume ──────────────────────────────────────────────────────────

  describe('POST /api/v1/billing/subscriptions/:subscription_id/resume', () => {
    it('should resume a cancelled (cancel_at_period_end) subscription and return 200 with a valid X-Idempotency-Key', async () => {
      const { subscription, token } = await createBillingMutationContext({
        status: 'ACTIVE',
      });

      // First cancel to set cancel_at_period_end=true
      await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/cancel`),
        token,
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/resume`),
        token,
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json() as {
        data?: { cancel_at_period_end?: boolean; status?: string };
      };
      expect(body.data?.cancel_at_period_end).toBe(false);
      expect(body.data?.status).toBe('ACTIVE');
    });

    it('should return 401 when no auth header is provided', async () => {
      const { subscription } = await createBillingMutationContext();

      const response = await injectUnauthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/resume`),
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(401);
    });

    it('should return 403 when the user lacks subscription:manage permission', async () => {
      const { organization, subscription } = await createBillingMutationContext();
      const unprivilegedUser = await createTestUser();
      const unprivilegedToken = await generateTestToken({
        userId: unprivilegedUser.public_id,
        organizationPublicId: organization.public_id,
      });

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/resume`),
        token: unprivilegedToken,
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(403);
    });

    it('should return 404 for a non-existent subscriptionId', async () => {
      const { token } = await createBillingMutationContext();
      const nonExistentSubscriptionId = generatePublicId('subscription');

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${nonExistentSubscriptionId}/resume`),
        token,
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(404);
    });

    it('should return 422 when the X-Idempotency-Key header is missing', async () => {
      const { subscription, token } = await createBillingMutationContext();

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/resume`),
        token,
      });

      expect(response.statusCode).toBe(422);
    });

    it('should return 200 when resuming an already-active subscription (idempotent resume)', async () => {
      // The service's resume() does: find subscription (throws 404 if missing),
      // optionally call Stripe, then set cancel_at_period_end=false + status=ACTIVE.
      // An already-ACTIVE subscription with cancel_at_period_end=false satisfies
      // findByPublicId, so the update succeeds and returns 200.
      const { subscription, token } = await createBillingMutationContext({
        status: 'ACTIVE',
      });

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/resume`),
        token,
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json() as {
        data?: { cancel_at_period_end?: boolean; status?: string };
      };
      expect(body.data?.status).toBe('ACTIVE');
    });
  });

  // ─── Full lifecycle: ACTIVE → cancel → resume ─────────────────────────────

  describe('Full lifecycle: create ACTIVE → cancel → resume', () => {
    it('should transition cancel_at_period_end from false → true → false across cancel and resume', async () => {
      const { subscription, token } = await createBillingMutationContext({
        status: 'ACTIVE',
      });
      const subscriptionId = subscription.public_id;

      // 1. Confirm initial state via GET.
      const getResponse = await injectAuthenticated(app, {
        method: 'GET',
        url: testApiPath(`/billing/subscriptions/${subscriptionId}`),
        token,
      });
      expect(getResponse.statusCode).toBe(200);
      const initialBody = getResponse.json() as {
        data?: { status?: string; cancel_at_period_end?: boolean };
      };
      expect(initialBody.data?.status).toBe('ACTIVE');
      expect(initialBody.data?.cancel_at_period_end).toBe(false);

      // 2. Cancel — sets cancel_at_period_end=true.
      const cancelResponse = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscriptionId}/cancel`),
        token,
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });
      expect(cancelResponse.statusCode).toBe(200);
      const cancelBody = cancelResponse.json() as {
        data?: { cancel_at_period_end?: boolean };
      };
      expect(cancelBody.data?.cancel_at_period_end).toBe(true);

      // 3. Verify cancelled state via GET.
      const getAfterCancelResponse = await injectAuthenticated(app, {
        method: 'GET',
        url: testApiPath(`/billing/subscriptions/${subscriptionId}`),
        token,
      });
      expect(getAfterCancelResponse.statusCode).toBe(200);
      const afterCancelBody = getAfterCancelResponse.json() as {
        data?: { cancel_at_period_end?: boolean };
      };
      expect(afterCancelBody.data?.cancel_at_period_end).toBe(true);

      // 4. Resume — sets cancel_at_period_end=false and status=ACTIVE.
      const resumeResponse = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscriptionId}/resume`),
        token,
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });
      expect(resumeResponse.statusCode).toBe(200);
      const resumeBody = resumeResponse.json() as {
        data?: { cancel_at_period_end?: boolean; status?: string };
      };
      expect(resumeBody.data?.cancel_at_period_end).toBe(false);
      expect(resumeBody.data?.status).toBe('ACTIVE');

      // 5. Verify final state via GET.
      const getAfterResumeResponse = await injectAuthenticated(app, {
        method: 'GET',
        url: testApiPath(`/billing/subscriptions/${subscriptionId}`),
        token,
      });
      expect(getAfterResumeResponse.statusCode).toBe(200);
      const afterResumeBody = getAfterResumeResponse.json() as {
        data?: { cancel_at_period_end?: boolean; status?: string };
      };
      expect(afterResumeBody.data?.cancel_at_period_end).toBe(false);
      expect(afterResumeBody.data?.status).toBe('ACTIVE');
    });
  });

  // ─── POST /payment-methods/setup — full matrix ─────────────────────────────
  //
  // This route had exactly one assertion in the whole repo (a 200 in
  // `billing-payment-methods.e2e.test.ts`) despite being BOTH `idempotencyRequired` AND
  // team-only — the two properties most likely to regress silently, because neither is visible
  // in the handler body: one comes from a `config` flag read by a global hook, the other from a
  // guard buried in the service's `resolveStripeCustomerId`.
  describe('POST /api/v1/billing/payment-methods/setup', () => {
    it('should return 401 when no auth header is provided', async () => {
      await createBillingMutationContext();

      const response = await injectUnauthenticated(app, {
        method: 'POST',
        url: testApiPath('/billing/payment-methods/setup'),
        payload: {},
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(401);
    });

    it('should return 403 when the member lacks subscription:manage permission', async () => {
      // A read-only member: the route requires SUBSCRIPTION_MANAGE, so `subscription:read`
      // alone must not open a card-collection SetupIntent.
      const { organization } = await createBillingMutationContext();
      const readOnlyUser = await createTestUser();
      const readOnlyRole = await createRoleWithPermissions({
        organizationId: organization.id,
        permissionCodes: [BILLING_PERMISSIONS.SUBSCRIPTION_READ],
      });
      await createMembership({
        userId: readOnlyUser.id,
        organizationId: organization.id,
        roleId: readOnlyRole.id,
      });
      const readOnlyToken = await generateTestToken({
        userId: readOnlyUser.public_id,
        organizationPublicId: organization.public_id,
      });

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/billing/payment-methods/setup'),
        token: readOnlyToken,
        payload: {},
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(403);
    });

    it('should return 422 when the X-Idempotency-Key header is missing', async () => {
      const { token } = await createBillingMutationContext();

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/billing/payment-methods/setup'),
        token,
        payload: {},
      });

      expect(response.statusCode).toBe(422);
    });

    it('should return 422 for a PERSONAL organization (team-only route)', async () => {
      const { token } = await createPersonalOrganizationContext();

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/billing/payment-methods/setup'),
        token,
        payload: {},
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(422);
    });
  });

  // ─── Team-only 422 at the HTTP boundary ────────────────────────────────────
  //
  // One case per `team`-scoped route in `route-organization-scope.json`. Proven at the service layer
  // only until now; these confirm the guard survives the trip through routing, auth, permission
  // resolution, and the organization RLS context.
  describe('PERSONAL organization is refused on every team-scoped billing mutation', () => {
    it('POST /billing/subscriptions returns 422', async () => {
      const { plan, token } = await createPersonalOrganizationContext();

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/billing/subscriptions'),
        token,
        payload: { plan_id: plan.public_id, billing_cycle: 'monthly' },
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(422);
    });

    it('POST /billing/subscriptions/:subscription_id/change-plan returns 422', async () => {
      const { subscription, token } = await createPersonalOrganizationContext();
      const newPlan = await createTestPlan({ name: 'Personal Guard Plan' });

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/change-plan`),
        token,
        payload: { plan_id: newPlan.public_id },
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(422);
    });

    it('POST /billing/subscriptions/:subscription_id/cancel returns 422', async () => {
      const { subscription, token } = await createPersonalOrganizationContext();

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/cancel`),
        token,
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(422);
    });

    it('POST /billing/subscriptions/:subscription_id/resume returns 422', async () => {
      const { subscription, token } = await createPersonalOrganizationContext();

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/resume`),
        token,
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(422);
    });

    it('the same PERSONAL organization is NOT refused on a subscription READ', async () => {
      // Makes the four cases above non-vacuous: they must fail on the billing guard, not on
      // something incidental to how the personal-organization fixture is built (a missing membership, an
      // unresolvable permission, a bad token claim). `GET /billing/subscriptions` is declared
      // `both` in route-organization-scope.json and carries no team guard, so it must still be 200.
      const { token } = await createPersonalOrganizationContext();

      const response = await injectAuthenticated(app, {
        method: 'GET',
        url: testApiPath('/billing/subscriptions'),
        token,
      });

      expect(response.statusCode).toBe(200);
    });
  });

  // ─── NEGATIVE: Stripe-backed subscription, fail-closed (503) ───────────────
  //
  // When a subscription carries a `provider_subscription_id`, the service performs
  // an external Stripe call before mutating local state and is fail-closed: a
  // provider failure surfaces as ServiceUnavailableError (503) and the local row
  // is NOT mutated. The Stripe client is stubbed above to fail like a network
  // error, so a Stripe-backed cancel/resume deterministically returns 503 here.
  describe('Stripe-backed subscription — fail-closed when the provider is unreachable', () => {
    it('should return 503 when cancelling a Stripe-backed subscription while Stripe is unreachable', async () => {
      const { subscription, token } = await createBillingMutationContext({
        status: 'ACTIVE',
        providerSubscriptionId: `sub_test_${generatePublicId('subscription')}`,
      });

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/cancel`),
        token,
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(503);
    });

    it('should return 503 when resuming a Stripe-backed subscription while Stripe is unreachable', async () => {
      const { subscription, token } = await createBillingMutationContext({
        status: 'ACTIVE',
        providerSubscriptionId: `sub_test_${generatePublicId('subscription')}`,
      });

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/resume`),
        token,
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });

      expect(response.statusCode).toBe(503);
    });

    it('should NOT mutate the local row when the Stripe cancel call fails (fail-closed)', async () => {
      const { subscription, token } = await createBillingMutationContext({
        status: 'ACTIVE',
        providerSubscriptionId: `sub_test_${generatePublicId('subscription')}`,
      });

      // Stripe-backed cancel fails closed → 503.
      const cancelResponse = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}/cancel`),
        token,
        headers: { 'x-idempotency-key': generatePublicId('subscription') },
      });
      expect(cancelResponse.statusCode).toBe(503);

      // The local subscription row must remain unchanged: cancel_at_period_end=false.
      const getResponse = await injectAuthenticated(app, {
        method: 'GET',
        url: testApiPath(`/billing/subscriptions/${subscription.public_id}`),
        token,
      });
      expect(getResponse.statusCode).toBe(200);
      const body = getResponse.json() as { data?: { cancel_at_period_end?: boolean } };
      expect(body.data?.cancel_at_period_end).toBe(false);
    });
  });
});

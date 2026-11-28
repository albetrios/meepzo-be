import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestPlan } from '@/tests/factories/plan.factory.js';
import { createTestSubscription } from '@/domains/billing/__tests__/factories/subscription.factory.js';
import { subscriptions } from '@/domains/billing/sub-domains/subscription/subscription.schema.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { SubscriptionRepository } from '@/domains/billing/sub-domains/subscription/subscription.repository.js';
import { SubscriptionService } from '@/domains/billing/sub-domains/subscription/subscription.service.js';
import { NotFoundError } from '@/shared/errors/index.js';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';

/** The caller's organization scope, as a request or job hands it to billing. */
function scopeFor(organizationPublicId: string) {
  return PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId });
}

/** Only `readQuotaPeriod` is exercised, and it uses the repository alone. */
function createQuotaPeriodService(): SubscriptionService {
  const unused = {} as never;
  return new SubscriptionService(
    unused,
    unused,
    new SubscriptionRepository(),
    unused,
    unused,
    unused,
  );
}

async function createOrganizationCreatedAt(createdAt: Date) {
  const user = await createTestUser();
  const organization = await createTestOrganization({ ownerUserId: user.id });
  await getOperatorDatabase()
    .update(organizations)
    .set({ created_at: createdAt })
    .where(eq(organizations.id, organization.id));
  return organization;
}

describe('SubscriptionService.readQuotaPeriod (fix-dm-engine-hardening R3, BP1)', () => {
  beforeEach(async () => {
    await cleanupDatabase();
  });

  it('anchors on the creation day when the organization has no subscription', async () => {
    const organization = await createOrganizationCreatedAt(new Date('2020-01-09T08:00:00Z'));
    const period = await createQuotaPeriodService().readQuotaPeriod(
      scopeFor(organization.public_id),
    );
    expect(period.source).toBe('signup');
    expect(period.hadSubscription).toBe(false);
    expect(period.start.getUTCDate()).toBe(9);
    expect(period.end.getTime() - period.start.getTime()).toBeGreaterThan(27 * 86_400_000);
    expect(period.start.getTime()).toBeLessThanOrEqual(Date.now());
    expect(period.end.getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it("anchors on the billing subscription's period start", async () => {
    const organization = await createOrganizationCreatedAt(new Date('2020-01-09T08:00:00Z'));
    const plan = await createTestPlan();
    const subscription = await createTestSubscription({
      organizationId: organization.id,
      planId: plan.id,
      status: 'ACTIVE',
    });
    const periodStart = new Date(Date.now() - 3 * 86_400_000);
    await getOperatorDatabase()
      .update(subscriptions)
      .set({ current_period_start: periodStart })
      .where(eq(subscriptions.id, subscription.id));
    const period = await createQuotaPeriodService().readQuotaPeriod(
      scopeFor(organization.public_id),
    );
    expect(period.source).toBe('subscription');
    expect(period.hadSubscription).toBe(true);
    expect(period.start.toISOString()).toBe(periodStart.toISOString());
  });

  it('ignores a canceled subscription and falls back to the creation day', async () => {
    const organization = await createOrganizationCreatedAt(new Date('2020-01-09T08:00:00Z'));
    const plan = await createTestPlan();
    await createTestSubscription({
      organizationId: organization.id,
      planId: plan.id,
      status: 'CANCELED',
    });
    const period = await createQuotaPeriodService().readQuotaPeriod(
      scopeFor(organization.public_id),
    );
    expect(period.source).toBe('signup');
    // The ended subscription is remembered: the month count carries nothing into this window (D68).
    expect(period.hadSubscription).toBe(true);
  });

  it('does not count a checkout still INCOMPLETE as having subscribed', async () => {
    const organization = await createOrganizationCreatedAt(new Date('2020-01-09T08:00:00Z'));
    const plan = await createTestPlan();
    await createTestSubscription({
      organizationId: organization.id,
      planId: plan.id,
      status: 'INCOMPLETE',
    });
    const period = await createQuotaPeriodService().readQuotaPeriod(
      scopeFor(organization.public_id),
    );
    expect(period).toMatchObject({ source: 'signup', hadSubscription: false });
  });

  it('does not count an expired unpaid checkout (INCOMPLETE_EXPIRED) as having subscribed (D70)', async () => {
    const organization = await createOrganizationCreatedAt(new Date('2020-01-09T08:00:00Z'));
    const plan = await createTestPlan();
    await createTestSubscription({
      organizationId: organization.id,
      planId: plan.id,
      status: 'INCOMPLETE_EXPIRED',
    });
    const period = await createQuotaPeriodService().readQuotaPeriod(
      scopeFor(organization.public_id),
    );
    // Never billed a cycle: the Free window keeps its switch-on calendar carry (D8).
    expect(period).toMatchObject({ source: 'signup', hadSubscription: false });
  });

  it('throws NotFoundError for an unknown organization', async () => {
    await expect(
      createQuotaPeriodService().readQuotaPeriod(scopeFor('org_doesnotexist0000000')),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

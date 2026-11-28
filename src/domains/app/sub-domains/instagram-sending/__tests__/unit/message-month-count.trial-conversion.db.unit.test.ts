import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { env } from '@/shared/config/env.config.js';
import { MessageMonthCountRepository } from '@/domains/app/sub-domains/instagram-sending/message-month-count.repository.js';
import { MessageMonthCountService } from '@/domains/app/sub-domains/instagram-sending/message-month-count.service.js';
import { createTestSubscription } from '@/domains/billing/__tests__/factories/subscription.factory.js';
import { subscriptions } from '@/domains/billing/sub-domains/subscription/subscription.schema.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { SubscriptionRepository } from '@/domains/billing/sub-domains/subscription/subscription.repository.js';
import { SubscriptionService } from '@/domains/billing/sub-domains/subscription/subscription.service.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestPlan } from '@/tests/factories/plan.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

const DAY_MILLISECONDS = 86_400_000;
/** Past the month count's in-process period cache (5 minutes). */
const PAST_PERIOD_CACHE_MILLISECONDS = 6 * 60 * 1000;

/** Billing's real period read; only `readQuotaPeriod` runs, and it uses the repository alone. */
function createQuotaPeriodReader(): SubscriptionService {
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

/** `YYYY-MM-DD` of an instant in UTC — the month count's period key. */
function utcDate(instant: Date): string {
  return instant.toISOString().slice(0, 10);
}

/**
 * The trial → paid carry end to end (fix-dm-engine-hardening BP3, BPC1, D65): billing's real
 * `readQuotaPeriod` on a subscription row a Stripe webhook rewrites, and the month count's real
 * period read, add and Postgres read in the organization's job scope (`pnpm test:rls-role` safe).
 */
describe('the month count across a trial → paid conversion (database)', () => {
  const enabled = env.BILLING_PERIOD_COUNTERS_ENABLED;
  let organization: { id: number; public_id: string };
  let subscriptionId: number;
  let trialStart: Date;
  let service: MessageMonthCountService;

  const scope = () => PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id });
  const port = () => ({ scope: scope(), organizationId: organization.id });
  const send = (count = 1) => service.addMessages({ ...port(), channelAccountId: 3, count });

  async function rowsOf() {
    const result = await getOperatorDatabase().execute(sql`
      SELECT period_start::text AS period_start, sum(count)::int AS used
      FROM app.message_month_counts WHERE organization_id = ${organization.id}
      GROUP BY period_start ORDER BY period_start`);
    return (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as {
      period_start: string;
      used: number;
    }[];
  }

  /** What Stripe's conversion webhook writes: ACTIVE, and the new anchor `periodStart`. */
  async function landConversionWebhook(periodStart: Date) {
    await getOperatorDatabase()
      .update(subscriptions)
      .set({
        status: 'ACTIVE',
        current_period_start: periodStart,
        current_period_end: new Date(periodStart.getTime() + 30 * DAY_MILLISECONDS),
      })
      .where(eq(subscriptions.id, subscriptionId));
  }

  /** The month count's period read once its 5-minute in-process cache has run out. */
  async function readPeriodAfterCache() {
    const realNow = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(realNow + PAST_PERIOD_CACHE_MILLISECONDS);
    try {
      return await service.readMonthPeriod(scope());
    } finally {
      clock.mockRestore();
    }
  }

  beforeEach(async () => {
    await cleanupDatabase();
    env.BILLING_PERIOD_COUNTERS_ENABLED = true;
    const user = await createTestUser();
    organization = await createTestOrganization({ ownerUserId: user.id });
    const plan = await createTestPlan();
    const subscription = await createTestSubscription({
      organizationId: organization.id,
      planId: plan.id,
      status: 'TRIALING',
    });
    subscriptionId = subscription.id;
    // A 7-day trial that began 10 days ago: its end passed and the webhook has not landed yet.
    trialStart = new Date(Date.now() - 10 * DAY_MILLISECONDS);
    await getOperatorDatabase()
      .update(subscriptions)
      .set({
        current_period_start: trialStart,
        current_period_end: new Date(trialStart.getTime() + 7 * DAY_MILLISECONDS),
        trial_end: new Date(trialStart.getTime() + 7 * DAY_MILLISECONDS),
      })
      .where(eq(subscriptions.id, subscriptionId));
    service = new MessageMonthCountService(
      new MessageMonthCountRepository(),
      { getPlanAccess: vi.fn() },
      createQuotaPeriodReader(),
    );
  });

  afterEach(() => {
    env.BILLING_PERIOD_COUNTERS_ENABLED = enabled;
  });

  it('counts in the trial period until the late webhook is seen, then carries everything once', async () => {
    const conversion = new Date(trialStart.getTime() + 7 * DAY_MILLISECONDS);
    // Before the webhook: the trial's anchor, rolled forward past its stored end (BP2).
    expect(await service.readMonthPeriod(scope())).toMatchObject({
      startDate: utcDate(trialStart),
    });
    await send(3);
    await landConversionWebhook(conversion);
    // Inside the 5-minute cache the old period still answers, and the claim counts there.
    await send(1);
    expect(await readPeriodAfterCache()).toMatchObject({ startDate: utcDate(conversion) });
    expect((await service.readMonthFromDatabase(port())).used).toBe(4);
    await send(1);
    const month = await service.readMonthFromDatabase(port());
    expect(month).toMatchObject({ monthStart: utcDate(conversion), used: 5 });
    expect(await rowsOf()).toEqual([
      { period_start: utcDate(trialStart), used: 4 },
      { period_start: utcDate(conversion), used: 5 },
    ]);
  });

  it('starts the paid period at 0 when a full period has passed since the trial period began', async () => {
    const longAgo = new Date(Date.now() - 40 * DAY_MILLISECONDS);
    // Sends counted back in the trial's first window (40 days ago), none since.
    await getOperatorDatabase().execute(sql`
      INSERT INTO app.message_month_counts (organization_id, period_start, slot, count)
      VALUES (${organization.id}, ${utcDate(longAgo)}::date, 3, 25)`);
    const conversion = new Date(Date.now() - 2 * DAY_MILLISECONDS);
    await landConversionWebhook(conversion);
    expect((await service.readMonthFromDatabase(port())).used).toBe(0);
    await send(1);
    expect((await service.readMonthFromDatabase(port())).used).toBe(1);
  });

  it('keeps the calendar month with BILLING_PERIOD_COUNTERS_ENABLED off (no period, no carry)', async () => {
    await getOperatorDatabase().execute(sql`
      INSERT INTO app.message_month_counts (organization_id, period_start, slot, count)
      VALUES (${organization.id}, ${utcDate(trialStart)}::date, 3, 25)`);
    env.BILLING_PERIOD_COUNTERS_ENABLED = false;
    await landConversionWebhook(new Date(Date.now() - 2 * DAY_MILLISECONDS));
    expect(await service.readMonthPeriod(scope())).toBeUndefined();
    const month = await service.readMonthFromDatabase(port());
    expect(month.monthStart.endsWith('-01')).toBe(true);
    expect(await rowsOf()).toEqual([{ period_start: utcDate(trialStart), used: 25 }]);
  });
});

/**
 * A subscription that ends, end to end (fix-dm-engine-hardening BP3, owner decision): billing's real
 * `readQuotaPeriod` falls back to the signup-anchor Free window, and the month count's real period
 * read never carries a count into it — the Free window counts only its own Free messages.
 */
describe('the month count after a subscription is cancelled (database)', () => {
  const enabled = env.BILLING_PERIOD_COUNTERS_ENABLED;
  let organization: { id: number; public_id: string };
  let planId: number;

  const scope = () => PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id });
  const port = () => ({ scope: scope(), organizationId: organization.id });
  /** A fresh service each step, as a later process sees it (no 5-minute period cache carried over). */
  const freshService = () =>
    new MessageMonthCountService(
      new MessageMonthCountRepository(),
      { getPlanAccess: vi.fn() },
      createQuotaPeriodReader(),
    );

  async function usedByPeriod() {
    const result = await getOperatorDatabase().execute(sql`
      SELECT period_start::text AS period_start, sum(count)::int AS used
      FROM app.message_month_counts WHERE organization_id = ${organization.id}
      GROUP BY period_start ORDER BY period_start`);
    return (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as {
      period_start: string;
      used: number;
    }[];
  }

  async function subscribe({ periodStart }: { periodStart: Date }): Promise<number> {
    const subscription = await createTestSubscription({
      organizationId: organization.id,
      planId,
      status: 'ACTIVE',
    });
    await getOperatorDatabase()
      .update(subscriptions)
      .set({
        current_period_start: periodStart,
        current_period_end: new Date(periodStart.getTime() + 30 * DAY_MILLISECONDS),
      })
      .where(eq(subscriptions.id, subscription.id));
    return subscription.id;
  }

  async function cancel(subscriptionId: number) {
    await getOperatorDatabase()
      .update(subscriptions)
      .set({ status: 'CANCELED' })
      .where(eq(subscriptions.id, subscriptionId));
  }

  beforeEach(async () => {
    await cleanupDatabase();
    env.BILLING_PERIOD_COUNTERS_ENABLED = true;
    const user = await createTestUser();
    organization = await createTestOrganization({ ownerUserId: user.id });
    // Signed up 40 days ago: the Free window now began 9 to 12 days ago (its second month).
    await getOperatorDatabase()
      .update(organizations)
      .set({ created_at: new Date(Date.now() - 40 * DAY_MILLISECONDS) })
      .where(eq(organizations.id, organization.id));
    planId = (await createTestPlan()).id;
  });

  afterEach(() => {
    env.BILLING_PERIOD_COUNTERS_ENABLED = enabled;
  });

  it('cancelled at period end: the Free window does not carry the paid count', async () => {
    // The paid period began 32 days ago (before the Free window's start, under a month before it).
    const paidStart = new Date(Date.now() - 32 * DAY_MILLISECONDS);
    const subscriptionId = await subscribe({ periodStart: paidStart });
    await getOperatorDatabase().execute(sql`
      INSERT INTO app.message_month_counts (organization_id, period_start, slot, count)
      VALUES (${organization.id}, ${utcDate(paidStart)}::date, 3, 4000)`);
    await cancel(subscriptionId);
    const service = freshService();
    const freePeriod = await service.readMonthPeriod(scope());
    // The subscription ended: the Free window carries nothing (D68).
    expect(freePeriod?.carry).toBe('none');
    expect(freePeriod?.startDate !== undefined && freePeriod.startDate > utcDate(paidStart)).toBe(
      true,
    );
    expect((await service.readMonthFromDatabase(port())).used).toBe(0);
    await service.addMessages({ ...port(), channelAccountId: 3, count: 1 });
    expect((await service.readMonthFromDatabase(port())).used).toBe(1);
    expect(await usedByPeriod()).toEqual([
      { period_start: utcDate(paidStart), used: 4000 },
      { period_start: freePeriod?.startDate, used: 1 },
    ]);
  });

  it('cancelled at once: the Free window keeps only its pre-subscription rows; Free → paid still carries', async () => {
    const freeService = freshService();
    const freePeriod = await freeService.readMonthPeriod(scope());
    // Never subscribed yet: the Free window would take its pre-switch calendar month (D8).
    expect(freePeriod?.carry).toBe('calendar_month');
    await freeService.addMessages({ ...port(), channelAccountId: 3, count: 200 });
    // Subscribed 3 days ago, inside the Free window: the paid period carries the 200 in (D24).
    const subscriptionId = await subscribe({
      periodStart: new Date(Date.now() - 3 * DAY_MILLISECONDS),
    });
    const paidService = freshService();
    expect(await paidService.readMonthPeriod(scope())).toMatchObject({
      carry: 'previous_period',
    });
    expect((await paidService.readMonthFromDatabase(port())).used).toBe(200);
    await paidService.addMessages({ ...port(), channelAccountId: 3, count: 4000 });
    expect((await paidService.readMonthFromDatabase(port())).used).toBe(4200);
    await cancel(subscriptionId);
    const cancelledService = freshService();
    // The same Free window, now of an organization whose subscription ended (D68).
    expect(await cancelledService.readMonthPeriod(scope())).toEqual({
      startDate: freePeriod?.startDate,
      endDate: freePeriod?.endDate,
      carry: 'none',
    });
    expect((await cancelledService.readMonthFromDatabase(port())).used).toBe(200);
  });

  it('switch-on for a never-subscribed Free organization: its first signup window keeps the calendar month, once (D8)', async () => {
    // A signup day off the 1st, so the window does not start on the calendar row itself.
    const createdAt = new Date(Date.now() - 40 * DAY_MILLISECONDS);
    if (createdAt.getUTCDate() === 1) createdAt.setUTCDate(2);
    await getOperatorDatabase()
      .update(organizations)
      .set({ created_at: createdAt })
      .where(eq(organizations.id, organization.id));
    const service = freshService();
    const freePeriod = await service.readMonthPeriod(scope());
    if (freePeriod === undefined) throw new Error('no quota period with the switch on');
    expect(freePeriod.carry).toBe('calendar_month');
    // 900 DMs counted in calendar mode, in the month the signup window starts in (before its start).
    const calendarMonthStart = `${freePeriod.startDate.slice(0, 8)}01`;
    expect(calendarMonthStart < freePeriod.startDate).toBe(true);
    await getOperatorDatabase().execute(sql`
      INSERT INTO app.message_month_counts (organization_id, period_start, slot, count)
      VALUES (${organization.id}, ${calendarMonthStart}::date, 3, 900)`);
    expect((await service.readMonthFromDatabase(port())).used).toBe(900);
    await service.addMessages({ ...port(), channelAccountId: 3, count: 1 });
    expect((await service.readMonthFromDatabase(port())).used).toBe(901);
    expect(await usedByPeriod()).toEqual([
      { period_start: calendarMonthStart, used: 900 },
      { period_start: freePeriod.startDate, used: 901 },
    ]);
  });
});

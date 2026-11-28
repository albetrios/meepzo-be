import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import {
  MessageMonthCountRepository,
  type MessageQuotaPeriodKey,
} from '@/domains/app/sub-domains/instagram-sending/message-month-count.repository.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/** Runs `callback` on one operator transaction (rolled back with the test's cleanup). */
function inTransaction<T>(
  callback: (repository: MessageMonthCountRepository) => Promise<T>,
): Promise<T> {
  return getOperatorDatabase().transaction((transaction) =>
    callback(
      new MessageMonthCountRepository(transaction as unknown as RequestScopedPostgresDatabase),
    ),
  );
}

async function rowsOf(organizationId: number) {
  const result = await getOperatorDatabase().execute(sql`
    SELECT period_start::text AS period_start, slot, count
    FROM app.message_month_counts WHERE organization_id = ${organizationId}
    ORDER BY period_start, slot`);
  return (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as {
    period_start: string;
    slot: number;
    count: number;
  }[];
}

describe('the month count by quota period (fix-dm-engine-hardening R4, D8, D41, D42)', () => {
  let organizationId: number;
  const period: MessageQuotaPeriodKey = {
    startDate: '2026-11-17',
    endDate: '2026-12-17',
    carry: 'previous_period',
  };

  beforeEach(async () => {
    await cleanupDatabase();
    const user = await createTestUser();
    organizationId = (await createTestOrganization({ ownerUserId: user.id })).id;
  });

  it('adds into the period row and reads it back with the period end as resets_on', async () => {
    await inTransaction((repository) =>
      repository.addToMonth({ organizationId, channelAccountId: 3, count: 2, period }),
    );
    const month = await inTransaction((repository) => repository.readMonth(organizationId, period));
    expect(month).toEqual({ monthStart: '2026-11-17', resetsOn: '2026-12-17', used: 2 });
  });

  it("carries the calendar month's count into a period that does not start on the 1st, once", async () => {
    await getOperatorDatabase().execute(sql`
      INSERT INTO app.message_month_counts (organization_id, period_start, slot, count)
      VALUES (${organizationId}, '2026-11-01', 0, 40), (${organizationId}, '2026-11-01', 5, 2)`);
    const first = await inTransaction((repository) => repository.readMonth(organizationId, period));
    expect(first?.used).toBe(42);
    await inTransaction((repository) =>
      repository.addToMonth({ organizationId, channelAccountId: 16, count: 1, period }),
    );
    // A second read never carries again: the period already has rows.
    const second = await inTransaction((repository) =>
      repository.readMonth(organizationId, period),
    );
    expect(second?.used).toBe(43);
    expect(
      (await rowsOf(organizationId)).filter((row) => row.period_start === '2026-11-17'),
    ).toEqual([
      { period_start: '2026-11-17', slot: 0, count: 41 },
      { period_start: '2026-11-17', slot: 5, count: 2 },
    ]);
  });

  it('does not carry into a period that starts on the 1st (it is the calendar row itself)', async () => {
    await getOperatorDatabase().execute(sql`
      INSERT INTO app.message_month_counts (organization_id, period_start, slot, count)
      VALUES (${organizationId}, '2026-12-01', 0, 9)`);
    const month = await inTransaction((repository) =>
      repository.readMonth(organizationId, {
        startDate: '2026-12-01',
        endDate: '2027-01-01',
        carry: 'previous_period',
      }),
    );
    expect(month?.used).toBe(9);
    expect(await rowsOf(organizationId)).toHaveLength(1);
  });

  it("gives back into the claim's period, not the current one (D42)", async () => {
    const nextPeriod: MessageQuotaPeriodKey = {
      startDate: '2026-12-17',
      endDate: '2027-01-17',
      carry: 'previous_period',
    };
    await inTransaction(async (repository) => {
      await repository.addToMonth({ organizationId, channelAccountId: 1, count: 1, period });
      await repository.addToMonth({
        organizationId,
        channelAccountId: 1,
        count: 1,
        period: nextPeriod,
      });
    });
    await inTransaction((repository) =>
      repository.subtractFromMonth({ organizationId, channelAccountId: 1, count: 1, period }),
    );
    const rows = await rowsOf(organizationId);
    expect(rows).toEqual([
      { period_start: '2026-11-17', slot: 1, count: 0 },
      { period_start: '2026-12-17', slot: 1, count: 1 },
    ]);
  });

  it('keeps the calendar path unchanged without a period', async () => {
    await inTransaction((repository) =>
      repository.addToMonth({ organizationId, channelAccountId: 2, count: 1 }),
    );
    const rows = await rowsOf(organizationId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.period_start.endsWith('-01')).toBe(true);
  });
});

/** Waits until another connection's statement waits on a row lock of the month counts (the race below). */
async function waitForBlockedCarry(): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const result = await getOperatorDatabase().execute(sql`
      SELECT count(*)::int AS waiting FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'
        AND query LIKE '%message_month_counts%'`);
    const [row] = (
      Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])
    ) as { waiting: number }[];
    if (Number(row?.waiting ?? 0) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('the second carry never waited on the first');
}

describe('the trial → paid carry (fix-dm-engine-hardening BP3, BPC1, D65)', () => {
  let organizationId: number;
  /** The trial's quota period (Stripe's trial anchor). */
  const trialPeriod: MessageQuotaPeriodKey = {
    startDate: '2026-11-10',
    endDate: '2026-12-10',
    carry: 'previous_period',
  };
  /** The paid period after converting mid-trial (Stripe's new anchor). */
  const paidPeriod: MessageQuotaPeriodKey = {
    startDate: '2026-11-17',
    endDate: '2026-12-17',
    carry: 'previous_period',
  };

  beforeEach(async () => {
    await cleanupDatabase();
    const user = await createTestUser();
    organizationId = (await createTestOrganization({ ownerUserId: user.id })).id;
  });

  /** Counts `count` sends of channel account `channelAccountId` in `period`. */
  function send({
    period,
    channelAccountId,
    count = 1,
  }: {
    period: MessageQuotaPeriodKey;
    channelAccountId: number;
    count?: number;
  }) {
    return inTransaction((repository) =>
      repository.addToMonth({ organizationId, channelAccountId, count, period }),
    );
  }

  const used = (period: MessageQuotaPeriodKey) =>
    inTransaction((repository) => repository.readMonth(organizationId, period)).then(
      (month) => month?.used,
    );

  it("starts the paid period with the trial period's used when converting mid-trial", async () => {
    await send({ period: trialPeriod, channelAccountId: 1, count: 30 });
    await send({ period: trialPeriod, channelAccountId: 2, count: 5 });
    expect(await used(paidPeriod)).toBe(35);
    await send({ period: paidPeriod, channelAccountId: 2 });
    expect(await used(paidPeriod)).toBe(36);
    // The trial's own rows stay as they were.
    expect(await used(trialPeriod)).toBe(35);
  });

  it('carries on the first add as well, before the add lands', async () => {
    await send({ period: trialPeriod, channelAccountId: 1, count: 7 });
    await send({ period: paidPeriod, channelAccountId: 4 });
    expect(await used(paidPeriod)).toBe(8);
  });

  it('carries once: later trial-period counts and re-reads never carry again', async () => {
    await send({ period: trialPeriod, channelAccountId: 1, count: 10 });
    expect(await used(paidPeriod)).toBe(10);
    // A claim that read the trial period before the switch (a 5-minute cached read) counts there.
    await send({ period: trialPeriod, channelAccountId: 1, count: 3 });
    expect(await used(paidPeriod)).toBe(10);
    expect(await used(paidPeriod)).toBe(10);
  });

  it('carries once when two first reads race', async () => {
    await send({ period: trialPeriod, channelAccountId: 1, count: 12 });
    await send({ period: trialPeriod, channelAccountId: 9, count: 4 });
    let releaseFirst: () => void = () => undefined;
    const firstHeld = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstCarried: () => void = () => undefined;
    const firstCarriedSignal = new Promise<void>((resolve) => {
      firstCarried = resolve;
    });
    const first = inTransaction(async (repository) => {
      await repository.carryPreviousPeriodInto({ organizationId, period: paidPeriod });
      firstCarried();
      await firstHeld;
    });
    await firstCarriedSignal;
    const second = inTransaction((repository) => repository.readMonth(organizationId, paidPeriod));
    await waitForBlockedCarry();
    releaseFirst();
    await first;
    expect((await second)?.used).toBe(16);
    expect(await used(paidPeriod)).toBe(16);
  });

  it('starts at 0 once a full period has passed since the previous period started', async () => {
    await send({
      period: { startDate: '2026-10-10', endDate: '2026-11-10', carry: 'previous_period' },
      channelAccountId: 1,
      count: 50,
    });
    // Exactly one month later: the previous window ended, nothing carries.
    expect(
      await used({ startDate: '2026-11-10', endDate: '2026-12-10', carry: 'previous_period' }),
    ).toBe(0);
    // Later still: nothing carries either.
    await cleanupDatabase();
    const user = await createTestUser();
    organizationId = (await createTestOrganization({ ownerUserId: user.id })).id;
    await send({
      period: { startDate: '2026-10-10', endDate: '2026-11-10', carry: 'previous_period' },
      channelAccountId: 1,
      count: 50,
    });
    expect(
      await used({ startDate: '2026-11-12', endDate: '2026-12-12', carry: 'previous_period' }),
    ).toBe(0);
  });

  it('carries from the latest period only (a rolled-forward trial window)', async () => {
    await send({
      period: { startDate: '2026-10-10', endDate: '2026-11-10', carry: 'previous_period' },
      channelAccountId: 1,
      count: 50,
    });
    await send({ period: trialPeriod, channelAccountId: 1, count: 6 });
    expect(await used(paidPeriod)).toBe(6);
  });

  it('never carries on a plain roll-forward, month ends included (31st → 28th → 31st)', async () => {
    await send({
      period: { startDate: '2027-01-31', endDate: '2027-02-28', carry: 'previous_period' },
      channelAccountId: 1,
      count: 9,
    });
    expect(
      await used({ startDate: '2027-02-28', endDate: '2027-03-31', carry: 'previous_period' }),
    ).toBe(0);
    await send({
      period: { startDate: '2027-02-28', endDate: '2027-03-31', carry: 'previous_period' },
      channelAccountId: 1,
      count: 4,
    });
    expect(
      await used({ startDate: '2027-03-31', endDate: '2027-04-30', carry: 'previous_period' }),
    ).toBe(0);
  });

  it('measures a full period with the month end clamped (a trial anchored on the 31st)', async () => {
    const januaryTrial: MessageQuotaPeriodKey = {
      startDate: '2027-01-31',
      endDate: '2027-02-28',
      carry: 'previous_period',
    };
    await send({ period: januaryTrial, channelAccountId: 1, count: 9 });
    // Converting on Feb 27 is inside the trial's window (it ends Feb 28): carried.
    expect(
      await used({ startDate: '2027-02-27', endDate: '2027-03-27', carry: 'previous_period' }),
    ).toBe(9);
    await cleanupDatabase();
    const user = await createTestUser();
    organizationId = (await createTestOrganization({ ownerUserId: user.id })).id;
    await send({ period: januaryTrial, channelAccountId: 1, count: 9 });
    // Converting on Feb 28: Jan 31 + 1 month is Feb 28, a full period — starts at 0.
    expect(
      await used({ startDate: '2027-02-28', endDate: '2027-03-28', carry: 'previous_period' }),
    ).toBe(0);
  });

  it('carries into a paid period that starts on the 1st (the old calendar-only carry skipped it)', async () => {
    await send({
      period: { startDate: '2026-10-15', endDate: '2026-11-15', carry: 'previous_period' },
      channelAccountId: 1,
      count: 21,
    });
    expect(
      await used({ startDate: '2026-11-01', endDate: '2026-12-01', carry: 'previous_period' }),
    ).toBe(21);
  });

  it("gives a trial claim back into the trial period after the carry (D42), not the paid one's", async () => {
    await send({ period: trialPeriod, channelAccountId: 1, count: 5 });
    expect(await used(paidPeriod)).toBe(5);
    await inTransaction((repository) =>
      repository.subtractFromMonth({
        organizationId,
        channelAccountId: 1,
        count: 1,
        period: trialPeriod,
      }),
    );
    const rows = await rowsOf(organizationId);
    expect(rows).toEqual([
      { period_start: '2026-11-10', slot: 1, count: 4 },
      { period_start: '2026-11-17', slot: 1, count: 5 },
    ]);
  });
});

describe('the Free window never takes a carried count (fix-dm-engine-hardening BP3, owner decision)', () => {
  let organizationId: number;
  /** The paid period (subscribed on Nov 10). */
  const paidPeriod: MessageQuotaPeriodKey = {
    startDate: '2026-11-10',
    endDate: '2026-12-10',
    carry: 'previous_period',
  };
  /** The signup-anchor Free window the subscribing fell inside (signed up on the 5th). */
  const freeWindowBeforeSubscribing: MessageQuotaPeriodKey = {
    startDate: '2026-11-05',
    endDate: '2026-12-05',
    carry: 'none',
  };
  /** The Free window after the paid period ended (cancelled at period end). */
  const freeWindowAfterPeriodEnd: MessageQuotaPeriodKey = {
    startDate: '2026-12-05',
    endDate: '2027-01-05',
    carry: 'none',
  };

  beforeEach(async () => {
    await cleanupDatabase();
    const user = await createTestUser();
    organizationId = (await createTestOrganization({ ownerUserId: user.id })).id;
  });

  const send = ({ period, count }: { period: MessageQuotaPeriodKey; count: number }) =>
    inTransaction((repository) =>
      repository.addToMonth({ organizationId, channelAccountId: 1, count, period }),
    );
  const used = (period: MessageQuotaPeriodKey) =>
    inTransaction((repository) => repository.readMonth(organizationId, period)).then(
      (month) => month?.used,
    );

  it('cancelled at period end: the Free window starts at its own 0, never the paid count', async () => {
    await send({ period: paidPeriod, count: 4000 });
    expect(await used(freeWindowAfterPeriodEnd)).toBe(0);
    await send({ period: freeWindowAfterPeriodEnd, count: 3 });
    expect(await used(freeWindowAfterPeriodEnd)).toBe(3);
    expect(await rowsOf(organizationId)).toEqual([
      { period_start: '2026-11-10', slot: 1, count: 4000 },
      { period_start: '2026-12-05', slot: 1, count: 3 },
    ]);
  });

  it('the same period start would carry as a subscription period (the key, not the dates, decides)', async () => {
    await send({ period: paidPeriod, count: 4000 });
    expect(await used({ ...freeWindowAfterPeriodEnd, carry: 'previous_period' })).toBe(4000);
  });

  it('cancelled at once: the Free window keeps only its pre-subscription rows', async () => {
    await send({ period: freeWindowBeforeSubscribing, count: 200 });
    // Free → paid carries the 200 in (D24), then the paid sends land.
    expect(await used(paidPeriod)).toBe(200);
    await send({ period: paidPeriod, count: 4000 });
    expect(await used(paidPeriod)).toBe(4200);
    // Cancelled at once: back in the same Free window.
    expect(await used(freeWindowBeforeSubscribing)).toBe(200);
  });

  it('re-subscribed after a cancel at once: the new paid period carries the Free window it left, not the cancelled paid one', async () => {
    /** The signup-anchor Free window (signed up on Oct 20). */
    const freeWindow: MessageQuotaPeriodKey = {
      startDate: '2026-10-20',
      endDate: '2026-11-20',
      carry: 'none',
    };
    /** Paid from Nov 5, cancelled at once on Nov 10. */
    const cancelledPaidPeriod: MessageQuotaPeriodKey = {
      startDate: '2026-11-05',
      endDate: '2026-12-05',
      carry: 'previous_period',
    };
    /** Re-subscribed on Nov 15. */
    const resubscribedPeriod: MessageQuotaPeriodKey = {
      startDate: '2026-11-15',
      endDate: '2026-12-15',
      carry: 'previous_period',
    };
    await send({ period: freeWindow, count: 100 });
    // Free → paid carries the Free window's 100, then the paid sends land.
    expect(await used(cancelledPaidPeriod)).toBe(100);
    await send({ period: cancelledPaidPeriod, count: 4000 });
    // Cancelled at once: back on the Free window, its sends Nov 10–15.
    await send({ period: freeWindow, count: 7 });
    expect(await used(freeWindow)).toBe(107);
    // Re-subscribed: the period in force just before is the Free window (counted into last), not
    // the cancelled paid period that starts later.
    expect(await used(resubscribedPeriod)).toBe(107);
  });

  it('a Free window with no rows of its own takes nothing from an earlier paid period', async () => {
    await send({ period: paidPeriod, count: 4000 });
    await inTransaction((repository) =>
      repository.carryPreviousPeriodInto({ organizationId, period: freeWindowAfterPeriodEnd }),
    );
    expect(await rowsOf(organizationId)).toEqual([
      { period_start: '2026-11-10', slot: 1, count: 4000 },
    ]);
  });
});

describe('the switch-on carry of a never-subscribed Free organization (fix-dm-engine-hardening D8)', () => {
  let organizationId: number;
  /** Its first signup window after the switch (signed up on the 17th). */
  const firstWindow: MessageQuotaPeriodKey = {
    startDate: '2026-11-17',
    endDate: '2026-12-17',
    carry: 'calendar_month',
  };
  const nextWindow: MessageQuotaPeriodKey = {
    startDate: '2026-12-17',
    endDate: '2027-01-17',
    carry: 'calendar_month',
  };

  beforeEach(async () => {
    await cleanupDatabase();
    const user = await createTestUser();
    organizationId = (await createTestOrganization({ ownerUserId: user.id })).id;
  });

  const used = (period: MessageQuotaPeriodKey) =>
    inTransaction((repository) => repository.readMonth(organizationId, period)).then(
      (month) => month?.used,
    );

  it('keeps the 900 calendar-month DMs in its first signup window, once', async () => {
    await getOperatorDatabase().execute(sql`
      INSERT INTO app.message_month_counts (organization_id, period_start, slot, count)
      VALUES (${organizationId}, '2026-11-01', 0, 880), (${organizationId}, '2026-11-01', 5, 20)`);
    expect(await used(firstWindow)).toBe(900);
    await inTransaction((repository) =>
      repository.addToMonth({ organizationId, channelAccountId: 5, count: 1, period: firstWindow }),
    );
    expect(await used(firstWindow)).toBe(901);
    expect(await used(firstWindow)).toBe(901);
  });

  it('never carries a later calendar row once a window has counted (the next window starts at 0)', async () => {
    await getOperatorDatabase().execute(sql`
      INSERT INTO app.message_month_counts (organization_id, period_start, slot, count)
      VALUES (${organizationId}, '2026-11-01', 0, 900), (${organizationId}, '2026-12-01', 0, 40)`);
    expect(await used(firstWindow)).toBe(900);
    expect(await used(nextWindow)).toBe(0);
  });

  it('takes only the calendar row, never an earlier period (no previous-period carry)', async () => {
    await getOperatorDatabase().execute(sql`
      INSERT INTO app.message_month_counts (organization_id, period_start, slot, count)
      VALUES (${organizationId}, '2026-10-01', 0, 70)`);
    expect(await used(firstWindow)).toBe(0);
  });

  it('carries nothing into a window that starts on the 1st (it is the calendar row itself)', async () => {
    await getOperatorDatabase().execute(sql`
      INSERT INTO app.message_month_counts (organization_id, period_start, slot, count)
      VALUES (${organizationId}, '2026-12-01', 0, 9)`);
    expect(
      await used({ startDate: '2026-12-01', endDate: '2027-01-01', carry: 'calendar_month' }),
    ).toBe(9);
    expect(await rowsOf(organizationId)).toHaveLength(1);
  });
});

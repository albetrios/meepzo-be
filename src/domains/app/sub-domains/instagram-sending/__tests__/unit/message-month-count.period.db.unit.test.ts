import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { MessageMonthCountRepository } from '@/domains/app/sub-domains/instagram-sending/message-month-count.repository.js';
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
  const period = { startDate: '2026-11-17', endDate: '2026-12-17' };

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
      repository.readMonth(organizationId, { startDate: '2026-12-01', endDate: '2027-01-01' }),
    );
    expect(month?.used).toBe(9);
    expect(await rowsOf(organizationId)).toHaveLength(1);
  });

  it("gives back into the claim's period, not the current one (D42)", async () => {
    const nextPeriod = { startDate: '2026-12-17', endDate: '2027-01-17' };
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

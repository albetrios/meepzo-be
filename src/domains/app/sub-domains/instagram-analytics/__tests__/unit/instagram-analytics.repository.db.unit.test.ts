import { beforeEach, describe, expect, it } from 'vitest';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { InstagramAnalyticsRepository } from '@/domains/app/sub-domains/instagram-analytics/instagram-analytics.repository.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/** The operator pool as the repository's handle — the suite reads past RLS. */
function operatorHandle(): RequestScopedPostgresDatabase {
  return getOperatorDatabase() as unknown as RequestScopedPostgresDatabase;
}

/**
 * `app.instagram_analytics_day_counts` (feat-instagram-insights routes-final § 1.3, ROUTE row R1)
 * against the database: the add's upsert (one row per account × day × automation × broadcast × post ×
 * slot, NULLS NOT DISTINCT), the organization's day, the run's post copied, the reads with zero
 * periods, and the one-time fill's absolute values.
 */
describe('app.instagram_analytics_day_counts (database)', () => {
  let organizationId: number;
  let channelAccountId: number;
  let contactId: number;
  const repository = () => new InstagramAnalyticsRepository(operatorHandle());

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    organizationId = organization.id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    contactId = (await insertContact({ organizationId, instagramAccountId: account.id })).id;
  });

  async function rows() {
    return operatorQuery<
      {
        day_date: string;
        automation_id: string | null;
        instagram_media_id: string | null;
        slot: number;
        dms_sent: number;
        new_contacts: number;
      }[]
    >`SELECT day_date::text, automation_id, instagram_media_id, slot, dms_sent, new_contacts
      FROM app.instagram_analytics_day_counts WHERE organization_id = ${organizationId}
      ORDER BY dms_sent DESC`;
  }

  it("adds to one row of the organization's today — an empty automation, broadcast and post count as equal", async () => {
    await expect(
      repository().addToToday({
        organizationId,
        channelAccountId,
        contactId,
        counts: { new_contacts: 1 },
      }),
    ).resolves.toBe(true);
    await repository().addToToday({
      organizationId,
      channelAccountId,
      contactId,
      counts: { new_contacts: 1, replies_received: 2 },
    });
    const [today] = await operatorQuery<{ today: string }[]>`
      SELECT (now() AT TIME ZONE o.timezone)::date::text AS today FROM tenancy.organizations o WHERE o.id = ${organizationId}`;
    const stored = await rows();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      day_date: today?.today,
      new_contacts: 2,
      slot: contactId % 8,
      automation_id: null,
    });
  });

  it('answers false when the organization row is not there to read (the add wrote no row)', async () => {
    await expect(
      repository().addToToday({
        organizationId: organizationId + 1_000_000,
        channelAccountId,
        contactId,
        counts: { new_contacts: 1 },
      }),
    ).resolves.toBe(false);
    expect(await rows()).toHaveLength(0);
  });

  it('writes nothing when every number is zero', async () => {
    await repository().addToToday({ organizationId, channelAccountId, contactId, counts: {} });
    expect(await rows()).toHaveLength(0);
  });

  it('keeps an automation and a post apart from the account-only row', async () => {
    await repository().addToToday({
      organizationId,
      channelAccountId,
      contactId,
      automationId: 501,
      instagramMediaId: '17900000000000001',
      counts: { dms_sent: 3 },
    });
    await repository().addToToday({
      organizationId,
      channelAccountId,
      contactId,
      counts: { dms_sent: 1 },
    });
    const stored = await rows();
    expect(stored.map((row) => [row.automation_id, row.instagram_media_id, row.dms_sent])).toEqual([
      ['501', '17900000000000001', 3],
      [null, null, 1],
    ]);
  });

  it('reads every day of the range, zeros included, and groups by week from Monday', async () => {
    await operatorQuery`
      INSERT INTO app.instagram_analytics_day_counts (organization_id, channel_account_id, day_date, slot, dms_sent)
      VALUES (${organizationId}, ${channelAccountId}, '2026-11-24', 0, 2),
             (${organizationId}, ${channelAccountId}, '2026-11-24', 1, 3),
             (${organizationId}, ${channelAccountId}, '2026-11-26', 0, 1)`;
    const days = await repository().readPeriods({
      organizationId,
      subject: { kind: 'channel_account', channelAccountId },
      from: '2026-11-23',
      to: '2026-11-26',
      groupBy: 'day',
    });
    expect(days.map((day) => [day.periodStart, day.dms_sent])).toEqual([
      ['2026-11-23', 0],
      ['2026-11-24', 5],
      ['2026-11-25', 0],
      ['2026-11-26', 1],
    ]);
    const weeks = await repository().readPeriods({
      organizationId,
      subject: { kind: 'channel_account', channelAccountId },
      from: '2026-11-25',
      to: '2026-11-26',
      groupBy: 'week',
    });
    // The week starts Monday 2026-11-23; only the asked days count.
    expect(weeks.map((week) => [week.periodStart, week.dms_sent])).toEqual([['2026-11-23', 1]]);
  });

  it("reads each post's DMs sent over the range and one post's days — the insights' DMs started (IN5)", async () => {
    await operatorQuery`
      INSERT INTO app.instagram_analytics_day_counts (organization_id, channel_account_id, day_date, instagram_media_id, slot, dms_sent)
      VALUES (${organizationId}, ${channelAccountId}, '2026-11-24', '17900000000000001', 0, 2),
             (${organizationId}, ${channelAccountId}, '2026-11-24', '17900000000000001', 1, 3),
             (${organizationId}, ${channelAccountId}, '2026-11-26', '17900000000000001', 0, 1),
             (${organizationId}, ${channelAccountId}, '2026-11-25', '17900000000000002', 0, 4),
             (${organizationId}, ${channelAccountId}, '2026-11-20', '17900000000000002', 0, 9),
             (${organizationId}, ${channelAccountId}, '2026-11-25', '17900000000000003', 0, 0)`;
    const byMedia = await repository().sumDmsSentByMedia({
      organizationId,
      channelAccountId,
      from: '2026-11-23',
      to: '2026-11-26',
    });
    // Out of range and zero-only posts are left out.
    expect(Object.fromEntries(byMedia)).toEqual({
      '17900000000000001': 6,
      '17900000000000002': 4,
    });
    await expect(
      repository().listDmsSentByDay({
        organizationId,
        channelAccountId,
        instagramMediaId: '17900000000000001',
        from: '2026-11-23',
        to: '2026-11-26',
      }),
    ).resolves.toEqual([
      { day_date: '2026-11-24', dms_started: 5 },
      { day_date: '2026-11-26', dms_started: 1 },
    ]);
  });

  it("rebuilds past days month by month from the stored contacts, never counting twice, and leaves today's row alone", async () => {
    await operatorQuery`
      UPDATE app.contacts SET first_seen_at = now() - interval '3 days' WHERE id = ${contactId}`;
    const months = await repository().listFillMonths(organizationId);
    // 13 months back, never before the first monthly part, up to (not including) today.
    expect(months.length).toBeGreaterThanOrEqual(13);
    expect(months.every((month) => month.fromDay < month.toDay)).toBe(true);
    const fillAll = async (): Promise<number> => {
      let written = 0;
      for (const month of months) {
        written += await repository().rebuildAccountDays({
          organizationId,
          channelAccountId,
          ...month,
        });
      }
      return written;
    };
    expect(await fillAll()).toBe(1);
    // A second run rebuilds the same rows: deleted first, so nothing is counted twice.
    expect(await fillAll()).toBe(1);
    const stored = await rows();
    expect(stored).toHaveLength(1);
    expect(stored[0]?.new_contacts).toBe(1);
  });
});

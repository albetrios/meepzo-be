import { beforeEach, describe, expect, it } from 'vitest';
import { getPostgresConstraintName } from '@/shared/utils/infrastructure/postgres-error.util.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { InstagramAccountRepository } from '@/domains/app/sub-domains/instagram-account/instagram-account.repository.js';
import { InstagramInsightRepository } from '@/domains/app/sub-domains/instagram-account/instagram-insight/instagram-insight.repository.js';
import { instagram_insight_snapshots } from '@/domains/app/sub-domains/instagram-account/instagram-insight/instagram-insight.schema.js';
import { InstagramStoryInsightRepository } from '@/domains/app/sub-domains/instagram-account/instagram-insight/instagram-story-insight/instagram-story-insight.repository.js';
import { insertInstagramAccount } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/** The operator pool as the repositories' handle — the suite reads past RLS. */
function operatorHandle(): RequestScopedPostgresDatabase {
  return getOperatorDatabase() as unknown as RequestScopedPostgresDatabase;
}

/** The constraint a refused statement named, or `null` when it was not refused. */
async function constraintRefusing(statement: () => Promise<unknown>): Promise<string | null> {
  try {
    await statement();
    return null;
  } catch (error) {
    return getPostgresConstraintName(error) ?? 'unknown';
  }
}

/**
 * `app.instagram_insight_snapshots` and `app.instagram_story_insights` (feat-instagram-insights
 * routes-final § 2.3, ROUTE rows R2–R3) against the database: once per subject and day (a retry
 * refreshes), the subject's media rule, the date split key's monthly parts, and one story row that a
 * repeat refreshes.
 */
describe('app.instagram_insight_snapshots and app.instagram_story_insights (database)', () => {
  let organizationId: number;
  let channelAccountId: number;

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    organizationId = organization.id;
    channelAccountId = (await insertInstagramAccount({ organizationId })).channel_account_id;
  });

  function snapshot(values: Partial<typeof instagram_insight_snapshots.$inferInsert> = {}) {
    return {
      public_id: generatePublicId('instagramInsightSnapshot'),
      organization_id: organizationId,
      channel_account_id: channelAccountId,
      subject: 'account',
      snapshot_date: new Date().toISOString().slice(0, 10),
      metrics: { reach: 10 },
      ...values,
    } as typeof instagram_insight_snapshots.$inferInsert;
  }

  it('stores a subject once per day; a retry the same day refreshes its numbers', async () => {
    const repository = new InstagramInsightRepository(operatorHandle());

    const first = await repository.upsertSnapshot(snapshot());
    const second = await repository.upsertSnapshot(snapshot({ metrics: { reach: 25 } }));

    expect(second.id).toBe(first.id);
    expect(second.metrics).toEqual({ reach: 25 });
    expect(
      await repository.hasSnapshot({
        organizationId,
        channelAccountId,
        subject: 'account',
        instagramMediaId: null,
        snapshotDate: first.snapshot_date,
      }),
    ).toBe(true);
  });

  it('names the post exactly for a media snapshot, and keeps demographics on the account', async () => {
    const database = getOperatorDatabase();

    expect(
      await constraintRefusing(() =>
        database.insert(instagram_insight_snapshots).values(snapshot({ subject: 'media' })),
      ),
    ).toBe('chk_instagram_insight_snapshots_media');
    expect(
      await constraintRefusing(() =>
        database.insert(instagram_insight_snapshots).values(
          snapshot({
            subject: 'media',
            instagram_media_id: '17900000000000001',
            demographics: { age: [] },
          }),
        ),
      ),
    ).toBe('chk_instagram_insight_snapshots_demographics');
  });

  /** Grants `instagram_manage_insights` to every connection of the organization. */
  async function grantInsightsToConnections(): Promise<void> {
    await operatorQuery`
      UPDATE app.channel_connections
      SET scopes = array_append(scopes, 'instagram_manage_insights')
      WHERE organization_id = ${organizationId}
        AND NOT ('instagram_manage_insights' = ANY(scopes))`;
  }

  /** The organization's day `daysBack` days before its today, `YYYY-MM-DD`. */
  async function organizationDay(daysBack: number): Promise<string> {
    const [row] = await operatorQuery<{ day: string }[]>`
      SELECT ((now() AT TIME ZONE o.timezone)::date - ${daysBack}::int)::text AS day
      FROM tenancy.organizations o WHERE o.id = ${organizationId}`;
    if (row === undefined) throw new Error('the organization has no time zone row');
    return row.day;
  }

  it("lists for the snapshot sweep only the connected accounts without their organization's ended day", async () => {
    const accounts = new InstagramAccountRepository(operatorHandle());
    const taken = await insertInstagramAccount({ organizationId });
    await insertInstagramAccount({ organizationId, connectionStatus: 'revoked' });
    await grantInsightsToConnections();
    const [yesterday] = await operatorQuery<{ day: string }[]>`
      SELECT ((now() AT TIME ZONE o.timezone)::date - 1)::text AS day
      FROM tenancy.organizations o WHERE o.id = ${organizationId}`;
    if (yesterday === undefined) throw new Error('the organization has no time zone row');
    await new InstagramInsightRepository(operatorHandle()).upsertSnapshot(
      snapshot({ channel_account_id: taken.channel_account_id, snapshot_date: yesterday.day }),
    );

    const listed = await accounts.listConnectedForInsightSnapshotSweep({ afterId: 0, limit: 10 });

    expect(listed.map((row) => row.id)).toEqual(
      (
        await operatorQuery<{ id: number }[]>`
          SELECT id::int AS id FROM app.instagram_accounts WHERE channel_account_id = ${channelAccountId}`
      ).map((row) => row.id),
    );
  });

  it("lists for the snapshot sweep no account whose permissions lack insights — its own list over its connection's (IS4, WC-2)", async () => {
    const accounts = new InstagramAccountRepository(operatorHandle());
    const refused = await insertInstagramAccount({ organizationId });
    const ownGrant = await insertInstagramAccount({ organizationId });
    await grantInsightsToConnections();
    // Meta refused it: the account's own list no longer names the permission (IS1).
    await operatorQuery`
      UPDATE app.channel_accounts
      SET scopes = ARRAY['instagram_business_basic']::text[], scopes_read_at = now()
      WHERE id = ${refused.channel_account_id}`;
    // The account's own list names it while its connection's does not.
    await operatorQuery`
      UPDATE app.channel_connections AS connection
      SET scopes = array_remove(connection.scopes, 'instagram_manage_insights')
      FROM app.channel_accounts AS account
      WHERE account.id = ${ownGrant.channel_account_id}
        AND connection.organization_id = account.organization_id
        AND connection.id = account.channel_connection_id`;
    await operatorQuery`
      UPDATE app.channel_accounts SET scopes = ARRAY['instagram_manage_insights']::text[]
      WHERE id = ${ownGrant.channel_account_id}`;

    const listed = await accounts.listConnectedForInsightSnapshotSweep({ afterId: 0, limit: 10 });

    const expected = await operatorQuery<{ id: number }[]>`
      SELECT id::int AS id FROM app.instagram_accounts
      WHERE channel_account_id IN (${channelAccountId}, ${ownGrant.channel_account_id})
      ORDER BY id`;
    expect(listed.map((row) => row.id)).toEqual(expected.map((row) => row.id));
  });

  it("reads the catch-up's window: the organization's days with their bounds, the stored days and the oldest (IS5)", async () => {
    const repository = new InstagramInsightRepository(operatorHandle());
    const days = await repository.listOrganizationDayBounds({
      organizationId,
      fromDaysBack: 7,
      toDaysBack: 1,
    });
    const [oldestInWindow, yesterday] = [await organizationDay(7), await organizationDay(1)];

    expect(days).toHaveLength(7);
    expect(days[0]?.snapshotDate).toBe(oldestInWindow);
    expect(days.at(-1)?.snapshotDate).toBe(yesterday);
    for (const [index, day] of days.entries()) {
      expect(day.untilSeconds - day.sinceSeconds).toBe(86_400);
      if (index > 0) expect(day.sinceSeconds).toBe(days[index - 1]?.untilSeconds);
    }
    const [bounds] = await operatorQuery<{ since: number }[]>`
      SELECT extract(epoch FROM (${yesterday}::date::timestamp AT TIME ZONE o.timezone))::bigint::int AS since
      FROM tenancy.organizations o WHERE o.id = ${organizationId}`;
    expect(days.at(-1)?.sinceSeconds).toBe(bounds?.since);

    expect(
      await repository.findOldestAccountSnapshotDate({ organizationId, channelAccountId }),
    ).toBeNull();
    const before = await organizationDay(20);
    const inside = await organizationDay(3);
    await repository.upsertSnapshot(snapshot({ snapshot_date: before }));
    await repository.upsertSnapshot(snapshot({ snapshot_date: inside }));
    await repository.upsertSnapshot(
      snapshot({
        subject: 'media',
        instagram_media_id: '17900000000000001',
        snapshot_date: yesterday,
      }),
    );

    expect(
      await repository.findOldestAccountSnapshotDate({ organizationId, channelAccountId }),
    ).toBe(before);
    expect(
      await repository.listAccountSnapshotDates({
        organizationId,
        channelAccountId,
        from: oldestInWindow,
        to: yesterday,
      }),
    ).toEqual([inside]);
  });

  it("splits by the snapshot's month: this month's part exists for the date key", async () => {
    const month = new Date().toISOString().slice(0, 7).replace('-', '');
    const [row] = await operatorQuery<{ exists: boolean }[]>`
      SELECT to_regclass(${`app.instagram_insight_snapshots_p${month}`}) IS NOT NULL AS exists`;

    expect(row?.exists).toBe(true);
  });

  it('stores one row per story; a repeat delivery refreshes its numbers', async () => {
    const repository = new InstagramStoryInsightRepository(operatorHandle());
    const values = {
      organization_id: organizationId,
      channel_account_id: channelAccountId,
      instagram_story_id: '17900000000000006',
      received_at: new Date(),
    };

    const first = await repository.store({
      ...values,
      public_id: generatePublicId('instagramStoryInsight'),
      metrics: { reach: 40 },
    });
    const repeat = await repository.store({
      ...values,
      public_id: generatePublicId('instagramStoryInsight'),
      metrics: { reach: 44 },
      received_at: new Date(Date.now() + 1000),
    });

    expect(first.isNew).toBe(true);
    expect(repeat.isNew).toBe(false);
    expect(repeat.row.id).toBe(first.row.id);
    expect(repeat.row.metrics).toEqual({ reach: 44 });
  });
});

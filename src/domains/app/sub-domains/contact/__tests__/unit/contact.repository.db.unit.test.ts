import { isNotNull } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { beforeEach, describe, expect, it } from 'vitest';
import { pool } from '@/infrastructure/database/connection.js';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { ContactRepository } from '@/domains/app/sub-domains/contact/contact.repository.js';
import { contact_activities } from '@/domains/app/sub-domains/contact/contact-activity.schema.js';
import type { ContactRepositoryListQuery } from '@/domains/app/sub-domains/contact/contact.types.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/** One statement as the driver sent it. */
interface SentStatement {
  query: string;
  parameters: unknown[];
}

/**
 * The contact list's page query against the database (routes-final § 3.A.3, CT2, S5, D56): every sort
 * and direction reads one account's rows in order from an index — the "last message" sort from the
 * activity table's — so a page never sorts the account's contacts. The statement planned is the repository's own, captured as the driver sends it.
 */
describe('ContactRepository.list (database)', () => {
  let organizationId: number;
  let channelAccountId: number;

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    organizationId = organization.id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    for (const username of ['avery', null, 'jordan', 'river', null]) {
      await insertContact({ organizationId, instagramAccountId: account.id, username });
    }
  });

  /** The first statement the repository's list sends for `sort` and `order` — its page query. */
  async function capturePageStatement(
    query: Pick<ContactRepositoryListQuery, 'sort' | 'order'>,
  ): Promise<SentStatement> {
    const statements: SentStatement[] = [];
    const capturing = drizzle({
      client: pool,
      logger: {
        logQuery: (text, parameters) => statements.push({ query: text, parameters }),
      },
    });
    await new ContactRepository(capturing as unknown as RequestScopedPostgresDatabase).list({
      organizationId,
      query: {
        limit: 25,
        after: undefined,
        q: undefined,
        tags: [],
        tagsMatch: undefined,
        hasEmail: undefined,
        hasPhone: undefined,
        isFollowingAccount: undefined,
        firstSeenFrom: undefined,
        firstSeenTo: undefined,
        channelAccountId,
        automationPublicId: undefined,
        isOptedOut: undefined,
        isAutomationsPaused: undefined,
        cameInVia: [],
        firstAutomationPublicId: undefined,
        isInAutomation: undefined,
        isUnread: undefined,
        assignee: undefined,
        isWindowOpen: undefined,
        followersMin: undefined,
        followersMax: undefined,
        conditionsText: undefined,
        filterWhere: undefined,
        ...query,
      },
    });
    const [pageStatement] = statements;
    if (pageStatement === undefined) throw new Error('the list sent no statement');
    return pageStatement;
  }

  /** The statement's plan when the planner may choose an index for the order, and a sort only as the last resort. */
  async function readPlan({ query, parameters }: SentStatement): Promise<string> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // The table is tiny, so the planner would scan and sort it: this asks "COULD an index give the
      // order?" — which is what a changed ORDER BY or index would break.
      await client.query('SET LOCAL enable_seqscan = off');
      await client.query('SET LOCAL enable_bitmapscan = off');
      await client.query('SET LOCAL enable_sort = off');
      const { rows } = await client.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN (FORMAT TEXT) ${query}`,
        parameters,
      );
      return rows.map((row) => row['QUERY PLAN']).join('\n');
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  }

  it.each([
    ['username', 'desc', 'idx_contacts_account_username_desc_id'],
    ['username', 'asc', 'idx_contacts_account_username_id'],
    ['last_message_received_at', 'desc', 'idx_contact_activities_account_last_message_received_at'],
    ['last_message_received_at', 'asc', 'idx_contact_activities_account_last_message_received_at'],
    ['first_seen_at', 'desc', 'idx_contacts_account_first_seen_at_id'],
    ['first_seen_at', 'asc', 'idx_contacts_account_first_seen_at_id'],
  ] as const)('reads %s %s in order from %s, sorting nothing', async (sort, order, indexName) => {
    const plan = await readPlan(await capturePageStatement({ sort, order }));

    expect(plan).toContain(indexName);
    expect(plan).not.toMatch(/\bSort\b/);
  });
});

/**
 * The filtered reads that join the activity row (feat-audience CT13, CTC5): the first page's capped
 * total counts over the same join the page reads, and a bulk piece locks the contact rows only —
 * the activity row it reads for a condition stays free for event processing.
 */
describe('ContactRepository filtered reads over the activity row (database)', () => {
  let organizationId: number;
  let channelAccountId: number;
  let instagramAccountId: number;

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    organizationId = organization.id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    instagramAccountId = account.id;
  });

  it('counts the first page total over the activity join a condition reads', async () => {
    const messagedAt = new Date();
    for (const username of ['messaged', 'also_messaged']) {
      await insertContact({
        organizationId,
        instagramAccountId,
        username,
        last_direct_message_received_at: messagedAt,
      });
    }
    // Only commented: no direct message on her activity row.
    await insertContact({ organizationId, instagramAccountId, username: 'commented' });

    const page = await new ContactRepository(
      drizzle({ client: pool }) as unknown as RequestScopedPostgresDatabase,
    ).list({
      organizationId,
      query: {
        limit: 1,
        after: undefined,
        q: undefined,
        sort: 'first_seen_at',
        order: 'desc',
        tags: [],
        tagsMatch: undefined,
        hasEmail: undefined,
        hasPhone: undefined,
        isFollowingAccount: undefined,
        firstSeenFrom: undefined,
        firstSeenTo: undefined,
        channelAccountId,
        automationPublicId: undefined,
        isOptedOut: undefined,
        isAutomationsPaused: undefined,
        cameInVia: [],
        firstAutomationPublicId: undefined,
        isInAutomation: undefined,
        isUnread: undefined,
        assignee: undefined,
        isWindowOpen: undefined,
        followersMin: undefined,
        followersMax: undefined,
        conditionsText: '{"op":"and","items":[]}',
        filterWhere: isNotNull(contact_activities.last_direct_message_received_at),
      },
    });

    expect(page.items).toHaveLength(1);
    expect(page.total).toBe(2);
  });

  it('locks the selected contact rows only, never their activity rows', async () => {
    const contact = await insertContact({
      organizationId,
      instagramAccountId,
      username: 'avery',
      last_direct_message_received_at: new Date(),
    });
    const lockingClient = await pool.connect();
    const otherClient = await pool.connect();
    try {
      await lockingClient.query('BEGIN');
      const locked = await new ContactRepository(
        drizzle({ client: lockingClient }) as unknown as RequestScopedPostgresDatabase,
      ).lockBulkPiece({
        organizationId,
        channelAccountId,
        contactPublicIds: null,
        filter: {
          where: isNotNull(contact_activities.last_direct_message_received_at),
          q: undefined,
        },
        afterContactId: 0,
        limit: 10,
      });
      expect(locked.map((row) => row.id)).toEqual([contact.id]);

      await otherClient.query('BEGIN');
      // The activity row is free: event processing may write her times while the piece holds her.
      await expect(
        otherClient.query(
          'SELECT contact_id FROM app.contact_activities WHERE contact_id = $1 FOR UPDATE NOWAIT',
          [contact.id],
        ),
      ).resolves.toMatchObject({ rowCount: 1 });
      // The contact row is held until the piece commits.
      await expect(
        otherClient.query('SELECT id FROM app.contacts WHERE id = $1 FOR UPDATE NOWAIT', [
          contact.id,
        ]),
      ).rejects.toMatchObject({ code: '55P03' });
    } finally {
      await otherClient.query('ROLLBACK');
      await lockingClient.query('ROLLBACK');
      otherClient.release();
      lockingClient.release();
    }
  });
});

import { isNotNull } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { beforeEach, describe, expect, it } from 'vitest';
import { pool } from '@/infrastructure/database/connection.js';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { ContactRepository } from '@/domains/app/sub-domains/contact/contact.repository.js';
import { contact_activities } from '@/domains/app/sub-domains/contact/contact-activity.schema.js';
import type { ContactRepositoryListQuery } from '@/domains/app/sub-domains/contact/contact.types.js';
import {
  eraseContactRow,
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  insertContactProperty,
  insertContactPropertyValue,
  readValuesOfContact,
  readValuesOfProperty,
} from '@/domains/app/sub-domains/contact/contact-property/__tests__/factories/contact-property.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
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
        isFollowedByAccount: undefined,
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
        isFollowedByAccount: undefined,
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

/**
 * The detail's and the export's `automations_triggered` (feat-audience CT10, CTC12): every stored
 * run of each contact, whatever its status, counted by `(organization_id, contact_id)` in one
 * batched read — a contact with none is absent, another organization's runs are never counted.
 */
describe('ContactRepository.countAutomationRunsByContact (database)', () => {
  let organizationId: number;
  let instagramAccountId: number;

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    organizationId = organization.id;
    instagramAccountId = (await insertInstagramAccount({ organizationId })).id;
  });

  function repository(): ContactRepository {
    return new ContactRepository(
      drizzle({ client: pool }) as unknown as RequestScopedPostgresDatabase,
    );
  }

  it('counts every stored run of each contact whatever its status, in one batched read', async () => {
    const giveaway = await insertAutomation({ organizationId, instagramAccountId });
    const priceReply = await insertAutomation({ organizationId, instagramAccountId });
    const avery = await insertContact({ organizationId, instagramAccountId, username: 'avery' });
    const jordan = await insertContact({ organizationId, instagramAccountId, username: 'jordan' });
    const river = await insertContact({ organizationId, instagramAccountId, username: 'river' });
    const ended = { waiting_for: null, waiting_since_at: null } as const;
    // Avery: one open, one completed, one cancelled run — three.
    await insertAutomationRun({ organizationId, automationId: giveaway.id, contactId: avery.id });
    await insertAutomationRun({
      organizationId,
      automationId: giveaway.id,
      contactId: avery.id,
      ...ended,
      status: 'completed',
      current_step: 'messages',
      completed_at: new Date(),
    });
    await insertAutomationRun({
      organizationId,
      automationId: priceReply.id,
      contactId: avery.id,
      ...ended,
      status: 'cancelled',
      cancel_reason: 'contact_excluded',
      cancelled_at: new Date(),
    });
    // Jordan: one failed run.
    await insertAutomationRun({
      organizationId,
      automationId: priceReply.id,
      contactId: jordan.id,
      ...ended,
      status: 'failed',
      failed_at: new Date(),
    });
    // River: none.

    const counts = await repository().countAutomationRunsByContact({
      organizationId,
      contactIds: [avery.id, jordan.id, river.id],
    });

    expect(counts.get(avery.id)).toBe(3);
    expect(counts.get(jordan.id)).toBe(1);
    expect(counts.has(river.id)).toBe(false);
  });

  it("never counts another organization's runs, and reads nothing for no contacts", async () => {
    const other = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    const otherAccount = await insertInstagramAccount({ organizationId: other.id });
    const otherAutomation = await insertAutomation({
      organizationId: other.id,
      instagramAccountId: otherAccount.id,
    });
    const foreign = await insertContact({
      organizationId: other.id,
      instagramAccountId: otherAccount.id,
    });
    await insertAutomationRun({
      organizationId: other.id,
      automationId: otherAutomation.id,
      contactId: foreign.id,
    });

    const counts = await repository().countAutomationRunsByContact({
      organizationId,
      contactIds: [foreign.id],
    });

    expect(counts.size).toBe(0);
    expect(
      (await repository().countAutomationRunsByContact({ organizationId, contactIds: [] })).size,
    ).toBe(0);
  });
});

/**
 * The erase against the database (feat-audience CT12, CP12, ROUTE row R7): her custom property values
 * are deleted in the erase's own unit — the single and the bulk delete share it — and every other
 * contact's values and the property itself stay.
 */
describe('ContactRepository.erase — custom property values (database)', () => {
  it('deletes her property values and keeps the others and the property', async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    const account = await insertInstagramAccount({ organizationId: organization.id });
    const size = await insertContactProperty({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      propertyType: 'number',
    });
    const plan = await insertContactProperty({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      propertyType: 'one_of',
    });
    const erased = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    const kept = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    for (const contactId of [erased.id, kept.id]) {
      await insertContactPropertyValue({
        organizationId: organization.id,
        contactId,
        property: size,
        value: 42,
      });
      await insertContactPropertyValue({
        organizationId: organization.id,
        contactId,
        property: plan,
        value: 'gold',
      });
    }

    await eraseContactRow({
      organizationPublicId: organization.public_id,
      organizationId: organization.id,
      contactId: erased.id,
    });

    expect(
      await readValuesOfContact({ organizationId: organization.id, contactId: erased.id }),
    ).toEqual([]);
    expect(
      await readValuesOfContact({ organizationId: organization.id, contactId: kept.id }),
    ).toHaveLength(2);
    expect(await readValuesOfProperty(size.id)).toHaveLength(1);
  });
});

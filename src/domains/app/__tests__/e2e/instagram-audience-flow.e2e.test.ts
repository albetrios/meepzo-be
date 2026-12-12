import type { Queue } from 'bullmq';
import type { FastifyInstance } from 'fastify';
import nock from 'nock';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  type Mocked,
  vi,
} from 'vitest';
import type { ObjectStoragePort } from '@/infrastructure/storage/object-storage.port.js';
import { getDefaultS3ObjectStorageAdapter } from '@/infrastructure/storage/s3-adapter.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import {
  type AutomationRunFixtureRow,
  insertAutomationRun,
  readRunRow,
} from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  CONTACT_EXPORT_BYTE_ORDER_MARK,
  CONTACT_EXPORT_DOWNLOAD_LINK_SECONDS,
  CONTACT_EXPORT_FIXED_COLUMNS,
} from '@/domains/app/sub-domains/contact/contact-export/contact-export.constants.js';
import {
  CONTACT_TAGS_PATH,
  CONTACTS_PATH,
  type ContactFixtureRow,
  contactPath,
  insertContact,
  readContactRow,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { contactPropertyPath } from '@/domains/app/sub-domains/contact/contact-property/__tests__/factories/contact-property.factory.js';
import { readStagedAuditRows } from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import { readInstagramOutgoingMessages } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createObjectStoragePortMock } from '@/tests/helpers/object-storage-mock.helper.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { injectAuthenticated } from '@/tests/helpers/test-http-inject.helper.js';
import {
  type FlowAccount,
  emptyFlowQueues,
  openFlowQueues,
  postAsMember,
  readBroadcast,
  readFlowAccount,
  readRecipients,
  workDatabaseTasks,
} from './instagram-broadcast-flow.helper.js';
import {
  type ConnectedInstagramTeam,
  connectInstagramTeam,
  liveAutomation,
} from './instagram-retention-erasure.helper.js';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 120_000 });

const HOUR = 3_600_000;

/** One contact of the flow's account: her custom property values, her chat and her standing. */
interface FlowPerson {
  username: string;
  /** Her `plan` and `orders` values, set by the team over route 20 (none when empty). */
  properties: { plan?: 'gold' | 'silver'; orders?: number };
  /** She wrote 2 hours ago (open) or 3 days ago (closed). */
  isChatOpen: boolean;
  /** What leaves her out of every broadcast audience — never off the list (AU-D7). */
  exclusion?: 'opted_out' | 'automations_paused' | 'recent_broadcast';
  /** She holds an open automation run (feat-audience R2). */
  isInFlow?: boolean;
}

/** The account's nine contacts, in the order they are added (their internal ids ascend). */
const PEOPLE: readonly FlowPerson[] = [
  { username: 'avery.gold', properties: { plan: 'gold', orders: 5 }, isChatOpen: true },
  {
    username: 'blake.gold',
    properties: { plan: 'gold', orders: 3 },
    isChatOpen: true,
    isInFlow: true,
  },
  { username: 'casey.gold', properties: { plan: 'gold', orders: 4 }, isChatOpen: false },
  {
    username: 'devon.gold',
    properties: { plan: 'gold', orders: 10 },
    isChatOpen: true,
    exclusion: 'opted_out',
  },
  {
    username: 'emery.gold',
    properties: { plan: 'gold', orders: 7 },
    isChatOpen: true,
    exclusion: 'automations_paused',
  },
  {
    username: 'finley.gold',
    properties: { plan: 'gold', orders: 6 },
    isChatOpen: true,
    exclusion: 'recent_broadcast',
  },
  { username: 'gray.silver', properties: { plan: 'silver', orders: 9 }, isChatOpen: true },
  { username: 'harper.gold', properties: { plan: 'gold', orders: 1 }, isChatOpen: true },
  { username: 'indigo.plain', properties: {}, isChatOpen: true },
];

/** Whom the screen's chips — plan is gold, at least 3 orders — select on the list. */
const LISTED = [
  'avery.gold',
  'blake.gold',
  'casey.gold',
  'devon.gold',
  'emery.gold',
  'finley.gold',
];

/** The listed contacts every broadcast audience leaves out: opted out, paused, a broadcast today. */
const EXCLUDED = ['devon.gold', 'emery.gold', 'finley.gold'];

/** The audience whose chat is open now — what a `now` build takes. */
const CAN_RECEIVE_NOW = ['avery.gold', 'blake.gold'];

/** Of them, the one holding an open automation run — skipped `in_automation`. */
const IN_FLOW = ['blake.gold'];

/** The contacts the chips leave out — still there after the bulk delete. */
const NOT_LISTED = ['gray.silver', 'harper.gold', 'indigo.plain'];

/** The audience count as route 82 answers it (feat-audience § 2.B.6). */
interface AudienceCount {
  matched: number | null;
  can_receive_now: number | null;
  skipped_in_automation: number | null;
  is_counting: boolean;
}

/** The contact export as RC-8 answers it (feat-audience § 1.D.6), the fields the flow reads. */
interface ContactExportAnswer {
  id: string;
  status: string;
  row_count: number | null;
  is_truncated: boolean;
  download_url: string | null;
  download_url_expires_at: string | null;
}

/**
 * Flow — one account's audience end to end (feat-audience ROUTE row R12; AC-1, AC-4, AC-10, AC-14,
 * AC-16, AC-18; routes-final § 1.A–1.D, § 2.A–2.C): the team adds two custom properties and sets
 * them on its contacts over the routes; the screen's chips go to the contact list as `conditions`;
 * the same tree is saved as a segment, whose audience count is the list's total less the audience
 * exclusions with `skipped_in_automation` its in-flow part — and a Viewer lists, opens and counts
 * it; "add tag to all matching", a `now` broadcast that skips the contact in a flow, a CSV export
 * and a bulk delete of the same filter each act on exactly the listed set, the app's own task
 * handlers working the shared database-task queue. Object storage is the port mock.
 */
describe('Flow — one account’s audience end to end (feat-audience R12)', () => {
  let app: FastifyInstance;
  let queues: Queue[];
  let team: ConnectedInstagramTeam;
  let account: FlowAccount;
  let storage: Mocked<ObjectStoragePort>;

  beforeAll(async () => {
    ({ app } = await createTestApp());
    queues = openFlowQueues();
  });

  afterAll(async () => {
    await emptyFlowQueues(queues);
    await Promise.all(queues.map((queue) => queue.close()));
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    nock.cleanAll();
    await emptyFlowQueues(queues);
    team = await connectInstagramTeam(app);
    account = await readFlowAccount(team);
    // The export's file goes to the object-storage port mock (the app's default adapter, spied).
    storage = createObjectStoragePortMock();
    const adapter = getDefaultS3ObjectStorageAdapter();
    vi.spyOn(adapter, 'putObject').mockImplementation(storage.putObject);
    vi.spyOn(adapter, 'createPresignedDownloadUrl').mockImplementation(
      storage.createPresignedDownloadUrl,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    nock.cleanAll();
  });

  /** The database-task queue: bulk pieces, audience pieces and export builds run there. */
  function databaseTasks(): Queue {
    const [queue] = queues;
    if (queue === undefined) throw new Error('the flow opened no database-task queue');
    return queue;
  }

  /** A GET of `token`'s member; answers the body of a 200. */
  async function getAsMember<T>({
    token,
    url,
  }: {
    token: string;
    url: string;
  }): Promise<{ data: T; meta?: { pagination?: { estimated_total?: number } } }> {
    const response = await injectAuthenticated(app, { method: 'GET', url, token });
    expect(response.statusCode, response.body).toBe(200);
    return response.json() as { data: T; meta?: { pagination?: { estimated_total?: number } } };
  }

  /** Route 18 for the account (one page of 100, as the Owner unless named), with `query` added. */
  async function listContacts({
    query = '',
    token = team.ownerToken,
  }: {
    query?: string;
    token?: string;
  } = {}): Promise<{ publicIds: string[]; estimatedTotal: number | undefined }> {
    const body = await getAsMember<Array<{ id: string }>>({
      token,
      url: `${CONTACTS_PATH}?channel_account_id=${account.channelAccountPublicId}&limit=100${query === '' ? '' : `&${query}`}`,
    });
    return {
      publicIds: body.data.map((contact) => contact.id).sort(),
      estimatedTotal: body.meta?.pagination?.estimated_total,
    };
  }

  /** Route 22: the account's tag counts as the team reads them (catalog fields stay on the row). */
  async function readTagCounts(): Promise<Array<{ tag: string; contact_count: number }>> {
    const body = await getAsMember<Array<{ tag: string; contact_count: number }>>({
      token: team.viewerToken,
      url: `${CONTACT_TAGS_PATH}?channel_account_id=${account.channelAccountPublicId}`,
    });
    return body.data.map((entry) => ({ tag: entry.tag, contact_count: entry.contact_count }));
  }

  /**
   * Adds {@link PEOPLE}: each contact as Instagram brought her (her chat time, an opt-out, a recent
   * broadcast), an open run for the one in a flow, then — as the team does over route 20 (RC-11) — her
   * property values, the `vip` tag and, for one, her automations paused. Answers them by username
   * and the open run.
   */
  async function addPeople(): Promise<{
    contacts: Map<string, ContactFixtureRow>;
    openRun: AutomationRunFixtureRow;
  }> {
    const catalog = await liveAutomation({
      team,
      name: 'Catalog',
      trigger_type: 'dm',
      keywords: ['catalog'],
    });
    const contacts = new Map<string, ContactFixtureRow>();
    let openRun: AutomationRunFixtureRow | undefined;
    for (const person of PEOPLE) {
      const contact = await insertContact({
        organizationId: team.organization.id,
        instagramAccountId: account.instagramAccountId,
        username: person.username,
        last_direct_message_received_at: new Date(Date.now() - (person.isChatOpen ? 2 : 72) * HOUR),
        ...(person.exclusion === 'opted_out' ? { opted_out_at: new Date() } : {}),
        ...(person.exclusion === 'recent_broadcast'
          ? { last_broadcast_at: new Date(Date.now() - HOUR) }
          : {}),
      });
      if (person.isInFlow === true) {
        // An open run: the factory's default waits for her email (its open key written too).
        openRun = await insertAutomationRun({
          organizationId: team.organization.id,
          automationId: catalog.id,
          contactId: contact.id,
        });
      }
      const response = await injectAuthenticated(app, {
        method: 'PATCH',
        url: contactPath(contact.public_id),
        token: team.editorToken,
        payload: {
          add_tags: ['vip'],
          ...(Object.keys(person.properties).length === 0 ? {} : { properties: person.properties }),
          ...(person.exclusion === 'automations_paused' ? { is_automations_paused: true } : {}),
        },
      });
      expect(response.statusCode, response.body).toBe(200);
      expect((response.json() as { data: { properties: unknown } }).data.properties).toEqual(
        person.properties,
      );
      contacts.set(person.username, contact);
    }
    if (openRun === undefined) throw new Error('nobody of the flow is in an automation');
    return { contacts, openRun };
  }

  it('custom properties set over the routes; the chips on the list and as a saved segment select the same people; the count is the list less the exclusions, skipped_in_automation its in-flow part; tag, broadcast, export and bulk delete act on exactly the listed set; a Viewer reads the segment (AC-1, AC-4, AC-10, AC-14, AC-16, AC-18)', async () => {
    const channelAccountId = account.channelAccountPublicId;

    // The team adds two custom properties (RC-2, AC-18).
    const plan = await postAsMember<{ id: string; key: string; type: string }>({
      app,
      token: team.ownerToken,
      path: '/app/contact-properties',
      payload: {
        channel_account_id: channelAccountId,
        key: 'plan',
        label: 'Plan',
        type: 'one_of',
        options: [
          { value: 'gold', label: 'Gold' },
          { value: 'silver', label: 'Silver' },
        ],
      },
    });
    const orders = await postAsMember<{ id: string; key: string; type: string }>({
      app,
      token: team.ownerToken,
      path: '/app/contact-properties',
      payload: {
        channel_account_id: channelAccountId,
        key: 'orders',
        label: 'Orders',
        type: 'number',
      },
    });
    expect([plan, orders]).toMatchObject([
      { key: 'plan', type: 'one_of' },
      { key: 'orders', type: 'number' },
    ]);
    const { contacts, openRun } = await addPeople();
    const contactOf = (username: string): ContactFixtureRow => {
      const contact = contacts.get(username);
      if (contact === undefined) throw new Error(`no contact ${username}`);
      return contact;
    };
    const publicIdsOf = (usernames: readonly string[]): string[] =>
      usernames.map((username) => contactOf(username).public_id).sort();
    const avery = contactOf('avery.gold');
    const blake = contactOf('blake.gold');

    // Her values are read on the contact (RC-10, AC-18).
    const opened = await getAsMember<{ properties: unknown }>({
      token: team.viewerToken,
      url: contactPath(avery.public_id),
    });
    expect(opened.data.properties).toEqual({ plan: 'gold', orders: 5 });

    // The screen's chips go to the list as `conditions` (RC-9, AC-1).
    const chips = {
      op: 'and',
      items: [
        { field: 'property', property_id: plan.id, operator: 'is_any_of', values: ['gold'] },
        { field: 'property', property_id: orders.id, operator: 'at_least', value: 3 },
      ],
    };
    const conditionsText = JSON.stringify(chips);
    const conditionsQuery = `conditions=${encodeURIComponent(conditionsText)}`;
    const listed = await listContacts({ query: conditionsQuery });
    expect(listed.publicIds).toEqual(publicIdsOf(LISTED));
    expect(listed.estimatedTotal).toBe(LISTED.length);
    const listedInFlow = await listContacts({ query: `${conditionsQuery}&is_in_automation=true` });
    expect(listedInFlow.publicIds).toEqual(publicIdsOf(IN_FLOW));

    // The same tree saved as a segment (RC-14) and counted (RC-18): the list's total less the
    // audience exclusions; `skipped_in_automation` is the in-flow part of who can receive now.
    const segment = await postAsMember<{ id: string }>({
      app,
      token: team.editorToken,
      path: '/app/segments',
      payload: { channel_account_id: channelAccountId, name: 'Gold regulars', conditions: chips },
    });
    const count = await postAsMember<AudienceCount>({
      app,
      token: team.ownerToken,
      path: '/app/segments/audience-count',
      payload: { channel_account_id: channelAccountId, segment_id: segment.id },
    });
    expect(count).toMatchObject({
      matched: listed.publicIds.length - EXCLUDED.length,
      can_receive_now: CAN_RECEIVE_NOW.length,
      skipped_in_automation: listedInFlow.publicIds.length,
      is_counting: false,
    });

    // A Viewer lists, opens and counts the segment (RC-13, RC-15, RC-18 — `contact:read`).
    const viewerList = await getAsMember<Array<{ id: string }>>({
      token: team.viewerToken,
      url: `${testApiPath('/app/segments')}?channel_account_id=${channelAccountId}`,
    });
    expect(viewerList.data.map((item) => item.id)).toEqual([segment.id]);
    const viewerOpen = await getAsMember<{ id: string; conditions: unknown }>({
      token: team.viewerToken,
      url: testApiPath(`/app/segments/${segment.id}`),
    });
    expect(viewerOpen.data).toMatchObject({ id: segment.id, conditions: chips });
    const viewerCount = await postAsMember<AudienceCount>({
      app,
      token: team.viewerToken,
      path: '/app/segments/audience-count',
      payload: { channel_account_id: channelAccountId, segment_id: segment.id },
    });
    expect(viewerCount).toMatchObject({
      matched: count.matched,
      can_receive_now: count.can_receive_now,
      skipped_in_automation: count.skipped_in_automation,
    });

    // A property the saved segment names cannot be deleted (RC-5, AC-18).
    const refusedDelete = await injectAuthenticated(app, {
      method: 'DELETE',
      url: contactPropertyPath(plan.id),
      token: team.ownerToken,
    });
    expect(refusedDelete.statusCode).toBe(409);
    expect((refusedDelete.json() as { error: { reason?: string } }).error.reason).toBe(
      'contact_property_in_use',
    );

    // "Add tag to all matching" (RC-12, AC-4): the same filter, exactly the listed set.
    const tagged = await postAsMember({
      app,
      token: team.editorToken,
      path: '/app/contacts/bulk-actions',
      payload: {
        channel_account_id: channelAccountId,
        action: 'add_tag',
        tag: 'campaign',
        filter: { conditions: conditionsText },
      },
    });
    expect(tagged).toEqual({ action: 'add_tag', matched_count: LISTED.length, is_queued: true });
    expect(await workDatabaseTasks({ app, queue: databaseTasks() })).toContain(
      'contact-bulk-action',
    );
    expect((await listContacts({ query: 'tags=campaign' })).publicIds).toEqual(publicIdsOf(LISTED));
    expect(await readTagCounts()).toEqual([
      { tag: 'vip', contact_count: PEOPLE.length },
      { tag: 'campaign', contact_count: LISTED.length },
    ]);

    // A `now` broadcast to the segment with `skip_in_automation` (RC-19, RC-22, AC-10): the build
    // takes who can receive now, records the one in a flow `skipped` · `in_automation` with no
    // message, and its `matched` and `skipped` are the preview's numbers.
    const draft = await postAsMember<{ id: string; skip_in_automation: boolean }>({
      app,
      token: team.editorToken,
      path: '/app/broadcasts',
      payload: {
        channel_account_id: channelAccountId,
        name: 'Gold week',
        messages: [{ kind: 'text', wait_minutes: 0, text: 'Hi {name}, gold week is live.' }],
        segment_id: segment.id,
        skip_in_automation: true,
      },
    });
    expect(draft.skip_in_automation).toBe(true);
    await postAsMember({
      app,
      token: team.editorToken,
      path: `/app/broadcasts/${draft.id}/send`,
      payload: { mode: 'now' },
    });
    expect(await workDatabaseTasks({ app, queue: databaseTasks() })).toContain(
      'broadcast-audience',
    );
    const broadcast = await readBroadcast(draft.id);
    expect(broadcast).toMatchObject({
      status: 'sending',
      matched: count.can_receive_now,
      skipped: count.skipped_in_automation,
    });
    const recipients = await readRecipients(broadcast.id);
    expect(recipients.map((row) => row.contact_id)).toEqual(
      CAN_RECEIVE_NOW.map((username) => contactOf(username).id).sort((left, right) => left - right),
    );
    expect(recipients).toMatchObject([
      { contact_id: avery.id, status: 'waiting' },
      { contact_id: blake.id, status: 'skipped', reason: 'in_automation' },
    ]);
    const broadcastMessages = (await readInstagramOutgoingMessages(team.organization.id)).filter(
      (row) => row.broadcast_id === broadcast.id,
    );
    expect(broadcastMessages.map((row) => row.contact_id)).toEqual([avery.id]);

    // A CSV export of the same filter (RC-7, RC-8 — AC-4, AC-16): built in the background, exactly
    // the listed rows, the fixed columns then one per property, a fresh 15-minute link.
    const started = await postAsMember<ContactExportAnswer>({
      app,
      token: team.ownerToken,
      path: '/app/contact-exports',
      payload: { channel_account_id: channelAccountId, filter: { conditions: conditionsText } },
    });
    expect(started.status).toBe('pending');
    expect(await workDatabaseTasks({ app, queue: databaseTasks() })).toContain('contact-export');
    const exported = await getAsMember<ContactExportAnswer>({
      token: team.ownerToken,
      url: testApiPath(`/app/contact-exports/${started.id}`),
    });
    expect(exported.data).toMatchObject({
      id: started.id,
      status: 'completed',
      row_count: LISTED.length,
      is_truncated: false,
      download_url: 'https://presigned.example/download',
    });
    const linkLifeMilliseconds =
      new Date(exported.data.download_url_expires_at ?? 0).getTime() - Date.now();
    expect(linkLifeMilliseconds).toBeGreaterThan(
      (CONTACT_EXPORT_DOWNLOAD_LINK_SECONDS - 60) * 1000,
    );
    expect(linkLifeMilliseconds).toBeLessThanOrEqual(CONTACT_EXPORT_DOWNLOAD_LINK_SECONDS * 1000);
    expect(storage.putObject).toHaveBeenCalledTimes(1);
    const file = storage.putObject.mock.calls[0]?.[0].body.toString('utf8') ?? '';
    // No cell of this flow holds a comma or a quote, so each line splits on commas.
    const [header = '', ...lines] = file
      .replace(CONTACT_EXPORT_BYTE_ORDER_MARK, '')
      .split('\r\n')
      .filter((line) => line !== '');
    const columns = header.split(',');
    expect(columns).toEqual([...CONTACT_EXPORT_FIXED_COLUMNS, 'plan', 'orders']);
    const rows = lines.map((line) =>
      Object.fromEntries(line.split(',').map((cell, index) => [columns[index], cell])),
    );
    expect(rows.map((row) => row.username).sort()).toEqual([...LISTED].sort());
    // A `one_of` value is written as its option's label.
    for (const row of rows) {
      expect(row.plan).toBe('Gold');
      expect(row.tags?.split('|')).toContain('campaign');
    }
    expect(rows.find((row) => row.username === 'avery.gold')).toMatchObject({ orders: '5' });

    // A bulk delete by the same filter (RC-6, AC-14): exactly the listed set erased as the single
    // delete erases — her open run cancelled, her waiting broadcast row skipped, her property values
    // gone — the tag counts right, one audit entry.
    const deletion = await postAsMember({
      app,
      token: team.ownerToken,
      path: '/app/contacts/bulk-deletions',
      payload: { channel_account_id: channelAccountId, filter: { conditions: conditionsText } },
    });
    expect(deletion).toEqual({ action: 'delete', matched_count: LISTED.length, is_queued: true });
    expect(await workDatabaseTasks({ app, queue: databaseTasks() })).toContain(
      'contact-bulk-action',
    );
    expect((await listContacts({ query: conditionsQuery })).publicIds).toEqual([]);
    expect((await listContacts()).publicIds).toEqual(publicIdsOf(NOT_LISTED));
    for (const username of LISTED) {
      const erased = await readContactRow(contactOf(username).id);
      expect(erased).toMatchObject({ instagram_user_id: null, username: null, tags: [] });
      expect(erased?.deleted_at).toBeInstanceOf(Date);
    }
    for (const username of NOT_LISTED) {
      expect(await readContactRow(contactOf(username).id)).toMatchObject({
        deleted_at: null,
        username,
        tags: ['vip'],
      });
    }
    const valueOwners = await operatorQuery<Array<{ contact_id: string }>>`
      SELECT DISTINCT contact_id FROM app.contact_property_values
      WHERE organization_id = ${team.organization.id}`;
    expect(
      valueOwners.map((row) => Number(row.contact_id)).sort((left, right) => left - right),
    ).toEqual(['gray.silver', 'harper.gold'].map((username) => contactOf(username).id));
    expect(await readRunRow(openRun.id)).toMatchObject({
      status: 'cancelled',
      cancel_reason: 'contact_deleted',
    });
    expect(await readRecipients(broadcast.id)).toMatchObject([
      { contact_id: avery.id, status: 'skipped', reason: 'contact_deleted' },
      { contact_id: blake.id, status: 'skipped', reason: 'in_automation' },
    ]);
    expect(await readTagCounts()).toEqual([{ tag: 'vip', contact_count: NOT_LISTED.length }]);
    expect(
      await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.contact.bulk_delete',
      }),
    ).toEqual([
      {
        severity: 'WARNING',
        resource_type: 'contact',
        metadata: {
          channel_account_public_id: channelAccountId,
          matched_count: LISTED.length,
          selection: 'filter',
        },
      },
    ]);
  });
});

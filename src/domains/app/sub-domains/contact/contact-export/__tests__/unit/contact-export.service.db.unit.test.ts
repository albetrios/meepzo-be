import { eq, sql } from 'drizzle-orm';
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, type Mocked, vi } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import type { ObjectStoragePort } from '@/infrastructure/storage/object-storage.port.js';
import { UnprocessableEntityError } from '@/shared/errors/index.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  CONTACT_EXPORT_FIXED_COLUMNS,
  CONTACT_EXPORT_KEEP_HOURS,
} from '@/domains/app/sub-domains/contact/contact-export/contact-export.constants.js';
import { ContactExportRepository } from '@/domains/app/sub-domains/contact/contact-export/contact-export.repository.js';
import { contact_exports } from '@/domains/app/sub-domains/contact/contact-export/contact-export.schema.js';
import { ContactExportService } from '@/domains/app/sub-domains/contact/contact-export/contact-export.service.js';
import type {
  ContactExportCreateInput,
  ContactExportQueuePort,
} from '@/domains/app/sub-domains/contact/contact-export/contact-export.types.js';
import type { ContactService } from '@/domains/app/sub-domains/contact/contact.service.js';
import type { ContactSelection } from '@/domains/app/sub-domains/contact/contact.types.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  insertContactProperty,
  insertContactPropertyValue,
} from '@/domains/app/sub-domains/contact/contact-property/__tests__/factories/contact-property.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { createObjectStoragePortMock } from '@/tests/helpers/object-storage-mock.helper.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createDomainContainers } from '@/worker-containers.js';

/**
 * The contact CSV export against the database (feat-audience routes-final § 1.D, CE1–CE9, WC-5,
 * WC-6 — ROUTE row R11): the request's row and its one queued build, the requester-only read with
 * its stale re-queue and give-up, the fresh download link, and the build — the file's bytes, the
 * selection, the pages and the cap, and each way it ends. The real contact and property services
 * read the contacts; storage and the queue are recorded.
 */

type QueuedBuild = Parameters<ContactExportQueuePort['enqueueContactExport']>[0];

const containers = createDomainContainers(createObjectStoragePortMock());
const { contactService, contactPropertyService } = containers.appDomain;
const { organizationService } = containers.tenancyDomain;

const HOUR_IN_MILLISECONDS = 60 * 60 * 1000;

describe('ContactExportService (database)', () => {
  let organization: { id: number; public_id: string };
  let owner: { id: number; public_id: string };
  let account: { id: number; public_id: string; channel_account_id: number };
  let storage: Mocked<ObjectStoragePort>;
  let queued: QueuedBuild[];
  let service: ContactExportService;

  beforeEach(async () => {
    await cleanupDatabase();
    owner = await createTestUser();
    organization = await createTestOrganization({ ownerUserId: owner.id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    storage = createObjectStoragePortMock();
    queued = [];
    service = buildService();
  });

  /** The service on the real repository and contact services, with `storage` and a recorded queue. */
  function buildService({
    exportQueue,
    exportPageReader,
  }: {
    exportQueue?: ContactExportQueuePort;
    exportPageReader?: Pick<ContactService, 'checkExportFilter' | 'readExportPage'>;
  } = {}): ContactExportService {
    return new ContactExportService({
      contactExportRepository: new ContactExportRepository(),
      organizationService,
      contactService: exportPageReader ?? contactService,
      contactPropertyService,
      objectStorage: storage,
      exportQueue: exportQueue ?? {
        enqueueContactExport: async (input) => {
          queued.push(input);
        },
      },
    });
  }

  const scope = () => PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: organization.public_id });

  /** RC-7 for `userPublicId` (the Owner unless named): the whole account unless `input` narrows it. */
  function requestExport({
    input = {},
    userPublicId = owner.public_id,
  }: {
    input?: Partial<ContactExportCreateInput>;
    userPublicId?: string;
  } = {}) {
    return service.requestExport({
      caller: { scope: scope(), userPublicId },
      input: {
        channelAccountPublicId: account.public_id,
        contactPublicIds: null,
        filter: null,
        ...input,
      },
    });
  }

  /** RC-8 for `userPublicId` (the Owner unless named). */
  function getExport({
    contactExportPublicId,
    userPublicId = owner.public_id,
  }: {
    contactExportPublicId: string;
    userPublicId?: string;
  }) {
    return service.getExport({ caller: { scope: scope(), userPublicId }, contactExportPublicId });
  }

  /** The `contact-export` job's build of one export, its units run directly. */
  function buildExport({
    contactExportPublicId,
    limits,
    runInDatabaseSlot,
  }: {
    contactExportPublicId: string;
    limits?: { maxRows: number; pageSize: number };
    runInDatabaseSlot?: <T>(callback: () => Promise<T>) => Promise<T>;
  }) {
    return service.buildExport({
      scope: scope(),
      contactExportPublicId,
      limits,
      runInDatabaseSlot,
    });
  }

  /** One export row read back as the operator. */
  async function readExportRow(contactExportPublicId: string) {
    const [row] = await getOperatorDatabase()
      .select()
      .from(contact_exports)
      .where(eq(contact_exports.public_id, contactExportPublicId));
    if (row === undefined) throw new Error(`no export ${contactExportPublicId}`);
    return row;
  }

  /** How many export rows the organization holds. */
  async function countExportRows(): Promise<number> {
    const rows = await getOperatorDatabase()
      .select({ id: contact_exports.id })
      .from(contact_exports)
      .where(eq(contact_exports.organization_id, organization.id));
    return rows.length;
  }

  /** Moves an export's row as the operator: its status, attempts or times (the stale cases). */
  async function updateExportRow({
    contactExportPublicId,
    values,
  }: {
    contactExportPublicId: string;
    values: PgUpdateSetSource<typeof contact_exports>;
  }): Promise<void> {
    await getOperatorDatabase()
      .update(contact_exports)
      .set(values)
      .where(eq(contact_exports.public_id, contactExportPublicId));
  }

  /** `now() - <minutes>` on the database clock — the stale check's clock. */
  const minutesAgoOnDatabaseClock = (minutes: number) =>
    sql`now() - make_interval(mins => ${minutes})`;

  /** A `pending` export inserted as the operator with `selection` stored verbatim (attempt 1). */
  async function insertPendingExport(selection: ContactSelection): Promise<string> {
    const contactExportPublicId = generatePublicId('contactExport');
    await getOperatorDatabase()
      .insert(contact_exports)
      .values({
        public_id: contactExportPublicId,
        organization_id: organization.id,
        channel_account_id: account.channel_account_id,
        requested_by_user_id: owner.id,
        selection,
        status: 'pending',
        attempt_count: 1,
        s3_key: `contact-export/${organization.public_id}/${contactExportPublicId}.csv`,
        expires_at: new Date(Date.now() + CONTACT_EXPORT_KEEP_HOURS * HOUR_IN_MILLISECONDS),
      });
    return contactExportPublicId;
  }

  /** The text of the `index`-th stored file (the first unless named). */
  function storedCsv(index = 0): string {
    const stored = storage.putObject.mock.calls[index]?.[0];
    if (stored === undefined) throw new Error(`no file #${index} was stored`);
    return stored.body.toString('utf8');
  }

  /** The first cell (the username) of each data line of a stored CSV. */
  function usernamesIn(csv: string): string[] {
    return csv
      .split('\r\n')
      .slice(1, -1)
      .map((line) => line.split(',')[0] ?? '');
  }

  /** A live contact of the account named `username`, with optional overrides. */
  function contactNamed(
    username: string,
    overrides: Omit<
      Parameters<typeof insertContact>[0],
      'organizationId' | 'instagramAccountId'
    > = {},
  ) {
    return insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      username,
      ...overrides,
    });
  }

  describe('requestExport (RC-7, CE1, CE3)', () => {
    it('inserts a pending export (attempt 1, its object key, kept 24 hours) and queues its first build, naming her', async () => {
      const result = await requestExport();

      expect(result.isCreated).toBe(true);
      expect(result.contactExport).toMatchObject({
        id: expect.stringMatching(/^cexp_[a-z0-9]{21}$/),
        channel_account_id: account.public_id,
        status: 'pending',
        row_count: null,
        is_truncated: false,
        file_name: null,
        byte_size: null,
        download_url: null,
        download_url_expires_at: null,
        error_code: null,
        completed_at: null,
        failed_at: null,
      });
      const contactExportPublicId = result.contactExport.id;
      const row = await readExportRow(contactExportPublicId);
      expect(row).toMatchObject({
        organization_id: organization.id,
        channel_account_id: account.channel_account_id,
        requested_by_user_id: owner.id,
        selection: { contactPublicIds: null, filter: null },
        status: 'pending',
        attempt_count: 1,
        s3_key: `contact-export/${organization.public_id}/${contactExportPublicId}.csv`,
      });
      expect(row.expires_at.getTime() - row.created_at.getTime()).toBe(
        CONTACT_EXPORT_KEEP_HOURS * HOUR_IN_MILLISECONDS,
      );
      expect(queued).toEqual([
        {
          organizationPublicId: organization.public_id,
          contactExportPublicId,
          requesterUserPublicId: owner.public_id,
          attemptNumber: 1,
        },
      ]);
    });

    it('stores the named ids or the filter as sent', async () => {
      const contact = await contactNamed('jordan.lee');
      const named = await requestExport({ input: { contactPublicIds: [contact.public_id] } });
      const member = await createTestUser();
      const filtered = await requestExport({
        input: { filter: { tags: 'vip' } },
        userPublicId: member.public_id,
      });

      expect((await readExportRow(named.contactExport.id)).selection).toEqual({
        contactPublicIds: [contact.public_id],
        filter: null,
      });
      expect((await readExportRow(filtered.contactExport.id)).selection).toEqual({
        contactPublicIds: null,
        filter: { tags: 'vip' },
      });
    });

    it("answers the requester's running export of that account: no second row, no second job (CE3)", async () => {
      const first = await requestExport();
      await updateExportRow({
        contactExportPublicId: first.contactExport.id,
        values: { status: 'processing', processing_started_at: new Date() },
      });

      const again = await requestExport({ input: { filter: { tags: 'vip' } } });

      expect(again.isCreated).toBe(false);
      expect(again.contactExport).toMatchObject({
        id: first.contactExport.id,
        status: 'processing',
      });
      expect(await countExportRows()).toBe(1);
      expect(queued).toHaveLength(1);
    });

    it('starts its own export for another account, another member, or once the last one ended', async () => {
      const first = await requestExport();
      const otherAccount = await insertInstagramAccount({ organizationId: organization.id });
      const member = await createTestUser();

      const ofOtherAccount = await requestExport({
        input: { channelAccountPublicId: otherAccount.public_id },
      });
      const ofMember = await requestExport({ userPublicId: member.public_id });
      await buildExport({ contactExportPublicId: first.contactExport.id });
      const afterTheLast = await requestExport();

      expect([ofOtherAccount, ofMember, afterTheLast].map((result) => result.isCreated)).toEqual([
        true,
        true,
        true,
      ]);
      expect(new Set(queued.map((build) => build.contactExportPublicId)).size).toBe(4);
      expect(await countExportRows()).toBe(4);
    });

    it("refuses another organization's account or an unknown one with 404 channel_account_not_found", async () => {
      const stranger = await createTestUser();
      const otherOrganization = await createTestOrganization({ ownerUserId: stranger.id });
      const foreignAccount = await insertInstagramAccount({ organizationId: otherOrganization.id });

      for (const channelAccountPublicId of [
        foreignAccount.public_id,
        generatePublicId('channelAccount'),
      ]) {
        await expect(requestExport({ input: { channelAccountPublicId } })).rejects.toMatchObject({
          reason: 'channel_account_not_found',
        });
      }
      expect(await countExportRows()).toBe(0);
      expect(queued).toEqual([]);
    });

    it('refuses a filter that does not read with 400 at body.filter… and stores nothing', async () => {
      await expect(
        requestExport({ input: { filter: { conditions: '{"op":' } } }),
      ).rejects.toMatchObject({
        errors: [expect.objectContaining({ field: 'body.filter.conditions' })],
      });
      expect(await countExportRows()).toBe(0);
      expect(queued).toEqual([]);
    });

    it('refuses a personal organization with 422 (and reads it as 404 team_organization_required)', async () => {
      const personalOwner = await createTestUser();
      const personal = await createTestOrganization({
        ownerUserId: personalOwner.id,
        type: 'PERSONAL',
      });
      const caller = {
        scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: personal.public_id }),
        userPublicId: personalOwner.public_id,
      };

      await expect(
        service.requestExport({
          caller,
          input: {
            channelAccountPublicId: account.public_id,
            contactPublicIds: null,
            filter: null,
          },
        }),
      ).rejects.toBeInstanceOf(UnprocessableEntityError);
      await expect(
        service.getExport({ caller, contactExportPublicId: generatePublicId('contactExport') }),
      ).rejects.toMatchObject({ reason: 'team_organization_required' });
    });

    it('keeps the export when the queue add fails — logged, never thrown (the status read re-queues it)', async () => {
      const warn = vi.spyOn(logger, 'warn');
      service = buildService({
        exportQueue: {
          enqueueContactExport: async () => {
            throw new Error('redis down');
          },
        },
      });

      const result = await requestExport();

      expect(result).toMatchObject({ isCreated: true, contactExport: { status: 'pending' } });
      expect((await readExportRow(result.contactExport.id)).attempt_count).toBe(1);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ contactExportPublicId: result.contactExport.id }),
        'app.contact_export.enqueue_failed',
      );
      warn.mockRestore();
    });
  });

  describe('getExport (RC-8, CE2, CE6, CE9)', () => {
    it("reads the requester's own export; another member's read, another organization's or an unknown id is 404 contact_export_not_found", async () => {
      const { contactExport } = await requestExport();
      const member = await createTestUser();
      const stranger = await createTestUser();
      const otherOrganization = await createTestOrganization({ ownerUserId: stranger.id });

      const read = await getExport({ contactExportPublicId: contactExport.id });

      expect(read).toMatchObject({
        isDownloadUrlMinted: false,
        contactExport: { id: contactExport.id, status: 'pending', download_url: null },
      });
      await expect(
        getExport({ contactExportPublicId: contactExport.id, userPublicId: member.public_id }),
      ).rejects.toMatchObject({ reason: 'contact_export_not_found' });
      await expect(
        service.getExport({
          caller: {
            scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: otherOrganization.public_id }),
            userPublicId: stranger.public_id,
          },
          contactExportPublicId: contactExport.id,
        }),
      ).rejects.toMatchObject({ reason: 'contact_export_not_found' });
      await expect(
        getExport({ contactExportPublicId: generatePublicId('contactExport') }),
      ).rejects.toMatchObject({ reason: 'contact_export_not_found' });
    });

    it('leaves a running export inside its stale age as it is: no re-queue', async () => {
      const { contactExport } = await requestExport();
      await updateExportRow({
        contactExportPublicId: contactExport.id,
        values: { updated_at: minutesAgoOnDatabaseClock(1) },
      });

      await getExport({ contactExportPublicId: contactExport.id });
      await updateExportRow({
        contactExportPublicId: contactExport.id,
        values: {
          status: 'processing',
          processing_started_at: minutesAgoOnDatabaseClock(14),
        },
      });
      const read = await getExport({ contactExportPublicId: contactExport.id });

      expect(read.contactExport.status).toBe('processing');
      expect((await readExportRow(contactExport.id)).attempt_count).toBe(1);
      expect(queued).toHaveLength(1);
    });

    it('puts a pending export unqueued for over 2 minutes back with one more attempt and queues it, naming her (WC-6)', async () => {
      const { contactExport } = await requestExport();
      await updateExportRow({
        contactExportPublicId: contactExport.id,
        values: { updated_at: minutesAgoOnDatabaseClock(3) },
      });

      const read = await getExport({ contactExportPublicId: contactExport.id });
      await getExport({ contactExportPublicId: contactExport.id });

      expect(read.contactExport.status).toBe('pending');
      expect((await readExportRow(contactExport.id)).attempt_count).toBe(2);
      expect(queued.at(-1)).toEqual({
        organizationPublicId: organization.public_id,
        contactExportPublicId: contactExport.id,
        requesterUserPublicId: owner.public_id,
        attemptNumber: 2,
      });
      // The re-queue restarted the clock: the second read re-queued nothing.
      expect(queued).toHaveLength(2);
    });

    it('puts a processing export whose build started over 15 minutes ago back to pending (WC-6)', async () => {
      const { contactExport } = await requestExport();
      await updateExportRow({
        contactExportPublicId: contactExport.id,
        values: {
          status: 'processing',
          processing_started_at: minutesAgoOnDatabaseClock(16),
        },
      });

      const read = await getExport({ contactExportPublicId: contactExport.id });

      expect(read.contactExport.status).toBe('pending');
      expect(await readExportRow(contactExport.id)).toMatchObject({
        status: 'pending',
        attempt_count: 2,
        processing_started_at: null,
      });
      expect(queued.map((build) => build.attemptNumber)).toEqual([1, 2]);
    });

    it('fails a stale export with no attempt left: export_stuck, no new job (CE9)', async () => {
      const { contactExport } = await requestExport();
      await updateExportRow({
        contactExportPublicId: contactExport.id,
        values: { attempt_count: 3, updated_at: minutesAgoOnDatabaseClock(3) },
      });

      const read = await getExport({ contactExportPublicId: contactExport.id });

      expect(read.contactExport).toMatchObject({
        status: 'failed',
        error_code: 'export_stuck',
        failed_at: expect.any(String),
        download_url: null,
      });
      expect(queued).toHaveLength(1);
    });

    it('mints a fresh 15-minute link, named as the file, for a completed and unexpired export only (CE6)', async () => {
      const { contactExport } = await requestExport();
      await buildExport({ contactExportPublicId: contactExport.id });
      const row = await readExportRow(contactExport.id);
      const before = Date.now();

      const read = await getExport({ contactExportPublicId: contactExport.id });

      expect(read.isDownloadUrlMinted).toBe(true);
      expect(read.contactExport).toMatchObject({
        status: 'completed',
        download_url: 'https://presigned.example/download',
        file_name: row.file_name,
      });
      const linkEnd = new Date(read.contactExport.download_url_expires_at ?? '').getTime();
      expect(linkEnd).toBeGreaterThanOrEqual(before + 15 * 60 * 1000);
      expect(linkEnd).toBeLessThanOrEqual(Date.now() + 15 * 60 * 1000);
      expect(storage.createPresignedDownloadUrl).toHaveBeenCalledWith({
        key: row.s3_key,
        expiresInSeconds: 15 * 60,
        fileName: row.file_name,
      });

      await updateExportRow({
        contactExportPublicId: contactExport.id,
        values: { expires_at: new Date(Date.now() - 1000) },
      });
      const expired = await getExport({ contactExportPublicId: contactExport.id });

      expect(expired).toMatchObject({
        isDownloadUrlMinted: false,
        contactExport: { status: 'completed', download_url: null, download_url_expires_at: null },
      });
      expect(storage.createPresignedDownloadUrl).toHaveBeenCalledTimes(1);
    });
  });

  describe('buildExport (WC-5, CE4, CE5, CE7)', () => {
    it('writes the file: a byte-order mark, the fixed columns then the property keys, one row per live contact of the account in key order (AU-A14)', async () => {
      const tier = await insertContactProperty({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
        propertyType: 'one_of',
        key: 'tier',
      });
      const joinedOn = await insertContactProperty({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
        propertyType: 'date',
        key: 'joined_on',
      });
      const isWholesale = await insertContactProperty({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
        propertyType: 'yes_no',
        key: 'is_wholesale',
      });
      const collectedAt = new Date('2026-03-01T09:00:00.000Z');
      const alice = await contactNamed('alice', {
        full_name: 'Alice "Al", Smith',
        email: 'alice@example.com',
        email_collected_at: collectedAt,
        followers_count: 1200,
        is_following_account: true,
        follow_checked_at: collectedAt,
        is_followed_by_account: false,
        tags: ['vip', 'lead'],
        came_in_via: 'comment',
        first_seen_at: new Date('2026-03-01T10:00:00.000Z'),
        last_message_received_at: new Date('2026-03-05T12:00:00.000Z'),
        comment_count: 4,
      });
      await contactNamed('bob', {
        first_seen_at: new Date('2026-03-02T10:00:00.000Z'),
        last_message_received_at: new Date('2026-03-06T12:00:00.000Z'),
      });
      await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        instagram_user_id: null,
        deleted_at: new Date(),
      });
      const otherAccount = await insertInstagramAccount({ organizationId: organization.id });
      await insertContact({
        organizationId: organization.id,
        instagramAccountId: otherAccount.id,
        username: 'elsewhere',
      });
      for (const [property, value] of [
        [tier, 'gold'],
        [joinedOn, '2026-01-15'],
        [isWholesale, true],
      ] as const) {
        await insertContactPropertyValue({
          organizationId: organization.id,
          contactId: alice.id,
          property,
          value,
        });
      }
      const { contactExport } = await requestExport();

      const outcome = await buildExport({ contactExportPublicId: contactExport.id });

      const csv = storedCsv();
      expect(csv.startsWith('﻿')).toBe(true);
      expect(csv.slice(1)).toBe(
        [
          [...CONTACT_EXPORT_FIXED_COLUMNS, 'tier', 'joined_on', 'is_wholesale'].join(','),
          'alice,"Alice ""Al"", Smith",alice@example.com,,1200,true,false,vip|lead,comment,2026-03-01T10:00:00.000Z,2026-03-05T12:00:00.000Z,0,4,0,Gold,2026-01-15,true',
          'bob,,,,,,,,,2026-03-02T10:00:00.000Z,2026-03-06T12:00:00.000Z,0,0,0,,,',
          '',
        ].join('\r\n'),
      );
      const byteSize = Buffer.byteLength(csv, 'utf8');
      expect(outcome).toEqual({ kind: 'completed', rowCount: 2, isTruncated: false, byteSize });
      const row = await readExportRow(contactExport.id);
      expect(storage.putObject).toHaveBeenCalledExactlyOnceWith({
        key: row.s3_key,
        body: expect.any(Buffer),
        contentType: 'text/csv; charset=utf-8',
      });
      expect(row).toMatchObject({
        status: 'completed',
        row_count: 2,
        is_truncated: false,
        byte_size: byteSize,
        file_name: expect.stringMatching(/^contacts-account_\d{6}-\d{4}-\d{2}-\d{2}\.csv$/),
        error_code: null,
      });
      expect(row.completed_at).toBeInstanceOf(Date);
      expect(row.expires_at.getTime() - (row.completed_at?.getTime() ?? 0)).toBe(
        CONTACT_EXPORT_KEEP_HOURS * HOUR_IN_MILLISECONDS,
      );
    });

    it("exports the named ids only, or the filter's matches (CE1)", async () => {
      const first = await contactNamed('first', { tags: ['vip'] });
      await contactNamed('second', { tags: ['vip'] });
      const third = await contactNamed('third');
      const named = await requestExport({
        input: { contactPublicIds: [third.public_id, first.public_id] },
      });
      await buildExport({ contactExportPublicId: named.contactExport.id });
      const filtered = await requestExport({ input: { filter: { tags: 'vip' } } });
      await buildExport({ contactExportPublicId: filtered.contactExport.id });

      expect(usernamesIn(storedCsv(0))).toEqual(['first', 'third']);
      expect(usernamesIn(storedCsv(1))).toEqual(['first', 'second']);
    });

    it('reads in pages and cuts the file past the cap, marking it truncated — never at exactly the cap (CE4)', async () => {
      for (const username of ['one', 'two', 'three', 'four', 'five']) await contactNamed(username);
      const cut = await requestExport();
      const cutOutcome = await buildExport({
        contactExportPublicId: cut.contactExport.id,
        limits: { maxRows: 3, pageSize: 2 },
      });
      const exact = await requestExport();
      const exactOutcome = await buildExport({
        contactExportPublicId: exact.contactExport.id,
        limits: { maxRows: 5, pageSize: 2 },
      });

      expect(cutOutcome).toMatchObject({ kind: 'completed', rowCount: 3, isTruncated: true });
      expect(usernamesIn(storedCsv(0))).toEqual(['one', 'two', 'three']);
      expect(await readExportRow(cut.contactExport.id)).toMatchObject({
        row_count: 3,
        is_truncated: true,
      });
      expect(exactOutcome).toMatchObject({ kind: 'completed', rowCount: 5, isTruncated: false });
      expect(usernamesIn(storedCsv(1))).toEqual(['one', 'two', 'three', 'four', 'five']);
    });

    it('ends failed selection_invalid, storing no file, when the stored filter no longer reads', async () => {
      await contactNamed('kept');
      const contactExportPublicId = await insertPendingExport({
        contactPublicIds: null,
        filter: { conditions: '{"op":' },
      });

      const outcome = await buildExport({ contactExportPublicId });

      expect(outcome).toEqual({ kind: 'failed', errorCode: 'selection_invalid' });
      expect(await readExportRow(contactExportPublicId)).toMatchObject({
        status: 'failed',
        error_code: 'selection_invalid',
        failed_at: expect.any(Date),
        completed_at: null,
      });
      expect(storage.putObject).not.toHaveBeenCalled();
    });

    it('ends failed storage_failed when the upload fails', async () => {
      storage.putObject.mockRejectedValueOnce(new Error('storage down'));
      const { contactExport } = await requestExport();

      const outcome = await buildExport({ contactExportPublicId: contactExport.id });

      expect(outcome).toEqual({ kind: 'failed', errorCode: 'storage_failed' });
      expect(await readExportRow(contactExport.id)).toMatchObject({
        status: 'failed',
        error_code: 'storage_failed',
      });
    });

    it('ends failed build_failed and rethrows on any other error', async () => {
      service = buildService({
        exportPageReader: {
          checkExportFilter: (input) => contactService.checkExportFilter(input),
          readExportPage: async () => {
            throw new Error('page read broke');
          },
        },
      });
      const { contactExport } = await requestExport();

      await expect(buildExport({ contactExportPublicId: contactExport.id })).rejects.toThrow(
        'page read broke',
      );
      expect(await readExportRow(contactExport.id)).toMatchObject({
        status: 'failed',
        error_code: 'build_failed',
      });
      expect(storage.putObject).not.toHaveBeenCalled();
    });

    it('skips an export that is not pending — a duplicate or late job builds nothing twice', async () => {
      const { contactExport } = await requestExport();

      await buildExport({ contactExportPublicId: contactExport.id });
      const again = await buildExport({ contactExportPublicId: contactExport.id });
      const unknown = await buildExport({
        contactExportPublicId: generatePublicId('contactExport'),
      });

      expect(again).toEqual({ kind: 'skipped' });
      expect(unknown).toEqual({ kind: 'skipped' });
      expect(storage.putObject).toHaveBeenCalledTimes(1);
    });

    it('writes nothing when the status read restarted the build meanwhile (superseded): the object stays for the restarted build', async () => {
      await contactNamed('only');
      const { contactExport } = await requestExport();
      let slotCount = 0;

      const outcome = await buildExport({
        contactExportPublicId: contactExport.id,
        // After the claim, before the first page: the status read restarts the build (attempt 2).
        runInDatabaseSlot: async (callback) => {
          slotCount += 1;
          if (slotCount === 2) {
            await updateExportRow({
              contactExportPublicId: contactExport.id,
              values: { status: 'pending', attempt_count: 2, processing_started_at: null },
            });
          }
          return callback();
        },
      });

      expect(outcome).toEqual({ kind: 'superseded' });
      expect(await readExportRow(contactExport.id)).toMatchObject({
        status: 'pending',
        attempt_count: 2,
        completed_at: null,
        row_count: null,
      });
      expect(storage.putObject).toHaveBeenCalledTimes(1);
      expect(storage.deleteObject).not.toHaveBeenCalled();
    });
  });
});

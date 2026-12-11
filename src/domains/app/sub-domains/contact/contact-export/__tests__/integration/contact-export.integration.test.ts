import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { eq, sql } from 'drizzle-orm';
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import {
  getBullMQConnectionOptions,
  getBullMQKeyPrefix,
} from '@/infrastructure/queue/connection.js';
import { getDefaultS3ObjectStorageAdapter } from '@/infrastructure/storage/s3-adapter.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { INSTAGRAM_DATABASE_TASKS_QUEUE_NAME } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-database-tasks.queue.js';
import type { InstagramSendTicketContext } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';
import { contact_exports } from '@/domains/app/sub-domains/contact/contact-export/contact-export.schema.js';
import {
  CONTACT_EXPORT_JOB_NAME,
  contactExportJobId,
} from '@/domains/app/sub-domains/contact/contact-export/queues/contact-export.job.schema.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  type InjectHttpResult,
  injectAuthenticated,
} from '@/tests/helpers/test-http-inject.helper.js';
import {
  createInstagramTeam,
  createPersonalOrganizationWithInstagramCodes,
  type InstagramTeamFixture,
  readStagedAuditRows,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';

/** `POST /app/contact-exports` (feat-audience RC-7). */
const CONTACT_EXPORTS_PATH = testApiPath('/app/contact-exports');

/** `GET /app/contact-exports/{contact_export_id}` (RC-8). */
function contactExportPath(contactExportPublicId: string): string {
  return `${CONTACT_EXPORTS_PATH}/${contactExportPublicId}`;
}

/** The Contact export object as both routes answer it (routes-final § 1.D.6). */
interface ContactExportAnswer {
  id: string;
  channel_account_id: string;
  status: string;
  row_count: number | null;
  is_truncated: boolean;
  file_name: string | null;
  byte_size: number | null;
  download_url: string | null;
  download_url_expires_at: string | null;
  expires_at: string;
  error_code: string | null;
  created_at: string;
  completed_at: string | null;
  failed_at: string | null;
}

/**
 * RC-7 and RC-8 of the contact CSV export (feat-audience routes-final § 1.D, ROUTE row R11) over
 * HTTP: the Owner and the Admin start one (one `contact-export` job on the shared
 * `instagram-database-tasks` queue, one audit entry), a repeat answers the running one, the body's
 * selection and its errors, `contact:export` (Editor and Viewer refused), idempotency, team-only and
 * another organization's account; the requester-only read, its stale re-queue (WC-6), and the whole
 * flow — the registered task builds the file, the read answers it completed with a fresh link and
 * audits each mint. The database, auth, permissions and the queue are real; storage is spied.
 */
describe('Contact export routes (start, read)', () => {
  let app: FastifyInstance;
  let tasks: Queue;
  let team: InstagramTeamFixture;
  let account: { id: number; public_id: string; channel_account_id: number };

  beforeAll(async () => {
    ({ app } = await createTestApp());
    tasks = new Queue(INSTAGRAM_DATABASE_TASKS_QUEUE_NAME, {
      connection: getBullMQConnectionOptions(),
      prefix: getBullMQKeyPrefix(),
    });
  });

  afterAll(async () => {
    await tasks.obliterate({ force: true });
    await tasks.close();
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await tasks.obliterate({ force: true });
    await seedAllPermissions();
    team = await createInstagramTeam();
    account = await insertInstagramAccount({ organizationId: team.organization.id });
    const storage = getDefaultS3ObjectStorageAdapter();
    vi.spyOn(storage, 'putObject').mockResolvedValue(undefined);
    vi.spyOn(storage, 'createPresignedDownloadUrl').mockResolvedValue(
      'https://presigned.example/download',
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function dataOf(response: InjectHttpResult): ContactExportAnswer {
    return (response.json() as { data: ContactExportAnswer }).data;
  }

  function reasonOf(response: InjectHttpResult): string | undefined {
    return (response.json() as { error?: { reason?: string } }).error?.reason;
  }

  function fieldsOf(response: InjectHttpResult): string[] {
    return (
      (response.json() as { error?: { errors?: { field: string }[] } }).error?.errors ?? []
    ).map((item) => item.field);
  }

  /** RC-7 for the team's account (the Owner unless named), with an idempotency key unless `null`. */
  function start({
    payload = {},
    token = team.ownerToken,
    idempotencyKey = randomUUID(),
  }: {
    payload?: Record<string, unknown>;
    token?: string;
    idempotencyKey?: string | null;
  } = {}): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'POST',
      url: CONTACT_EXPORTS_PATH,
      token,
      payload: { channel_account_id: account.public_id, ...payload },
      headers: idempotencyKey === null ? {} : { 'x-idempotency-key': idempotencyKey },
    });
  }

  /** RC-8 (the Owner unless named). */
  function read({
    contactExportPublicId,
    token = team.ownerToken,
  }: {
    contactExportPublicId: string;
    token?: string;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'GET',
      url: contactExportPath(contactExportPublicId),
      token,
    });
  }

  /** The `contact-export` jobs waiting on the shared task queue. */
  async function waitingExportJobs() {
    const jobs = await tasks.getJobs(['waiting', 'prioritized']);
    return jobs.filter((job) => job.name === CONTACT_EXPORT_JOB_NAME);
  }

  /** Moves an export's row as the operator (the stale and expired cases). */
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

  async function readExportRow(contactExportPublicId: string) {
    const [row] = await getOperatorDatabase()
      .select()
      .from(contact_exports)
      .where(eq(contact_exports.public_id, contactExportPublicId));
    return row;
  }

  /** How many export rows the team's organization holds. */
  async function countExportRows(): Promise<number> {
    const rows = await getOperatorDatabase()
      .select({ id: contact_exports.id })
      .from(contact_exports)
      .where(eq(contact_exports.organization_id, team.organization.id));
    return rows.length;
  }

  describe('POST /app/contact-exports (RC-7)', () => {
    it('starts an export for the Owner: 200 pending, one contact-export job, one audit entry; a repeat answers the running one', async () => {
      const started = await start();

      expect(started.statusCode, started.body).toBe(200);
      const contactExport = dataOf(started);
      expect(contactExport).toMatchObject({
        id: expect.stringMatching(/^cexp_[a-z0-9]{21}$/),
        channel_account_id: account.public_id,
        status: 'pending',
        row_count: null,
        is_truncated: false,
        file_name: null,
        download_url: null,
        error_code: null,
      });
      const job = await tasks.getJob(
        contactExportJobId({ contactExportPublicId: contactExport.id, attemptNumber: 1 }),
      );
      expect(job?.name).toBe(CONTACT_EXPORT_JOB_NAME);
      expect(job?.data).toMatchObject({
        organizationPublicId: team.organization.public_id,
        taskInput: {
          contactExportPublicId: contactExport.id,
          requesterUserPublicId: team.owner.public_id,
        },
      });
      const audit = () =>
        readStagedAuditRows({
          organizationPublicId: team.organization.public_id,
          action: 'app.contact_export.create',
        });
      expect(await audit()).toEqual([
        {
          severity: 'INFO',
          resource_type: 'contact_export',
          metadata: {
            contact_export_public_id: contactExport.id,
            channel_account_public_id: account.public_id,
            selection: 'account',
          },
        },
      ]);

      const repeat = await start({ payload: { filter: { tags: 'vip' } } });

      expect(repeat.statusCode, repeat.body).toBe(200);
      expect(dataOf(repeat)).toMatchObject({ id: contactExport.id, status: 'pending' });
      expect(await waitingExportJobs()).toHaveLength(1);
      expect(await audit()).toHaveLength(1);
    });

    it('starts the Admin her own export, storing the named ids or the filter as sent', async () => {
      const contact = await insertContact({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
      });

      const named = await start({ payload: { contact_ids: [contact.public_id] } });
      const filtered = await start({
        payload: { filter: { tags: 'vip' } },
        token: team.adminToken,
      });

      expect([named.statusCode, filtered.statusCode]).toEqual([200, 200]);
      expect(dataOf(named).id).not.toBe(dataOf(filtered).id);
      expect((await readExportRow(dataOf(named).id))?.selection).toEqual({
        contactPublicIds: [contact.public_id],
        filter: null,
      });
      expect((await readExportRow(dataOf(filtered).id))?.selection).toEqual({
        contactPublicIds: null,
        filter: { tags: 'vip' },
      });
      const audit = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.contact_export.create',
      });
      expect(audit.map((row) => row.metadata.selection).sort()).toEqual(['filter', 'ids']);
      expect(await waitingExportJobs()).toHaveLength(2);
    });

    it.each([
      ['an Editor', () => team.editorToken],
      ['a Viewer', () => team.viewerToken],
    ])('refuses %s with 403 missing_permission (contact:export)', async (_label, tokenOf) => {
      const response = await start({ token: tokenOf() });

      expect(response.statusCode).toBe(403);
      expect(reasonOf(response)).toBe('missing_permission');
      expect(await waitingExportJobs()).toEqual([]);
    });

    it('refuses a bad body with 400: both selections, an unknown field, repeated ids, a filter that does not read', async () => {
      const contactPublicId = generatePublicId('contact');

      const both = await start({
        payload: { contact_ids: [contactPublicId], filter: { tags: 'vip' } },
      });
      const unknownField = await start({ payload: { sort: 'username' } });
      const repeated = await start({
        payload: { contact_ids: [contactPublicId, contactPublicId] },
      });
      const badFilter = await start({ payload: { filter: { conditions: '{"op":' } } });

      expect(
        [both, unknownField, repeated, badFilter].map((response) => response.statusCode),
      ).toEqual([400, 400, 400, 400]);
      expect(fieldsOf(both).join(' ')).toContain('contact_ids');
      expect(fieldsOf(badFilter)).toEqual(['body.filter.conditions']);
      expect(await waitingExportJobs()).toEqual([]);
    });

    it('refuses a start without X-Idempotency-Key with 422', async () => {
      const response = await start({ idempotencyKey: null });

      expect(response.statusCode).toBe(422);
      expect(await waitingExportJobs()).toEqual([]);
    });

    it('replays a repeated start under its X-Idempotency-Key: one export, one job, the same answer marked x-idempotency-replay (AU-D35)', async () => {
      const idempotencyKey = randomUUID();
      const payload = { filter: { tags: 'vip' } };

      const first = await start({ payload, idempotencyKey });
      const replay = await start({ payload, idempotencyKey });

      expect(first.statusCode, first.body).toBe(200);
      expect(first.headers['x-idempotency-replay']).toBeUndefined();
      // The answer's `download_url` is a secret-named field, `null` until completed: it must not
      // keep the answer out of the replay cache.
      expect(dataOf(first).download_url).toBeNull();
      expect(replay.statusCode, replay.body).toBe(200);
      expect(replay.headers['x-idempotency-replay']).toBe('true');
      expect(replay.json()).toEqual(first.json());
      expect(await countExportRows()).toBe(1);
      expect(await waitingExportJobs()).toHaveLength(1);
    });

    it('refuses the same X-Idempotency-Key with another filter: 422 idempotency_key_reuse, no second export', async () => {
      const idempotencyKey = randomUUID();

      const first = await start({ payload: { filter: { tags: 'vip' } }, idempotencyKey });
      const reused = await start({ payload: { filter: { tags: 'lead' } }, idempotencyKey });

      expect(first.statusCode, first.body).toBe(200);
      expect(reused.statusCode, reused.body).toBe(422);
      expect((reused.json() as { error?: { code?: string } }).error?.code).toBe(
        'idempotency_key_reuse',
      );
      expect(await countExportRows()).toBe(1);
      expect(await waitingExportJobs()).toHaveLength(1);
    });

    it("answers 404 channel_account_not_found for another organization's account", async () => {
      const otherTeam = await createInstagramTeam();
      const otherAccount = await insertInstagramAccount({
        organizationId: otherTeam.organization.id,
      });

      const response = await start({ payload: { channel_account_id: otherAccount.public_id } });

      expect(response.statusCode, response.body).toBe(404);
      expect(reasonOf(response)).toBe('channel_account_not_found');
    });

    it('answers 422 on a start and 404 team_organization_required on a read for a personal organization', async () => {
      const personal = await createPersonalOrganizationWithInstagramCodes({
        permissionCodes: [APP_PERMISSIONS.CONTACT_EXPORT],
      });

      const write = await start({ token: personal.token });
      const answer = await read({
        contactExportPublicId: generatePublicId('contactExport'),
        token: personal.token,
      });

      expect(write.statusCode).toBe(422);
      expect(answer.statusCode).toBe(404);
      expect(reasonOf(answer)).toBe('team_organization_required');
    });
  });

  describe('GET /app/contact-exports/{contact_export_id} (RC-8)', () => {
    it("reads your own export; another member's read and another organization's answer 404 contact_export_not_found; a malformed id is a 400", async () => {
      const contactExport = dataOf(await start({ token: team.adminToken }));
      const otherTeam = await createInstagramTeam();

      const own = await read({ contactExportPublicId: contactExport.id, token: team.adminToken });
      const ofAnotherMember = await read({ contactExportPublicId: contactExport.id });
      const ofAnotherOrganization = await read({
        contactExportPublicId: contactExport.id,
        token: otherTeam.ownerToken,
      });
      const malformed = await read({ contactExportPublicId: 'not-an-id' });

      expect(own.statusCode, own.body).toBe(200);
      expect(dataOf(own)).toMatchObject({
        id: contactExport.id,
        status: 'pending',
        download_url: null,
      });
      for (const response of [ofAnotherMember, ofAnotherOrganization]) {
        expect(response.statusCode).toBe(404);
        expect(reasonOf(response)).toBe('contact_export_not_found');
      }
      expect(malformed.statusCode).toBe(400);
      expect(fieldsOf(malformed)).toEqual(['contact_export_id']);
    });

    it('refuses an Editor with 403 missing_permission', async () => {
      const contactExport = dataOf(await start());

      const response = await read({
        contactExportPublicId: contactExport.id,
        token: team.editorToken,
      });

      expect(response.statusCode).toBe(403);
      expect(reasonOf(response)).toBe('missing_permission');
    });

    it('restarts a pending export no build picked up for over 2 minutes: attempt 2, a new job naming the requester (WC-6)', async () => {
      const contactExport = dataOf(await start());
      await updateExportRow({
        contactExportPublicId: contactExport.id,
        values: { updated_at: sql`now() - make_interval(mins => 3)` },
      });

      const response = await read({ contactExportPublicId: contactExport.id });

      expect(response.statusCode, response.body).toBe(200);
      expect(dataOf(response).status).toBe('pending');
      expect((await readExportRow(contactExport.id))?.attempt_count).toBe(2);
      const requeued = await tasks.getJob(
        contactExportJobId({ contactExportPublicId: contactExport.id, attemptNumber: 2 }),
      );
      expect(requeued?.data.taskInput).toEqual({
        contactExportPublicId: contactExport.id,
        requesterUserPublicId: team.owner.public_id,
      });
      expect(await waitingExportJobs()).toHaveLength(2);
    });

    it('builds through the registered task, then answers it completed with a fresh link and audits each mint; an expired export has no link', async () => {
      await insertContact({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
        username: 'jordan.lee',
      });
      const contactExport = dataOf(await start());
      const [job] = await waitingExportJobs();
      const handler = app.appDomain.instagramSendWork.taskHandlers[CONTACT_EXPORT_JOB_NAME];
      const context: InstagramSendTicketContext = {
        jobId: String(job?.id),
        runInDatabaseSlot: (callback) => callback(),
        returnTicket: async () => {
          throw new Error('not returned');
        },
      };

      await handler?.run({
        organizationPublicId: String(job?.data.organizationPublicId),
        taskInput: handler.inputSchema.parse(job?.data.taskInput),
        context,
      });
      const completed = await read({ contactExportPublicId: contactExport.id });

      expect(completed.statusCode, completed.body).toBe(200);
      expect(dataOf(completed)).toMatchObject({
        id: contactExport.id,
        status: 'completed',
        row_count: 1,
        is_truncated: false,
        file_name: expect.stringMatching(/^contacts-account_\d{6}-\d{4}-\d{2}-\d{2}\.csv$/),
        byte_size: expect.any(Number),
        download_url: 'https://presigned.example/download',
        download_url_expires_at: expect.any(String),
        completed_at: expect.any(String),
      });
      const stored = vi.mocked(getDefaultS3ObjectStorageAdapter().putObject).mock.calls[0]?.[0];
      expect(stored?.key).toBe(
        `contact-export/${team.organization.public_id}/${contactExport.id}.csv`,
      );
      expect(stored?.body.toString('utf8')).toContain('\r\njordan.lee,');
      await read({ contactExportPublicId: contactExport.id });
      expect(
        await readStagedAuditRows({
          organizationPublicId: team.organization.public_id,
          action: 'app.contact_export.url_minted',
        }),
      ).toEqual([
        {
          severity: 'INFO',
          resource_type: 'contact_export',
          metadata: { contact_export_public_id: contactExport.id },
        },
        {
          severity: 'INFO',
          resource_type: 'contact_export',
          metadata: { contact_export_public_id: contactExport.id },
        },
      ]);

      await updateExportRow({
        contactExportPublicId: contactExport.id,
        values: { expires_at: new Date(Date.now() - 1000) },
      });
      const expired = await read({ contactExportPublicId: contactExport.id });

      expect(dataOf(expired)).toMatchObject({
        status: 'completed',
        download_url: null,
        download_url_expires_at: null,
      });
    });
  });
});

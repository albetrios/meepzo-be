import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import {
  getBullMQConnectionOptions,
  getBullMQKeyPrefix,
} from '@/infrastructure/queue/connection.js';
import { INSTAGRAM_DATABASE_TASKS_QUEUE_NAME } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-database-tasks.queue.js';
import { CONTACT_BULK_ACTION_JOB_NAME } from '@/domains/app/sub-domains/contact/queues/contact-bulk-action.job.schema.js';
import type { InstagramSendTicketContext } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';
import { contact_tag_events } from '@/domains/app/sub-domains/contact/contact-tag-event/contact-tag-event.schema.js';
import { contact_tag_count_deltas } from '@/domains/app/sub-domains/contact/contact-tag-count-delta.schema.js';
import { contact_tags } from '@/domains/app/sub-domains/contact/contact-tag/contact-tag.schema.js';
import { contact_bulk_actions } from '@/domains/app/sub-domains/contact/contact-bulk-action/contact-bulk-action.schema.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import {
  injectAuthenticated,
  type InjectHttpResult,
} from '@/tests/helpers/test-http-inject.helper.js';
import {
  createInstagramTeam,
  readStagedAuditRows,
  type InstagramTeamFixture,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import {
  CONTACT_TAGS_PATH,
  foldPendingTagCountDeltas,
  insertContact,
  insertInstagramAccount,
  readContactRow,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';

/** The routes as registered (route coverage reads these literals). */
const CONTACT_TAG_ROUTE = '/contact-tags/:contact_tag_id';
const CONTACT_TAG_MERGE_ROUTE = '/contact-tags/merge';

/** `PATCH`, `DELETE /app/contact-tags/{contact_tag_id}` (routes 3, 5). */
function contactTagPath(contactTagPublicId: string): string {
  return testApiPath(`/app${CONTACT_TAG_ROUTE.replace(':contact_tag_id', contactTagPublicId)}`);
}

/** `POST /app/contact-tags/merge` (route 4). */
const CONTACT_TAG_MERGE_PATH = testApiPath(`/app${CONTACT_TAG_MERGE_ROUTE}`);

type TagEntry = {
  id: string;
  name: string;
  tag: string;
  color: string;
  contact_count: number;
  updated_at: string;
  used_by: { automation_count: number; segment_count: number };
};

/**
 * The tag screen (feat-notifications-links-tags-and-inbox routes-final § 2 — routes 2–5, ROUTE row
 * R5) over HTTP: the list's new fields and on-demand rows, rename / recolour, merge and delete with
 * their background jobs run as the worker runs them, the running-job 409, the stale 409, the
 * account mismatch 422, case kept (L-D42), the gates and another organization's tags. The database,
 * auth, permissions, queue and audit are real.
 */
describe('Contact tag routes (list rows, rename, merge, delete)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let account: { id: number; public_id: string; channel_account_id: number };
  let tasks: Queue;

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
    await seedAllPermissions();
    await tasks.obliterate({ force: true });
    team = await createInstagramTeam();
    account = await insertInstagramAccount({ organizationId: team.organization.id });
  });

  afterEach(async () => {
    await tasks.obliterate({ force: true });
  });

  /** A contact holding `tags` (on the team's account unless `onAccount` is given), with its tag counts recorded the way the contact routes record them. */
  async function contactOfTeam(tags: string[], onAccount: typeof account = account) {
    const contact = await insertContact({
      organizationId: team.organization.id,
      instagramAccountId: onAccount.id,
      tags,
    });
    if (tags.length > 0) {
      await getOperatorDatabase()
        .insert(contact_tag_count_deltas)
        .values(
          tags.map((tag) => ({
            organization_id: team.organization.id,
            channel_account_id: onAccount.channel_account_id,
            tag,
            change: 1,
          })),
        );
      await foldPendingTagCountDeltas(team.organization.id);
    }
    return contact;
  }

  async function tagList(token = team.ownerToken): Promise<TagEntry[]> {
    const response = await injectAuthenticated(app, {
      method: 'GET',
      url: `${CONTACT_TAGS_PATH}?channel_account_id=${account.public_id}`,
      token,
    });
    expect(response.statusCode, response.body).toBe(200);
    return (response.json() as { data: TagEntry[] }).data;
  }

  async function tagNamed(name: string): Promise<TagEntry> {
    const entry = (await tagList()).find((each) => each.name === name);
    if (entry === undefined) throw new Error(`no tag ${name}`);
    return entry;
  }

  function patchTag({
    contactTagPublicId,
    payload,
    token = team.ownerToken,
  }: {
    contactTagPublicId: string;
    payload: Record<string, unknown>;
    token?: string;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'PATCH',
      url: contactTagPath(contactTagPublicId),
      token,
      payload,
    });
  }

  function mergeTags({
    payload,
    token = team.ownerToken,
    idempotencyKey = randomUUID(),
  }: {
    payload: Record<string, unknown>;
    token?: string;
    idempotencyKey?: string | null;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'POST',
      url: CONTACT_TAG_MERGE_PATH,
      token,
      payload,
      headers: idempotencyKey === null ? {} : { 'x-idempotency-key': idempotencyKey },
    });
  }

  function deleteTag(contactTagPublicId: string, token = team.ownerToken) {
    return injectAuthenticated(app, {
      method: 'DELETE',
      url: contactTagPath(contactTagPublicId),
      token,
    });
  }

  /** Runs every queued bulk piece as the database-heavy task worker runs it, until none is left. */
  async function runQueuedPieces(): Promise<number> {
    const handler = app.appDomain.instagramSendWork.taskHandlers[CONTACT_BULK_ACTION_JOB_NAME];
    let ran = 0;
    for (let round = 0; round < 20; round += 1) {
      const jobs = await tasks.getJobs(['waiting', 'prioritized', 'delayed']);
      if (jobs.length === 0) return ran;
      for (const job of jobs) {
        const context: InstagramSendTicketContext = {
          jobId: String(job.id),
          runInDatabaseSlot: (callback) => callback(),
          returnTicket: async () => {
            throw new Error('not returned');
          },
        };
        await job.remove();
        await handler?.run({
          organizationPublicId: job.data.organizationPublicId,
          taskInput: handler.inputSchema.parse(job.data.taskInput),
          context,
        });
        ran += 1;
      }
    }
    throw new Error('pieces did not end');
  }

  function errorOf(response: InjectHttpResult): {
    reason?: string;
    errors?: Array<{ field: string }>;
  } {
    return (response.json() as { error: Record<string, never> }).error;
  }

  async function tagEventsOf(contactId: number) {
    return getOperatorDatabase()
      .select({ tag: contact_tag_events.tag, kind: contact_tag_events.kind })
      .from(contact_tag_events)
      .where(eq(contact_tag_events.contact_id, contactId));
  }

  async function tagRowNames(): Promise<string[]> {
    const rows = await getOperatorDatabase()
      .select({ name: contact_tags.name })
      .from(contact_tags)
      .where(eq(contact_tags.organization_id, team.organization.id));
    return rows.map((row) => row.name).sort();
  }

  describe('GET /app/contact-tags (route 2, changed)', () => {
    it('makes a gray row on demand and answers id, name, color, updated_at and used_by — tag kept as an alias', async () => {
      await contactOfTeam(['vip']);
      await contactOfTeam(['vip', 'lead']);

      const tags = await tagList(team.viewerToken);

      expect(tags).toHaveLength(2);
      expect(tags[0]).toMatchObject({
        name: 'vip',
        tag: 'vip',
        color: 'gray',
        contact_count: 2,
        used_by: { automation_count: 0, segment_count: 0 },
      });
      expect(tags[0]?.id).toMatch(/^ctag_[a-z0-9]{21}$/);
      expect(Number.isNaN(Date.parse(tags[0]?.updated_at ?? ''))).toBe(false);
      // A second read keeps the same rows.
      expect((await tagList()).map((each) => each.id)).toEqual(tags.map((each) => each.id));
    });

    it('keeps case: "VIP" and "vip" are two tags (L-D42)', async () => {
      await contactOfTeam(['VIP']);
      await contactOfTeam(['vip']);

      expect((await tagList()).map((each) => each.name).sort()).toEqual(['VIP', 'vip']);
    });
  });

  describe('PATCH /app/contact-tags/{contact_tag_id} (route 3)', () => {
    it('recolours without a job', async () => {
      await contactOfTeam(['vip']);
      const vip = await tagNamed('vip');

      const response = await patchTag({ contactTagPublicId: vip.id, payload: { color: 'teal' } });

      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({
        data: { id: vip.id, name: 'vip', color: 'teal', contact_count: 1, job: null },
        meta: { warnings: [] },
      });
      expect(await tasks.getJobs(['waiting', 'prioritized'])).toHaveLength(0);
    });

    it('renames now and swaps the name on its contacts through the job — counts moved, no tag events (CG1, CG3)', async () => {
      const jordan = await contactOfTeam(['vip', 'lead']);
      const avery = await contactOfTeam(['vip']);
      const vip = await tagNamed('vip');

      const response = await patchTag({
        contactTagPublicId: vip.id,
        payload: { name: '  Gold, members ' },
        token: team.editorToken,
      });

      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({
        data: { id: vip.id, name: 'Gold  members', job: { is_queued: true, matched_count: 2 } },
      });
      expect(await runQueuedPieces()).toBe(1);
      expect((await readContactRow(jordan.id))?.tags).toEqual(['Gold  members', 'lead']);
      expect((await readContactRow(avery.id))?.tags).toEqual(['Gold  members']);
      expect(await tagEventsOf(jordan.id)).toEqual([]);
      expect(await tagNamed('Gold  members')).toMatchObject({ id: vip.id, contact_count: 2 });
      expect((await tagList()).some((each) => each.name === 'vip')).toBe(false);
      const audit = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.contact_tag.update',
      });
      expect(audit).toHaveLength(1);
      expect(JSON.stringify(audit)).not.toContain('Gold');
    });

    it('a name another tag holds merges into it: held once, the source row goes at the last piece (CG3, L-D32)', async () => {
      const both = await contactOfTeam(['vip', 'gold']);
      const vipOnly = await contactOfTeam(['vip']);
      const vip = await tagNamed('vip');
      const gold = await tagNamed('gold');
      await patchTag({ contactTagPublicId: gold.id, payload: { color: 'yellow' } });

      const response = await patchTag({ contactTagPublicId: vip.id, payload: { name: 'gold' } });

      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({
        data: { id: gold.id, color: 'yellow', job: { matched_count: 2 } },
      });
      await runQueuedPieces();
      expect((await readContactRow(both.id))?.tags).toEqual(['gold']);
      expect((await readContactRow(vipOnly.id))?.tags).toEqual(['gold']);
      expect(await tagRowNames()).toEqual(['gold']);
      expect(await tagNamed('gold')).toMatchObject({ id: gold.id, contact_count: 2 });
    });

    it('answers 409 contact_tag_change_running while its job runs, and 409 contact_tag_changed on a stale expected_updated_at (CG7)', async () => {
      await contactOfTeam(['vip']);
      const vip = await tagNamed('vip');

      const stale = await patchTag({
        contactTagPublicId: vip.id,
        payload: { color: 'red', expected_updated_at: '2020-01-01T00:00:00.000Z' },
      });
      expect(stale.statusCode).toBe(409);
      expect(errorOf(stale).reason).toBe('contact_tag_changed');

      const started = await patchTag({ contactTagPublicId: vip.id, payload: { name: 'gold' } });
      expect(started.statusCode).toBe(200);
      const again = await patchTag({ contactTagPublicId: vip.id, payload: { name: 'silver' } });
      expect(again.statusCode).toBe(409);
      expect(errorOf(again).reason).toBe('contact_tag_change_running');

      await runQueuedPieces();
      const rows = await getOperatorDatabase()
        .select({
          status: contact_bulk_actions.status,
          target_tag: contact_bulk_actions.target_tag,
        })
        .from(contact_bulk_actions)
        .where(eq(contact_bulk_actions.organization_id, team.organization.id));
      expect(rows).toEqual([{ status: 'done', target_tag: 'gold' }]);
      const after = await patchTag({ contactTagPublicId: vip.id, payload: { name: 'silver' } });
      expect(after.statusCode, after.body).toBe(200);
    });

    it('refuses a blank name, an unknown colour, an empty body and an unknown field with 400', async () => {
      await contactOfTeam(['vip']);
      const vip = await tagNamed('vip');
      for (const payload of [{ name: ' , ' }, { color: '#ff0000' }, {}, { name: 'a', extra: 1 }]) {
        const response = await patchTag({ contactTagPublicId: vip.id, payload });
        expect(response.statusCode, JSON.stringify(payload)).toBe(400);
      }
    });

    it("refuses a Viewer with 403, and answers 404 for another organization's tag or a malformed id with 400", async () => {
      await contactOfTeam(['vip']);
      const vip = await tagNamed('vip');
      const viewer = await patchTag({
        contactTagPublicId: vip.id,
        payload: { color: 'red' },
        token: team.viewerToken,
      });
      expect(viewer.statusCode).toBe(403);

      const otherTeam = await createInstagramTeam();
      const foreign = await patchTag({
        contactTagPublicId: vip.id,
        payload: { color: 'red' },
        token: otherTeam.ownerToken,
      });
      expect(foreign.statusCode).toBe(404);
      expect(errorOf(foreign).reason).toBe('contact_tag_not_found');
      const foreignDelete = await deleteTag(vip.id, otherTeam.ownerToken);
      expect(foreignDelete.statusCode).toBe(404);
      expect(errorOf(foreignDelete).reason).toBe('contact_tag_not_found');
      expect(await tagNamed('vip')).toMatchObject({ id: vip.id, color: 'gray' });

      const malformed = await patchTag({ contactTagPublicId: 'nope', payload: { color: 'red' } });
      expect(malformed.statusCode).toBe(400);
    });
  });

  describe('POST /app/contact-tags/merge (route 4)', () => {
    it('merges sources into the target, which keeps its id; sources go when their jobs end (CG4)', async () => {
      const one = await contactOfTeam(['a', 'b']);
      const two = await contactOfTeam(['b', 'target']);
      const [a, b, target] = await Promise.all([tagNamed('a'), tagNamed('b'), tagNamed('target')]);

      const response = await mergeTags({
        payload: { source_tag_ids: [a.id, b.id], target_tag_id: target.id },
      });

      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({
        data: { id: target.id, name: 'target', job: { is_queued: true, matched_count: 3 } },
      });
      await runQueuedPieces();
      expect((await readContactRow(one.id))?.tags).toEqual(['target']);
      expect((await readContactRow(two.id))?.tags).toEqual(['target']);
      expect(await tagRowNames()).toEqual(['target']);
      expect(await tagNamed('target')).toMatchObject({ id: target.id, contact_count: 2 });
      // A merge records no tag events, so no `tag_added` automation starts (CG1, L-D34).
      expect(await tagEventsOf(one.id)).toEqual([]);
      expect(await tagEventsOf(two.id)).toEqual([]);
    });

    it('needs X-Idempotency-Key (422 idempotency_key_required), refuses the target among the sources with 400, and tags of two accounts with 422', async () => {
      await contactOfTeam(['a', 'target']);
      const [a, target] = await Promise.all([tagNamed('a'), tagNamed('target')]);

      const withoutKey = await mergeTags({
        payload: { source_tag_ids: [a.id], target_tag_id: target.id },
        idempotencyKey: null,
      });
      expect(withoutKey.statusCode).toBe(422);
      const selfMerge = await mergeTags({
        payload: { source_tag_ids: [target.id], target_tag_id: target.id },
      });
      expect(selfMerge.statusCode).toBe(400);

      const otherAccount = await insertInstagramAccount({ organizationId: team.organization.id });
      await contactOfTeam(['elsewhere'], otherAccount);
      const listed = await injectAuthenticated(app, {
        method: 'GET',
        url: `${CONTACT_TAGS_PATH}?channel_account_id=${otherAccount.public_id}`,
        token: team.ownerToken,
      });
      const elsewhere = (listed.json() as { data: TagEntry[] }).data[0];
      const mismatch = await mergeTags({
        payload: { source_tag_ids: [elsewhere?.id], target_tag_id: target.id },
      });
      expect(mismatch.statusCode).toBe(422);
      expect(errorOf(mismatch).reason).toBe('contact_tag_account_mismatch');
    });
  });

  describe('DELETE /app/contact-tags/{contact_tag_id} (route 5)', () => {
    it('deletes the row now, removes the tag from its contacts with removed events, and a repeat answers 404 (CG5)', async () => {
      const contact = await contactOfTeam(['vip', 'lead']);
      const vip = await tagNamed('vip');

      const response = await deleteTag(vip.id, team.editorToken);

      expect(response.statusCode).toBe(204);
      expect(await tagRowNames()).toEqual(['lead']);
      await runQueuedPieces();
      expect((await readContactRow(contact.id))?.tags).toEqual(['lead']);
      expect(await tagEventsOf(contact.id)).toEqual([{ tag: 'vip', kind: 'removed' }]);
      expect((await tagList()).map((each) => each.name)).toEqual(['lead']);
      expect((await deleteTag(vip.id)).statusCode).toBe(404);
    });

    it('refuses a Viewer with 403 and keeps the row', async () => {
      await contactOfTeam(['vip']);
      const vip = await tagNamed('vip');

      expect((await deleteTag(vip.id, team.viewerToken)).statusCode).toBe(403);
      expect(await tagRowNames()).toEqual(['vip']);
    });
  });
});

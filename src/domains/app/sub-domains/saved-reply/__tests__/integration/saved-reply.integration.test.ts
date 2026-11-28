import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { SAVED_REPLIES_MAX_PER_ORGANIZATION } from '@/domains/app/sub-domains/saved-reply/saved-reply.constants.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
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
  insertSavedReply,
  readSavedReplyRow,
} from '@/domains/app/sub-domains/saved-reply/__tests__/factories/saved-reply.factory.js';

const SAVED_REPLIES_PATH = testApiPath('/app/saved-replies');

/** The path of one saved reply. */
function savedReplyPath(savedReplyPublicId: string): string {
  return `${SAVED_REPLIES_PATH}/${savedReplyPublicId}`;
}

/** The Saved reply object as the routes answer it (3.6). */
interface SavedReplyAnswer {
  id: string;
  title: string;
  text: string;
  use_count: number;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Routes 170–174 of the saved replies (feat-instagram-inbox routes-final § 3, ROUTE row R10) over
 * HTTP: add, list (title or most used, search), open, change, delete; a title taken in any case
 * (SR3), the per-organization cap, a stale `expected_updated_at`, the Viewer's reads and refused
 * writes, the audit entries (never the text), idempotency, team-only, and another organization's
 * saved reply (404, unchanged).
 */
describe('Saved reply routes (list, add, open, change, delete)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    team = await createInstagramTeam();
  });

  function dataOf<T>(response: InjectHttpResult): T {
    return (response.json() as { data: T }).data;
  }

  function reasonOf(response: InjectHttpResult): string | undefined {
    return (response.json() as { error?: { reason?: string } }).error?.reason;
  }

  /** Route 171 with an idempotency key (or none, with `null`). */
  function create({
    payload,
    token = team.editorToken,
    idempotencyKey = randomUUID(),
  }: {
    payload: unknown;
    token?: string;
    idempotencyKey?: string | null;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'POST',
      url: SAVED_REPLIES_PATH,
      token,
      payload,
      headers: idempotencyKey === null ? {} : { 'x-idempotency-key': idempotencyKey },
    });
  }

  it('adds a reply, opens it and lists it — Viewers read (171, 172, 170)', async () => {
    const added = await create({ payload: { title: 'Shipping', text: 'Hi {first_name}!' } });
    expect(added.statusCode).toBe(200);
    const reply = dataOf<SavedReplyAnswer>(added);
    expect(reply).toMatchObject({ title: 'Shipping', use_count: 0, last_used_at: null });
    expect(reply.id).toMatch(/^svr_[a-z0-9]{21}$/);
    const opened = await injectAuthenticated(app, {
      method: 'GET',
      url: savedReplyPath(reply.id),
      token: team.viewerToken,
    });
    expect(opened.statusCode).toBe(200);
    expect(dataOf<SavedReplyAnswer>(opened).text).toBe('Hi {first_name}!');
    const listed = await injectAuthenticated(app, {
      method: 'GET',
      url: SAVED_REPLIES_PATH,
      token: team.viewerToken,
    });
    expect(listed.statusCode).toBe(200);
    expect(dataOf<SavedReplyAnswer[]>(listed).map((row) => row.id)).toEqual([reply.id]);
    const audit = await readStagedAuditRows({
      organizationPublicId: team.organization.public_id,
      action: 'app.saved_reply.create',
    });
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0]?.metadata)).not.toContain('first_name');
  });

  it('sorts by title A to Z by default and by most used, and searches the title (170)', async () => {
    await insertSavedReply({
      organizationId: team.organization.id,
      title: 'Returns',
      use_count: 1,
    });
    await insertSavedReply({
      organizationId: team.organization.id,
      title: 'Delivery',
      use_count: 9,
    });
    await insertSavedReply({ organizationId: team.organization.id, title: 'Prices', use_count: 4 });
    const byTitle = await injectAuthenticated(app, {
      method: 'GET',
      url: SAVED_REPLIES_PATH,
      token: team.viewerToken,
    });
    expect(dataOf<SavedReplyAnswer[]>(byTitle).map((row) => row.title)).toEqual([
      'Delivery',
      'Prices',
      'Returns',
    ]);
    const byUse = await injectAuthenticated(app, {
      method: 'GET',
      url: `${SAVED_REPLIES_PATH}?sort=use_count`,
      token: team.viewerToken,
    });
    expect(dataOf<SavedReplyAnswer[]>(byUse).map((row) => row.title)).toEqual([
      'Delivery',
      'Prices',
      'Returns',
    ]);
    const searched = await injectAuthenticated(app, {
      method: 'GET',
      url: `${SAVED_REPLIES_PATH}?q=pri`,
      token: team.viewerToken,
    });
    expect(dataOf<SavedReplyAnswer[]>(searched).map((row) => row.title)).toEqual(['Prices']);
  });

  it('refuses a title another reply has in any case with 409 saved_reply_title_taken (171, 173)', async () => {
    const existing = await insertSavedReply({
      organizationId: team.organization.id,
      title: 'Shipping',
    });
    const other = await insertSavedReply({ organizationId: team.organization.id, title: 'Prices' });
    const added = await create({ payload: { title: 'SHIPPING', text: 'Hi' } });
    expect(added.statusCode).toBe(409);
    expect(reasonOf(added)).toBe('saved_reply_title_taken');
    const renamed = await injectAuthenticated(app, {
      method: 'PATCH',
      url: savedReplyPath(other.public_id),
      token: team.editorToken,
      payload: { title: 'shipping' },
    });
    expect(renamed.statusCode).toBe(409);
    expect(reasonOf(renamed)).toBe('saved_reply_title_taken');
    // Its own title in another case is not taken.
    const recased = await injectAuthenticated(app, {
      method: 'PATCH',
      url: savedReplyPath(existing.public_id),
      token: team.editorToken,
      payload: { title: 'SHIPPING' },
    });
    expect(recased.statusCode).toBe(200);
  });

  it('refuses an add past the cap with 409 resource_limit_reached', async () => {
    await operatorQuery`
      INSERT INTO app.saved_replies (public_id, organization_id, title, text)
      SELECT 'svr_' || lpad(gs::text, 21, '0'), ${team.organization.id}, 'Reply ' || gs, 'Hi'
      FROM generate_series(1, ${SAVED_REPLIES_MAX_PER_ORGANIZATION}) AS gs`;
    const refused = await create({ payload: { title: 'One more', text: 'Hi' } });
    expect(refused.statusCode).toBe(409);
    expect(reasonOf(refused)).toBe('resource_limit_reached');
  });

  it('refuses an empty title, a text over 1,000 bytes and a missing idempotency key', async () => {
    expect((await create({ payload: { title: '', text: 'Hi' } })).statusCode).toBe(400);
    expect((await create({ payload: { title: 'Long', text: '₹'.repeat(334) } })).statusCode).toBe(
      400,
    );
    expect(
      (await create({ payload: { title: 'Keyless', text: 'Hi' }, idempotencyKey: null }))
        .statusCode,
    ).toBe(422);
  });

  it('changes the text, audits the field names, and answers 409 record_changed when stale (173)', async () => {
    const reply = await insertSavedReply({ organizationId: team.organization.id });
    const changed = await injectAuthenticated(app, {
      method: 'PATCH',
      url: savedReplyPath(reply.public_id),
      token: team.editorToken,
      payload: { text: 'New text', expected_updated_at: reply.updated_at.toISOString() },
    });
    expect(changed.statusCode).toBe(200);
    expect(dataOf<SavedReplyAnswer>(changed).text).toBe('New text');
    const audit = await readStagedAuditRows({
      organizationPublicId: team.organization.public_id,
      action: 'app.saved_reply.update',
    });
    expect(audit[0]?.metadata).toMatchObject({ changed_fields: ['text'] });
    const stale = await injectAuthenticated(app, {
      method: 'PATCH',
      url: savedReplyPath(reply.public_id),
      token: team.editorToken,
      payload: { text: 'Again', expected_updated_at: '2020-01-01T00:00:00.000Z' },
    });
    expect(stale.statusCode).toBe(409);
    expect(reasonOf(stale)).toBe('record_changed');
  });

  it('deletes for good with 204 and answers 404 on a repeat (174)', async () => {
    const reply = await insertSavedReply({ organizationId: team.organization.id });
    const deleted = await injectAuthenticated(app, {
      method: 'DELETE',
      url: savedReplyPath(reply.public_id),
      token: team.editorToken,
    });
    expect(deleted.statusCode).toBe(204);
    expect(await readSavedReplyRow(reply.public_id)).toBeUndefined();
    const repeat = await injectAuthenticated(app, {
      method: 'DELETE',
      url: savedReplyPath(reply.public_id),
      token: team.editorToken,
    });
    expect(repeat.statusCode).toBe(404);
    expect(reasonOf(repeat)).toBe('saved_reply_not_found');
  });

  it('refuses every write to a Viewer (403) and writes nothing', async () => {
    const reply = await insertSavedReply({ organizationId: team.organization.id });
    expect(
      (await create({ payload: { title: 'Viewer', text: 'Hi' }, token: team.viewerToken }))
        .statusCode,
    ).toBe(403);
    const changed = await injectAuthenticated(app, {
      method: 'PATCH',
      url: savedReplyPath(reply.public_id),
      token: team.viewerToken,
      payload: { title: 'Viewer change' },
    });
    expect(changed.statusCode).toBe(403);
    const deleted = await injectAuthenticated(app, {
      method: 'DELETE',
      url: savedReplyPath(reply.public_id),
      token: team.viewerToken,
    });
    expect(deleted.statusCode).toBe(403);
    expect((await readSavedReplyRow(reply.public_id))?.title).toBe(reply.title);
  });

  it("answers 404 saved_reply_not_found for another organization's reply and leaves it unchanged", async () => {
    const other = await createInstagramTeam();
    const foreign = await insertSavedReply({
      organizationId: other.organization.id,
      title: 'Theirs',
    });
    const opened = await injectAuthenticated(app, {
      method: 'GET',
      url: savedReplyPath(foreign.public_id),
      token: team.ownerToken,
    });
    expect(opened.statusCode).toBe(404);
    expect(reasonOf(opened)).toBe('saved_reply_not_found');
    const changed = await injectAuthenticated(app, {
      method: 'PATCH',
      url: savedReplyPath(foreign.public_id),
      token: team.ownerToken,
      payload: { title: 'Mine now' },
    });
    expect(changed.statusCode).toBe(404);
    const deleted = await injectAuthenticated(app, {
      method: 'DELETE',
      url: savedReplyPath(foreign.public_id),
      token: team.ownerToken,
    });
    expect(deleted.statusCode).toBe(404);
    expect((await readSavedReplyRow(foreign.public_id))?.title).toBe('Theirs');
    const listed = await injectAuthenticated(app, {
      method: 'GET',
      url: SAVED_REPLIES_PATH,
      token: team.ownerToken,
    });
    expect(dataOf<SavedReplyAnswer[]>(listed)).toEqual([]);
  });

  it('answers 404 team_organization_required on a read and 422 on a write for a personal organization', async () => {
    const personal = await createPersonalOrganizationWithInstagramCodes({
      permissionCodes: [APP_PERMISSIONS.CONTACT_READ, APP_PERMISSIONS.CONTACT_UPDATE],
    });
    const read = await injectAuthenticated(app, {
      method: 'GET',
      url: SAVED_REPLIES_PATH,
      token: personal.token,
    });
    expect(read.statusCode).toBe(404);
    expect(reasonOf(read)).toBe('team_organization_required');
    const write = await create({ payload: { title: 'Mine', text: 'Hi' }, token: personal.token });
    expect(write.statusCode).toBe(422);
  });
});

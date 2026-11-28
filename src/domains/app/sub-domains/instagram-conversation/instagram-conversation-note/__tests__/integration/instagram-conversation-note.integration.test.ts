import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import {
  injectAuthenticated,
  type InjectHttpResult,
} from '@/tests/helpers/test-http-inject.helper.js';
import {
  createInstagramTeam,
  createPersonalOrganizationWithInstagramCodes,
  readStagedAuditRows,
  type InstagramTeamFixture,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  type InstagramConversationFixtureRow,
  insertInstagramConversation,
  readMembership,
} from '@/domains/app/sub-domains/instagram-conversation/__tests__/factories/instagram-conversation.factory.js';

const CONVERSATIONS_PATH = testApiPath('/app/social/instagram/conversations');

/** The notes path of one conversation, or of one of its notes. */
function notesPath(conversationPublicId: string, notePublicId?: string): string {
  const base = `${CONVERSATIONS_PATH}/${conversationPublicId}/notes`;
  return notePublicId === undefined ? base : `${base}/${notePublicId}`;
}

/** The Instagram conversation note as the routes answer it (2.C.6). */
interface NoteAnswer {
  id: string;
  text: string;
  author: { member_id: string; name: string | null } | null;
  created_at: string;
}

/**
 * Routes 167–169 of the team inbox (feat-instagram-inbox routes-final § 2.C, ROUTE row R9) over
 * HTTP: add (with its idempotency key and its 400s), list newest first with paging, remove — the
 * author's own with `contact:update`, another member's only with `contact:delete` (`403
 * instagram_conversation_note_not_author`), a removed note `404` — the Viewer's read and refused
 * writes, the audit entries, team-only, and another organization's conversation (404, nothing
 * written or removed).
 */
describe('Instagram conversation note routes (list, add, remove)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let conversation: InstagramConversationFixtureRow;
  let instagramAccountId: number;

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
    const account = await insertInstagramAccount({ organizationId: team.organization.id });
    instagramAccountId = account.id;
    const contact = await insertContact({
      organizationId: team.organization.id,
      instagramAccountId: account.id,
    });
    conversation = await insertInstagramConversation({
      organizationId: team.organization.id,
      channelAccountId: account.channel_account_id,
      contactId: contact.id,
    });
  });

  function dataOf<T>(response: InjectHttpResult): T {
    return (response.json() as { data: T }).data;
  }

  function errorOf(response: InjectHttpResult): { reason?: string; errors?: { field: string }[] } {
    return (response.json() as { error: { reason?: string; errors?: { field: string }[] } }).error;
  }

  function request({
    method,
    url,
    token = team.editorToken,
    payload,
    idempotencyKey,
  }: {
    method: 'GET' | 'POST' | 'DELETE';
    url: string;
    token?: string;
    payload?: unknown;
    idempotencyKey?: string;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method,
      url,
      token,
      ...(payload === undefined ? {} : { payload }),
      ...(idempotencyKey === undefined ? {} : { headers: { 'x-idempotency-key': idempotencyKey } }),
    });
  }

  /** Adds a note as `token`'s member; answers it. */
  async function addNote({
    text,
    token = team.editorToken,
  }: {
    text: string;
    token?: string;
  }): Promise<NoteAnswer> {
    const response = await request({
      method: 'POST',
      url: notesPath(conversation.public_id),
      token,
      payload: { text },
      idempotencyKey: randomUUID(),
    });
    expect(response.statusCode, response.body).toBe(200);
    return dataOf<NoteAnswer>(response);
  }

  async function countLiveNotes(conversationId: number): Promise<number> {
    const [row] = await operatorQuery<Array<{ value: number }>>`
      SELECT count(*)::int AS value FROM app.instagram_conversation_notes
      WHERE instagram_conversation_id = ${conversationId} AND deleted_at IS NULL`;
    return row?.value ?? 0;
  }

  it('adds a note as the calling member, trimmed, and audits it without the text (168)', async () => {
    const note = await addNote({ text: '  Asked for the Pune price list  ' });
    const editorMembership = await readMembership({
      organizationId: team.organization.id,
      userId: team.editor.id,
    });
    expect(note.id).toMatch(/^igcn_[a-z0-9]{21}$/);
    expect(note.text).toBe('Asked for the Pune price list');
    expect(note.author?.member_id).toBe(editorMembership.public_id);
    const audits = await readStagedAuditRows({
      organizationPublicId: team.organization.public_id,
      action: 'app.instagram_conversation.note_add',
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]?.metadata).toMatchObject({
      instagram_conversation_public_id: conversation.public_id,
      instagram_conversation_note_public_id: note.id,
    });
    expect(JSON.stringify(audits[0]?.metadata)).not.toContain('Pune');
  });

  it('refuses a blank or too-long text (400), a missing key (422) and a Viewer (403)', async () => {
    const url = notesPath(conversation.public_id);
    const blank = await request({
      method: 'POST',
      url,
      payload: { text: '   ' },
      idempotencyKey: randomUUID(),
    });
    expect(blank.statusCode).toBe(400);
    expect(errorOf(blank).errors?.[0]?.field).toBe('text');
    const long = await request({
      method: 'POST',
      url,
      payload: { text: 'a'.repeat(2001) },
      idempotencyKey: randomUUID(),
    });
    expect(long.statusCode).toBe(400);
    const noKey = await request({ method: 'POST', url, payload: { text: 'Hi' } });
    expect(noKey.statusCode).toBe(422);
    const viewer = await request({
      method: 'POST',
      url,
      token: team.viewerToken,
      payload: { text: 'Hi' },
      idempotencyKey: randomUUID(),
    });
    expect(viewer.statusCode).toBe(403);
    expect(await countLiveNotes(conversation.id)).toBe(0);
  });

  it('lists live notes newest first with cursor paging, readable by a Viewer (167)', async () => {
    const first = await addNote({ text: 'First' });
    const second = await addNote({ text: 'Second' });
    const third = await addNote({ text: 'Third', token: team.ownerToken });
    const firstPage = await request({
      method: 'GET',
      url: `${notesPath(conversation.public_id)}?limit=2`,
      token: team.viewerToken,
    });
    expect(firstPage.statusCode).toBe(200);
    const body = firstPage.json() as {
      data: NoteAnswer[];
      meta: { pagination: { next: string | null; has_more: boolean } };
    };
    expect(body.data.map((note) => note.id)).toEqual([third.id, second.id]);
    expect(body.meta.pagination.has_more).toBe(true);
    const secondPage = await request({
      method: 'GET',
      url: `${notesPath(conversation.public_id)}?limit=2&after=${body.meta.pagination.next ?? ''}`,
      token: team.viewerToken,
    });
    expect(dataOf<NoteAnswer[]>(secondPage).map((note) => note.id)).toEqual([first.id]);
  });

  it('removes the author’s own note with contact:update, then answers 404 (169)', async () => {
    const note = await addNote({ text: 'Mine' });
    const removed = await request({
      method: 'DELETE',
      url: notesPath(conversation.public_id, note.id),
    });
    expect(removed.statusCode).toBe(204);
    expect(await countLiveNotes(conversation.id)).toBe(0);
    const again = await request({
      method: 'DELETE',
      url: notesPath(conversation.public_id, note.id),
    });
    expect(again.statusCode).toBe(404);
    expect(errorOf(again).reason).toBe('instagram_conversation_note_not_found');
    const listed = await request({ method: 'GET', url: notesPath(conversation.public_id) });
    expect(dataOf<NoteAnswer[]>(listed)).toEqual([]);
    const audits = await readStagedAuditRows({
      organizationPublicId: team.organization.public_id,
      action: 'app.instagram_conversation.note_delete',
    });
    expect(audits).toHaveLength(1);
  });

  it('needs contact:delete for another member’s note: the Editor 403, the Owner removes it (169)', async () => {
    const ownersNote = await addNote({ text: 'Owner wrote this', token: team.ownerToken });
    const byEditor = await request({
      method: 'DELETE',
      url: notesPath(conversation.public_id, ownersNote.id),
    });
    expect(byEditor.statusCode).toBe(403);
    expect(errorOf(byEditor).reason).toBe('instagram_conversation_note_not_author');
    expect(await countLiveNotes(conversation.id)).toBe(1);
    const editorsNote = await addNote({ text: 'Editor wrote this' });
    const byOwner = await request({
      method: 'DELETE',
      url: notesPath(conversation.public_id, editorsNote.id),
      token: team.ownerToken,
    });
    expect(byOwner.statusCode).toBe(204);
    const byViewer = await request({
      method: 'DELETE',
      url: notesPath(conversation.public_id, ownersNote.id),
      token: team.viewerToken,
    });
    expect(byViewer.statusCode).toBe(403);
    expect(await countLiveNotes(conversation.id)).toBe(1);
  });

  it('answers 404 instagram_conversation_note_not_found for another conversation’s note (169)', async () => {
    const note = await addNote({ text: 'On the first conversation' });
    const otherContact = await insertContact({
      organizationId: team.organization.id,
      instagramAccountId,
    });
    const other = await insertInstagramConversation({
      organizationId: team.organization.id,
      channelAccountId: conversation.channel_account_id,
      contactId: otherContact.id,
    });
    const response = await request({
      method: 'DELETE',
      url: notesPath(other.public_id, note.id),
      token: team.ownerToken,
    });
    expect(response.statusCode).toBe(404);
    expect(errorOf(response).reason).toBe('instagram_conversation_note_not_found');
    expect(await countLiveNotes(conversation.id)).toBe(1);
  });

  it("shows another member's name on her note — names resolved past auth.users' FORCE RLS (the pre-merge review)", async () => {
    await addNote({ text: 'Owner wrote this', token: team.ownerToken });
    const [owner] = await operatorQuery<
      Array<{ first_name: string | null; last_name: string | null }>
    >`SELECT first_name, last_name FROM auth.users WHERE id = ${team.owner.id}`;
    const expectedName = [owner?.first_name, owner?.last_name]
      .filter((part): part is string => typeof part === 'string' && part.length > 0)
      .join(' ');

    const listed = await request({ method: 'GET', url: notesPath(conversation.public_id) });

    expect(listed.statusCode).toBe(200);
    // Read by the Editor: under the app role (`pnpm test:rls-role`) a join of auth.users would
    // answer the Owner's name as null.
    expect(dataOf<NoteAnswer[]>(listed)[0]?.author?.name).toBe(expectedName);
  });

  it("keeps a note with no author once its author's user is purged (the membership key's ON DELETE SET NULL)", async () => {
    const note = await addNote({ text: 'Written before she left' });
    const [membership] = await operatorQuery<Array<{ id: string }>>`
      SELECT id::text FROM tenancy.memberships
      WHERE organization_id = ${team.organization.id} AND user_id = ${team.editor.id}`;
    // What the user purge's cascade does to her membership.
    await operatorQuery`DELETE FROM tenancy.memberships WHERE id = ${Number(membership?.id)}`;

    const [row] = await operatorQuery<Array<{ author_membership_id: string | null }>>`
      SELECT author_membership_id::text FROM app.instagram_conversation_notes
      WHERE public_id = ${note.id}`;
    expect(row?.author_membership_id).toBeNull();
    const listed = await request({
      method: 'GET',
      url: notesPath(conversation.public_id),
      token: team.ownerToken,
    });
    expect(dataOf<NoteAnswer[]>(listed).find((item) => item.id === note.id)?.author).toBeNull();
  });

  it("answers 404 instagram_conversation_not_found for another organization's conversation and writes nothing", async () => {
    const otherTeam = await createInstagramTeam();
    const otherAccount = await insertInstagramAccount({
      organizationId: otherTeam.organization.id,
    });
    const otherContact = await insertContact({
      organizationId: otherTeam.organization.id,
      instagramAccountId: otherAccount.id,
    });
    const foreign = await insertInstagramConversation({
      organizationId: otherTeam.organization.id,
      channelAccountId: otherAccount.channel_account_id,
      contactId: otherContact.id,
    });
    const foreignNote = await injectAuthenticated(app, {
      method: 'POST',
      url: notesPath(foreign.public_id),
      token: otherTeam.editorToken,
      payload: { text: 'Theirs' },
      headers: { 'x-idempotency-key': randomUUID() },
    });
    expect(foreignNote.statusCode).toBe(200);
    const foreignNoteId = dataOf<NoteAnswer>(foreignNote).id;
    const attempts = [
      await request({ method: 'GET', url: notesPath(foreign.public_id), token: team.ownerToken }),
      await request({
        method: 'POST',
        url: notesPath(foreign.public_id),
        token: team.ownerToken,
        payload: { text: 'Not mine' },
        idempotencyKey: randomUUID(),
      }),
      await request({
        method: 'DELETE',
        url: notesPath(foreign.public_id, foreignNoteId),
        token: team.ownerToken,
      }),
    ];
    for (const attempt of attempts) {
      expect(attempt.statusCode).toBe(404);
      expect(errorOf(attempt).reason).toBe('instagram_conversation_not_found');
    }
    expect(await countLiveNotes(foreign.id)).toBe(1);
  });

  it('is team-only: a personal organization reads 404 team_organization_required and writes 422', async () => {
    const personal = await createPersonalOrganizationWithInstagramCodes({
      permissionCodes: [APP_PERMISSIONS.CONTACT_READ, APP_PERMISSIONS.CONTACT_UPDATE],
    });
    const read = await request({
      method: 'GET',
      url: notesPath(conversation.public_id),
      token: personal.token,
    });
    expect(read.statusCode).toBe(404);
    expect(errorOf(read).reason).toBe('team_organization_required');
    const write = await request({
      method: 'POST',
      url: notesPath(conversation.public_id),
      token: personal.token,
      payload: { text: 'Hi' },
      idempotencyKey: randomUUID(),
    });
    expect(write.statusCode).toBe(422);
  });
});

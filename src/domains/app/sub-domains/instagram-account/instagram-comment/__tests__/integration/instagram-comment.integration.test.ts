import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import nock from 'nock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { describeWithHardeningFlags } from '@/tests/helpers/hardening-flags.helper.js';
import { metaGraphCircuit } from '@/infrastructure/resilience/circuit-breaker.js';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import {
  META_GRAPH_BASE_URL,
  META_GRAPH_VERSION,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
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
  TEST_INSTAGRAM_LONG_LIVED_TOKEN,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import { connectInstagramAccountsThroughRoutes } from '@/domains/app/sub-domains/channel-connection/__tests__/factories/channel-connection.factory.js';
import { insertContact } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  InstagramCommentService,
  type InstagramCommentServiceDependencies,
} from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.service.js';

/** The comment object as the routes answer it (routes-final § 1.6). */
interface CommentAnswer {
  id: string;
  channel_account_id: string;
  media: { id: string } | null;
  text: string | null;
  is_hidden: boolean;
  reply_state: string;
  replied_by_user_id: string | null;
  automation_reply: { status: string; text: string | null } | null;
  unconfirmed_reply: { text: string | null; at: string } | null;
}

/** Meta's error body. */
function graphError({ code, subcode }: { code: number; subcode?: number }) {
  return {
    error: {
      message: 'Instagram error',
      type: 'OAuthException',
      code,
      ...(subcode === undefined ? {} : { error_subcode: subcode }),
      fbtrace_id: 't',
    },
  };
}

let sequence = 0;

/** A fresh Meta id of 17 digits. */
function metaId(prefix: string): string {
  sequence += 1;
  return `${prefix}${`${Date.now()}${sequence}`.slice(-12).padStart(12, '0')}`;
}

/**
 * Routes 175–179 of the comment inbox (feat-instagram-engage routes-final § 1, ROUTE row R3) over
 * HTTP with Meta mocked by nock: the list with its filters; the reply
 * (its key replayed, its 400s), hide, unhide and delete calling Meta and saving the state; a repeat
 * changing nothing; Meta's gone comment, its 190 and its outage; the Viewer's refused writes; the
 * audit entries; team-only; another organization's account (404, nothing changed).
 */
describe('Instagram comment routes (list, reply, hide, unhide, delete)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let channelAccountPublicId: string;
  let channelAccountId: number;
  let contactId: number;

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
    const instagramUserId = metaId('17845');
    const { pick } = await connectInstagramAccountsThroughRoutes({
      app,
      token: team.ownerToken,
      accounts: [{ id: instagramUserId, username: `shop.${instagramUserId.slice(-6)}` }],
    });
    const [result] = pick.results as Array<{ channel_account: { id: string } | null }>;
    channelAccountPublicId = result?.channel_account?.id ?? '';
    const [account] = await operatorQuery<Array<{ id: string; channel_account_id: string }>>`
      SELECT ia.id::text, ia.channel_account_id::text FROM app.instagram_accounts ia
      JOIN app.channel_accounts ca ON ca.id = ia.channel_account_id
      WHERE ca.public_id = ${channelAccountPublicId}`;
    channelAccountId = Number(account?.channel_account_id);
    const contact = await insertContact({
      organizationId: team.organization.id,
      instagramAccountId: Number(account?.id),
      username: 'pune.bakes',
    });
    contactId = contact.id;
  });

  afterEach(async () => {
    nock.cleanAll();
    await metaGraphCircuit.reset();
  });

  /** One stored comment of this account; answers its public and Meta ids. */
  async function insertComment({
    organizationId = team.organization.id,
    accountId = channelAccountId,
    commentContactId = contactId,
    mediaId = '17900000000000001',
    isHidden = false,
    commentedAt = new Date(),
  }: {
    organizationId?: number;
    accountId?: number;
    commentContactId?: number;
    mediaId?: string;
    isHidden?: boolean;
    commentedAt?: Date;
  } = {}): Promise<{ publicId: string; instagramCommentId: string }> {
    const publicId = generatePublicId('instagramComment');
    const instagramCommentId = metaId('17800');
    await operatorQuery`
      INSERT INTO app.instagram_comments
        (public_id, organization_id, channel_account_id, instagram_media_id, instagram_comment_id,
         contact_id, commenter_username, text, commented_at, is_hidden, hidden_at)
      VALUES (${publicId}, ${organizationId}, ${accountId}, ${mediaId}, ${instagramCommentId},
              ${commentContactId}, 'pune.bakes', 'Price?', ${commentedAt}, ${isHidden},
              ${isHidden ? new Date() : null})`;
    return { publicId, instagramCommentId };
  }

  /** The comment row's state. */
  async function readComment(publicId: string) {
    const [row] = await operatorQuery<
      Array<{ is_hidden: boolean; reply_state: string; deleted_at: Date | null }>
    >`SELECT is_hidden, reply_state, deleted_at FROM app.instagram_comments WHERE public_id = ${publicId}`;
    return row;
  }

  function commentsPath(commentPublicId?: string, action?: string): string {
    const base = testApiPath(`/app/social/instagram/accounts/${channelAccountPublicId}/comments`);
    if (commentPublicId === undefined) return base;
    return action === undefined
      ? `${base}/${commentPublicId}`
      : `${base}/${commentPublicId}/${action}`;
  }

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

  /** Meta's comment endpoint for this token, answered once. */
  function meta() {
    return nock(META_GRAPH_BASE_URL).matchHeader(
      'authorization',
      `Bearer ${TEST_INSTAGRAM_LONG_LIVED_TOKEN}`,
    );
  }

  it('lists the live comments newest first, hidden ones too, with the filters (175)', async () => {
    const older = await insertComment({ commentedAt: new Date(Date.now() - 60_000) });
    const hidden = await insertComment({ isHidden: true, mediaId: '17900000000000002' });
    const deleted = await insertComment();
    await operatorQuery`UPDATE app.instagram_comments SET deleted_at = now() WHERE public_id = ${deleted.publicId}`;
    const all = await request({ method: 'GET', url: commentsPath(), token: team.viewerToken });
    expect(all.statusCode).toBe(200);
    expect(dataOf<CommentAnswer[]>(all).map((comment) => comment.id)).toEqual([
      hidden.publicId,
      older.publicId,
    ]);
    expect(dataOf<CommentAnswer[]>(all)[0]).toMatchObject({ is_hidden: true });

    const onePost = await request({
      method: 'GET',
      url: `${commentsPath()}?media_id=17900000000000002`,
    });
    expect(dataOf<CommentAnswer[]>(onePost).map((comment) => comment.id)).toEqual([
      hidden.publicId,
    ]);
    const unanswered = await request({ method: 'GET', url: `${commentsPath()}?answered=none` });
    expect(
      dataOf<CommentAnswer[]>(unanswered).every((comment) => comment.reply_state === 'none'),
    ).toBe(true);
    const bad = await request({ method: 'GET', url: `${commentsPath()}?limit=51` });
    expect(bad.statusCode).toBe(400);
  });

  it('pages the list by the keyset cursor and filters answered=team over HTTP (175)', async () => {
    const now = Date.now();
    const oldest = await insertComment({ commentedAt: new Date(now - 3 * 60_000) });
    const middle = await insertComment({ commentedAt: new Date(now - 2 * 60_000) });
    const newest = await insertComment({ commentedAt: new Date(now - 60_000) });
    await operatorQuery`
      UPDATE app.instagram_comments SET reply_state = 'team', replied_at = now()
      WHERE public_id = ${middle.publicId}`;

    const first = await request({ method: 'GET', url: `${commentsPath()}?limit=2` });
    const firstBody = first.json() as {
      data: CommentAnswer[];
      meta: { pagination: { next: string | null; has_more: boolean } };
    };
    expect(firstBody.data.map((comment) => comment.id)).toEqual([newest.publicId, middle.publicId]);
    expect(firstBody.meta.pagination.has_more).toBe(true);
    const second = await request({
      method: 'GET',
      url: `${commentsPath()}?limit=2&after=${encodeURIComponent(firstBody.meta.pagination.next ?? '')}`,
    });
    const secondBody = second.json() as {
      data: CommentAnswer[];
      meta: { pagination: { next: string | null; has_more: boolean } };
    };
    expect(secondBody.data.map((comment) => comment.id)).toEqual([oldest.publicId]);
    expect(secondBody.meta.pagination).toMatchObject({ next: null, has_more: false });

    const answered = await request({ method: 'GET', url: `${commentsPath()}?answered=team` });
    expect(dataOf<CommentAnswer[]>(answered).map((comment) => comment.id)).toEqual([
      middle.publicId,
    ]);
    expect(dataOf<CommentAnswer[]>(answered)[0]).toMatchObject({ reply_state: 'team' });
  });

  it('replies through Meta, saves the team’s reply, audits it and replays the same key (176)', async () => {
    const comment = await insertComment();
    const sent = meta()
      .post(`/${META_GRAPH_VERSION}/${comment.instagramCommentId}/replies`)
      .query(true)
      .reply(200, { id: '17800000000000999' });
    const key = randomUUID();

    const first = await request({
      method: 'POST',
      url: commentsPath(comment.publicId, 'replies'),
      payload: { text: '  Sent you a DM!  ' },
      idempotencyKey: key,
    });
    const again = await request({
      method: 'POST',
      url: commentsPath(comment.publicId, 'replies'),
      payload: { text: '  Sent you a DM!  ' },
      idempotencyKey: key,
    });

    expect(first.statusCode).toBe(200);
    expect(dataOf<CommentAnswer>(first)).toMatchObject({
      id: comment.publicId,
      reply_state: 'team',
      replied_by_user_id: expect.stringMatching(/^usr_/),
    });
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json()).toEqual(first.json());
    expect(sent.isDone()).toBe(true);
    expect(await readComment(comment.publicId)).toMatchObject({ reply_state: 'team' });
    const audit = await readStagedAuditRows({
      organizationPublicId: team.organization.public_id,
      action: 'app.instagram_comment.reply',
    });
    expect(audit).toEqual([
      expect.objectContaining({
        severity: 'INFO',
        resource_type: 'instagram_comment',
        metadata: {
          channel_account_public_id: channelAccountPublicId,
          instagram_comment_public_id: comment.publicId,
        },
      }),
    ]);
    expect(JSON.stringify(audit)).not.toContain('Sent you a DM');
  });

  it('makes one Meta call for two replies at the same moment with different keys — the other 409 in progress; the first key still replays its 200 (176, fix-instagram-pipeline-tuning T4)', async () => {
    const comment = await insertComment();
    let metaCallCount = 0;
    // Meta answers slowly, so the first reply holds the comment's lock while the second arrives;
    // a second call would be answered too — the count is the proof.
    const sent = meta()
      .post(`/${META_GRAPH_VERSION}/${comment.instagramCommentId}/replies`)
      .query(true)
      .times(2)
      .delay(400)
      .reply(() => {
        metaCallCount += 1;
        return [200, { id: `1780000000000${String(metaCallCount).padStart(4, '0')}` }];
      });
    const url = commentsPath(comment.publicId, 'replies');
    const keys = [randomUUID(), randomUUID()];

    const answers = await Promise.all(
      keys.map((idempotencyKey, index) =>
        request({
          method: 'POST',
          url,
          payload: { text: `Reply ${String(index + 1)}` },
          idempotencyKey,
        }),
      ),
    );

    expect(metaCallCount).toBe(1);
    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 409]);
    const winnerIndex = answers.findIndex((answer) => answer.statusCode === 200);
    const winner = answers[winnerIndex];
    const refused = answers[1 - winnerIndex];
    const winnerKey = keys[winnerIndex];
    if (winner === undefined || refused === undefined || winnerKey === undefined) {
      throw new Error('two answers expected');
    }
    expect(errorOf(refused).reason).toBe('instagram_comment_reply_in_progress');
    expect((refused.json() as { error: { detail: string } }).error.detail).toContain(
      'being posted right now',
    );
    expect(dataOf<CommentAnswer>(winner)).toMatchObject({
      id: comment.publicId,
      reply_state: 'team',
    });

    // The first key's replay is unchanged: its 200, no Meta call.
    const replay = await request({
      method: 'POST',
      url,
      payload: { text: `Reply ${String(winnerIndex + 1)}` },
      idempotencyKey: winnerKey,
    });
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.headers['x-idempotency-replay']).toBe('true');
    expect(replay.json()).toEqual(winner.json());
    expect(metaCallCount).toBe(1);
    // The lock was released once Meta answered: a later reply goes through.
    const later = await request({
      method: 'POST',
      url,
      payload: { text: 'Later reply' },
      idempotencyKey: randomUUID(),
    });
    expect(later.statusCode, later.body).toBe(200);
    expect(metaCallCount).toBe(2);
    expect(sent.isDone()).toBe(true);
  });

  it('keeps a reply Meta may have taken (no answer) unconfirmed — 200, the same key replays it, a new key 409 before Meta (176, change-instagram-ux-polish CM1, CM4)', async () => {
    const comment = await insertComment();
    const sent = meta()
      .post(`/${META_GRAPH_VERSION}/${comment.instagramCommentId}/replies`)
      .query(true)
      .once()
      .reply(200, 'not json at all');
    const key = randomUUID();
    const url = commentsPath(comment.publicId, 'replies');

    const first = await request({
      method: 'POST',
      url,
      payload: { text: 'Hi' },
      idempotencyKey: key,
    });
    const repeat = await request({
      method: 'POST',
      url,
      payload: { text: 'Hi' },
      idempotencyKey: key,
    });

    expect(first.statusCode, first.body).toBe(200);
    expect(dataOf<CommentAnswer>(first)).toMatchObject({
      id: comment.publicId,
      reply_state: 'unconfirmed',
      unconfirmed_reply: { text: 'Hi', at: expect.any(String) },
    });
    expect(repeat.statusCode, repeat.body).toBe(200);
    expect(repeat.headers['x-idempotency-replay']).toBe('true');
    expect(repeat.json()).toEqual(first.json());
    expect(sent.isDone()).toBe(true);
    const [stored] = await operatorQuery<
      Array<{
        reply_state: string;
        unconfirmed_reply_text: string | null;
        unconfirmed_reply_by_user_id: string | null;
        reply_check_count: number;
        due_after_seconds: number;
      }>
    >`
      SELECT reply_state, unconfirmed_reply_text, unconfirmed_reply_by_user_id::text,
             reply_check_count,
             extract(epoch FROM reply_check_at - unconfirmed_reply_at)::int AS due_after_seconds
      FROM app.instagram_comments WHERE public_id = ${comment.publicId}`;
    // The stored state stays `none` (CM2); the first settle read is due +2 minutes.
    expect(stored).toMatchObject({
      reply_state: 'none',
      unconfirmed_reply_text: 'Hi',
      unconfirmed_reply_by_user_id: String(team.editor.id),
      reply_check_count: 0,
      due_after_seconds: 120,
    });

    // A new key while it is unconfirmed: 409 before any Meta call (nock would refuse the call).
    const second = await request({
      method: 'POST',
      url,
      payload: { text: 'Hi again' },
      idempotencyKey: randomUUID(),
    });
    expect(second.statusCode, second.body).toBe(409);
    expect(errorOf(second).reason).toBe('instagram_comment_reply_unconfirmed');
    expect((second.json() as { error: { detail: string } }).error.detail).toContain(
      'still being confirmed',
    );
    // Hide is unaffected.
    const hidden = meta()
      .post(`/${META_GRAPH_VERSION}/${comment.instagramCommentId}`)
      .query({ hide: 'true', appsecret_proof: /.+/ })
      .reply(200, { success: true });
    const hide = await request({ method: 'POST', url: commentsPath(comment.publicId, 'hide') });
    expect(hide.statusCode, hide.body).toBe(200);
    expect(dataOf<CommentAnswer>(hide)).toMatchObject({
      reply_state: 'unconfirmed',
      is_hidden: true,
    });
    expect(hidden.isDone()).toBe(true);

    // The list shows it and filters on it; answered=none no longer lists it (CM5).
    const unconfirmed = await request({
      method: 'GET',
      url: `${commentsPath()}?answered=unconfirmed`,
    });
    expect(dataOf<CommentAnswer[]>(unconfirmed)).toEqual([
      expect.objectContaining({
        id: comment.publicId,
        reply_state: 'unconfirmed',
        unconfirmed_reply: { text: 'Hi', at: expect.any(String) },
      }),
    ]);
    const unanswered = await request({ method: 'GET', url: `${commentsPath()}?answered=none` });
    expect(dataOf<CommentAnswer[]>(unanswered)).toEqual([]);

    // A delete clears the unconfirmed reply with the row (CM4).
    meta()
      .delete(`/${META_GRAPH_VERSION}/${comment.instagramCommentId}`)
      .query(true)
      .reply(200, { success: true });
    const removed = await request({ method: 'DELETE', url: commentsPath(comment.publicId) });
    expect(removed.statusCode, removed.body).toBe(204);
    const [deleted] = await operatorQuery<
      Array<{ unconfirmed_reply_at: Date | null; reply_check_at: Date | null }>
    >`SELECT unconfirmed_reply_at, reply_check_at FROM app.instagram_comments WHERE public_id = ${comment.publicId}`;
    expect(deleted).toEqual({ unconfirmed_reply_at: null, reply_check_at: null });
  });

  it('lists an unconfirmed second reply to a team-answered comment as unconfirmed, and answered=team without it (175)', async () => {
    const answered = await insertComment();
    const resent = await insertComment({ commentedAt: new Date(Date.now() - 30_000) });
    await operatorQuery`
      UPDATE app.instagram_comments SET reply_state = 'team', replied_at = now()
      WHERE public_id IN (${answered.publicId}, ${resent.publicId})`;
    await operatorQuery`
      UPDATE app.instagram_comments
      SET unconfirmed_reply_text = 'Second', unconfirmed_reply_at = now(),
          reply_check_at = now() + interval '2 minutes'
      WHERE public_id = ${resent.publicId}`;

    const teamAnswered = await request({ method: 'GET', url: `${commentsPath()}?answered=team` });
    expect(dataOf<CommentAnswer[]>(teamAnswered).map((comment) => comment.id)).toEqual([
      answered.publicId,
    ]);
    const all = await request({ method: 'GET', url: commentsPath() });
    expect(dataOf<CommentAnswer[]>(all)).toEqual([
      expect.objectContaining({
        id: answered.publicId,
        reply_state: 'team',
        unconfirmed_reply: null,
      }),
      expect.objectContaining({
        id: resent.publicId,
        reply_state: 'unconfirmed',
        unconfirmed_reply: { text: 'Second', at: expect.any(String) },
      }),
    ]);
    const bad = await request({ method: 'GET', url: `${commentsPath()}?answered=pending` });
    expect(bad.statusCode).toBe(400);
  });

  it('counts an unconfirmed reply an hour old as settled: it lists as its earlier state and a new reply is sent (175, 176, U-D25)', async () => {
    const unanswered = await insertComment();
    const teamAnswered = await insertComment({ commentedAt: new Date(Date.now() - 30_000) });
    await operatorQuery`
      UPDATE app.instagram_comments SET reply_state = 'team', replied_at = now() - interval '2 hours'
      WHERE public_id = ${teamAnswered.publicId}`;
    // Both kept unconfirmed 61 minutes ago and never settled (the settle duty did not run).
    await operatorQuery`
      UPDATE app.instagram_comments
      SET unconfirmed_reply_text = 'Hi', unconfirmed_reply_at = now() - interval '61 minutes',
          reply_check_at = now() + interval '2 minutes'
      WHERE public_id IN (${unanswered.publicId}, ${teamAnswered.publicId})`;

    const all = await request({ method: 'GET', url: commentsPath() });
    expect(dataOf<CommentAnswer[]>(all)).toEqual([
      expect.objectContaining({
        id: unanswered.publicId,
        reply_state: 'none',
        unconfirmed_reply: null,
      }),
      expect.objectContaining({
        id: teamAnswered.publicId,
        reply_state: 'team',
        unconfirmed_reply: null,
      }),
    ]);
    const unconfirmed = await request({
      method: 'GET',
      url: `${commentsPath()}?answered=unconfirmed`,
    });
    expect(dataOf<CommentAnswer[]>(unconfirmed)).toEqual([]);
    const none = await request({ method: 'GET', url: `${commentsPath()}?answered=none` });
    expect(dataOf<CommentAnswer[]>(none).map((comment) => comment.id)).toEqual([
      unanswered.publicId,
    ]);
    const team = await request({ method: 'GET', url: `${commentsPath()}?answered=team` });
    expect(dataOf<CommentAnswer[]>(team).map((comment) => comment.id)).toEqual([
      teamAnswered.publicId,
    ]);

    // A new reply is no longer refused: the old one is settled in the request, then Meta is called.
    const sent = meta()
      .post(`/${META_GRAPH_VERSION}/${unanswered.instagramCommentId}/replies`)
      .query(true)
      .reply(200, { id: '17800000000000998' });
    const reply = await request({
      method: 'POST',
      url: commentsPath(unanswered.publicId, 'replies'),
      payload: { text: 'Hi again' },
      idempotencyKey: randomUUID(),
    });
    expect(reply.statusCode, reply.body).toBe(200);
    expect(dataOf<CommentAnswer>(reply)).toMatchObject({
      reply_state: 'team',
      unconfirmed_reply: null,
    });
    expect(sent.isDone()).toBe(true);
    const [stored] = await operatorQuery<
      Array<{ unconfirmed_reply_at: Date | null; reply_check_at: Date | null }>
    >`SELECT unconfirmed_reply_at, reply_check_at FROM app.instagram_comments WHERE public_id = ${unanswered.publicId}`;
    expect(stored).toEqual({ unconfirmed_reply_at: null, reply_check_at: null });
  });

  it('refuses a blank or too-long reply (400 text) and a reply without its key (422)', async () => {
    const comment = await insertComment();
    for (const text of ['   ', 'x'.repeat(2201)]) {
      const response = await request({
        method: 'POST',
        url: commentsPath(comment.publicId, 'replies'),
        payload: { text },
        idempotencyKey: randomUUID(),
      });
      expect(response.statusCode).toBe(400);
      expect(errorOf(response).errors?.[0]?.field).toBe('text');
    }
    const keyless = await request({
      method: 'POST',
      url: commentsPath(comment.publicId, 'replies'),
      payload: { text: 'Hi' },
    });
    expect(keyless.statusCode).toBe(422);
  });

  it('hides and unhides through Meta; a repeat answers 200 with no Meta call (177, 178)', async () => {
    const comment = await insertComment();
    const hide = meta()
      .post(`/${META_GRAPH_VERSION}/${comment.instagramCommentId}`)
      .query((query) => query.hide === 'true')
      .reply(200, { success: true });

    const hidden = await request({ method: 'POST', url: commentsPath(comment.publicId, 'hide') });
    expect(hidden.statusCode).toBe(200);
    expect(dataOf<CommentAnswer>(hidden).is_hidden).toBe(true);
    expect(hide.isDone()).toBe(true);
    const repeat = await request({ method: 'POST', url: commentsPath(comment.publicId, 'hide') });
    expect(repeat.statusCode).toBe(200);
    expect(dataOf<CommentAnswer>(repeat).is_hidden).toBe(true);

    const unhide = meta()
      .post(`/${META_GRAPH_VERSION}/${comment.instagramCommentId}`)
      .query((query) => query.hide === 'false')
      .reply(200, { success: true });
    const shown = await request({ method: 'POST', url: commentsPath(comment.publicId, 'unhide') });
    expect(dataOf<CommentAnswer>(shown).is_hidden).toBe(false);
    expect(unhide.isDone()).toBe(true);
    expect(
      await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.instagram_comment.hide',
      }),
    ).toHaveLength(1);
  });

  describeWithHardeningFlags({
    title: 'the automation hid it (fix-instagram-automation-test-run IA1)',
    body: () => {
      /** The comment service's automation hide, in the organization's own job unit. */
      function recordAutomationHide({
        instagramCommentId,
        hiddenAt = new Date(),
      }: {
        instagramCommentId: string;
        hiddenAt?: Date;
      }): Promise<boolean> {
        const service = new InstagramCommentService({} as InstagramCommentServiceDependencies);
        return withAppDatabaseContext({
          scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: team.organization.public_id }),
          callback: (databaseHandle) =>
            service.recordAutomationHide({
              databaseHandle,
              organizationId: team.organization.id,
              channelAccountId,
              commentId: instagramCommentId,
              hiddenAt,
            }),
        });
      }

      it('marks the comment hidden by Meta’s id; route 178 then unhides it on Meta and audits the change', async () => {
        const comment = await insertComment();
        const hiddenAt = new Date(Date.now() - 5_000);

        expect(
          await recordAutomationHide({ instagramCommentId: comment.instagramCommentId, hiddenAt }),
        ).toBe(true);
        const [row] = await operatorQuery<Array<{ is_hidden: boolean; hidden_at: Date | null }>>`
          SELECT is_hidden, hidden_at FROM app.instagram_comments WHERE public_id = ${comment.publicId}`;
        expect(row?.is_hidden).toBe(true);
        expect(row?.hidden_at?.getTime()).toBe(hiddenAt.getTime());
        const list = await request({ method: 'GET', url: commentsPath() });
        expect(dataOf<CommentAnswer[]>(list)[0]).toMatchObject({
          id: comment.publicId,
          is_hidden: true,
        });

        const unhide = meta()
          .post(`/${META_GRAPH_VERSION}/${comment.instagramCommentId}`)
          .query((query) => query.hide === 'false')
          .reply(200, { success: true });
        const shown = await request({
          method: 'POST',
          url: commentsPath(comment.publicId, 'unhide'),
        });
        expect(shown.statusCode).toBe(200);
        expect(dataOf<CommentAnswer>(shown).is_hidden).toBe(false);
        expect(unhide.isDone()).toBe(true);
        // `changed: true` — the controller audits only a change.
        expect(
          await readStagedAuditRows({
            organizationPublicId: team.organization.public_id,
            action: 'app.instagram_comment.unhide',
          }),
        ).toHaveLength(1);
      });

      it('changes nothing for a comment not in the inbox, a deleted one, or one already hidden (its time kept)', async () => {
        expect(await recordAutomationHide({ instagramCommentId: metaId('17800') })).toBe(false);

        const hidden = await insertComment({ isHidden: true });
        const [before] = await operatorQuery<Array<{ hidden_at: Date }>>`
          SELECT hidden_at FROM app.instagram_comments WHERE public_id = ${hidden.publicId}`;
        expect(await recordAutomationHide({ instagramCommentId: hidden.instagramCommentId })).toBe(
          false,
        );
        const [after] = await operatorQuery<Array<{ hidden_at: Date }>>`
          SELECT hidden_at FROM app.instagram_comments WHERE public_id = ${hidden.publicId}`;
        expect(after?.hidden_at.getTime()).toBe(before?.hidden_at.getTime());

        const deleted = await insertComment();
        await operatorQuery`
          UPDATE app.instagram_comments SET deleted_at = now() WHERE public_id = ${deleted.publicId}`;
        expect(await recordAutomationHide({ instagramCommentId: deleted.instagramCommentId })).toBe(
          false,
        );
        expect(await readComment(deleted.publicId)).toMatchObject({ is_hidden: false });
      });
    },
  });

  it('deletes through Meta, leaves the list, and answers 404 after (179)', async () => {
    const comment = await insertComment();
    meta()
      .delete(`/${META_GRAPH_VERSION}/${comment.instagramCommentId}`)
      .query(true)
      .reply(200, { success: true });

    const deleted = await request({ method: 'DELETE', url: commentsPath(comment.publicId) });
    expect(deleted.statusCode).toBe(204);
    expect((await readComment(comment.publicId))?.deleted_at).not.toBeNull();
    const list = await request({ method: 'GET', url: commentsPath() });
    expect(dataOf<CommentAnswer[]>(list)).toEqual([]);
    const again = await request({ method: 'DELETE', url: commentsPath(comment.publicId) });
    expect(again.statusCode).toBe(404);
    expect(errorOf(again).reason).toBe('instagram_comment_not_found');
  });

  it('marks a comment Meta no longer has deleted: 404 on a hide, 204 on a delete', async () => {
    const gone = await insertComment();
    meta()
      .post(`/${META_GRAPH_VERSION}/${gone.instagramCommentId}`)
      .query(true)
      .reply(400, graphError({ code: 100, subcode: 33 }));
    const hide = await request({ method: 'POST', url: commentsPath(gone.publicId, 'hide') });
    expect(hide.statusCode).toBe(404);
    expect(errorOf(hide).reason).toBe('instagram_comment_not_found');
    expect((await readComment(gone.publicId))?.deleted_at).not.toBeNull();

    const alsoGone = await insertComment();
    meta()
      .delete(`/${META_GRAPH_VERSION}/${alsoGone.instagramCommentId}`)
      .query(true)
      .reply(400, graphError({ code: 100, subcode: 33 }));
    const deleted = await request({ method: 'DELETE', url: commentsPath(alsoGone.publicId) });
    expect(deleted.statusCode).toBe(204);
  });

  it('answers 503 when Meta is down and 409 after its 190 — nothing changed', async () => {
    const comment = await insertComment();
    meta()
      .post(`/${META_GRAPH_VERSION}/${comment.instagramCommentId}`)
      .query(true)
      .reply(500, graphError({ code: 2 }));
    const down = await request({ method: 'POST', url: commentsPath(comment.publicId, 'hide') });
    expect(down.statusCode).toBe(503);
    expect(errorOf(down).reason).toBe('instagram_unavailable');
    expect(await readComment(comment.publicId)).toMatchObject({ is_hidden: false });

    meta()
      .post(`/${META_GRAPH_VERSION}/${comment.instagramCommentId}`)
      .query(true)
      .reply(400, graphError({ code: 190 }));
    const expired = await request({ method: 'POST', url: commentsPath(comment.publicId, 'hide') });
    expect(expired.statusCode).toBe(409);
    expect(errorOf(expired).reason).toBe('instagram_not_connected');
    expect(await readComment(comment.publicId)).toMatchObject({ is_hidden: false });
    // The connection is broken now: the next write is refused before any Meta call.
    const after = await request({ method: 'POST', url: commentsPath(comment.publicId, 'hide') });
    expect(after.statusCode).toBe(409);
  });

  it('lets the Viewer read and refuses every write (403)', async () => {
    const comment = await insertComment();
    const attempts = [
      await request({
        method: 'POST',
        url: commentsPath(comment.publicId, 'replies'),
        token: team.viewerToken,
        payload: { text: 'Hi' },
        idempotencyKey: randomUUID(),
      }),
      await request({
        method: 'POST',
        url: commentsPath(comment.publicId, 'hide'),
        token: team.viewerToken,
      }),
      await request({
        method: 'POST',
        url: commentsPath(comment.publicId, 'unhide'),
        token: team.viewerToken,
      }),
      await request({
        method: 'DELETE',
        url: commentsPath(comment.publicId),
        token: team.viewerToken,
      }),
    ];
    for (const attempt of attempts) expect(attempt.statusCode, attempt.body).toBe(403);
    expect(await readComment(comment.publicId)).toMatchObject({
      is_hidden: false,
      deleted_at: null,
    });
  });

  it("answers 404 for another organization's account on every route and changes nothing", async () => {
    const comment = await insertComment();
    const other = await createInstagramTeam();
    const attempts = [
      await request({ method: 'GET', url: commentsPath(), token: other.ownerToken }),
      await request({
        method: 'POST',
        url: commentsPath(comment.publicId, 'replies'),
        token: other.ownerToken,
        payload: { text: 'Not mine' },
        idempotencyKey: randomUUID(),
      }),
      await request({
        method: 'POST',
        url: commentsPath(comment.publicId, 'hide'),
        token: other.ownerToken,
      }),
      await request({
        method: 'POST',
        url: commentsPath(comment.publicId, 'unhide'),
        token: other.ownerToken,
      }),
      await request({
        method: 'DELETE',
        url: commentsPath(comment.publicId),
        token: other.ownerToken,
      }),
    ];
    for (const attempt of attempts) {
      expect(attempt.statusCode).toBe(404);
      expect(errorOf(attempt).reason).toBe('channel_account_not_found');
    }
    expect(await readComment(comment.publicId)).toMatchObject({
      is_hidden: false,
      reply_state: 'none',
      deleted_at: null,
    });
  });

  it('answers 404 channel_account_not_found once the account is revoked, never calling Meta', async () => {
    const comment = await insertComment();
    await operatorQuery`
      UPDATE app.channel_accounts SET connection_status = 'revoked', disconnected_at = now()
      WHERE id = ${channelAccountId}`;
    // No Meta mock: a call would answer 503, not 404.
    const attempts = [
      await request({ method: 'GET', url: commentsPath() }),
      await request({
        method: 'POST',
        url: commentsPath(comment.publicId, 'replies'),
        payload: { text: 'Thanks!' },
        idempotencyKey: randomUUID(),
      }),
      await request({ method: 'POST', url: commentsPath(comment.publicId, 'hide') }),
      await request({ method: 'DELETE', url: commentsPath(comment.publicId) }),
    ];
    for (const attempt of attempts) {
      expect(attempt.statusCode).toBe(404);
      expect(errorOf(attempt).reason).toBe('channel_account_not_found');
    }
    expect(await readComment(comment.publicId)).toMatchObject({
      is_hidden: false,
      deleted_at: null,
    });
  });

  it('answers 404 instagram_comment_not_found for a comment id this account does not have', async () => {
    const response = await request({
      method: 'POST',
      url: commentsPath(generatePublicId('instagramComment'), 'hide'),
    });
    expect(response.statusCode).toBe(404);
    expect(errorOf(response).reason).toBe('instagram_comment_not_found');
  });

  it("answers 404 instagram_comment_not_found for another organization's comment under the caller's own account, never calling Meta (BOLA)", async () => {
    const other = await createInstagramTeam();
    const otherInstagramUserId = metaId('17846');
    const { pick } = await connectInstagramAccountsThroughRoutes({
      app,
      token: other.ownerToken,
      accounts: [{ id: otherInstagramUserId, username: `other.${otherInstagramUserId.slice(-6)}` }],
    });
    const [picked] = pick.results as Array<{ channel_account: { id: string } | null }>;
    const [otherAccount] = await operatorQuery<Array<{ id: string; channel_account_id: string }>>`
      SELECT ia.id::text, ia.channel_account_id::text FROM app.instagram_accounts ia
      JOIN app.channel_accounts ca ON ca.id = ia.channel_account_id
      WHERE ca.public_id = ${picked?.channel_account?.id ?? ''}`;
    const otherContact = await insertContact({
      organizationId: other.organization.id,
      instagramAccountId: Number(otherAccount?.id),
      username: 'their.contact',
    });
    const theirs = await insertComment({
      organizationId: other.organization.id,
      accountId: Number(otherAccount?.channel_account_id),
      commentContactId: otherContact.id,
    });
    const hide = meta().post(/.*/).query(true).reply(200, { success: true });

    const response = await request({ method: 'POST', url: commentsPath(theirs.publicId, 'hide') });

    expect(response.statusCode).toBe(404);
    expect(errorOf(response).reason).toBe('instagram_comment_not_found');
    expect(hide.isDone()).toBe(false);
    expect(await readComment(theirs.publicId)).toMatchObject({
      is_hidden: false,
      deleted_at: null,
    });
  });

  it('is team-only: a personal organization reads 404 team_organization_required and writes 422', async () => {
    const personal = await createPersonalOrganizationWithInstagramCodes({
      permissionCodes: [
        APP_PERMISSIONS.INSTAGRAM_ACCOUNT_READ,
        APP_PERMISSIONS.INSTAGRAM_COMMENT_MANAGE,
      ],
    });
    const read = await request({ method: 'GET', url: commentsPath(), token: personal.token });
    expect(read.statusCode).toBe(404);
    expect(errorOf(read).reason).toBe('team_organization_required');
    const write = await request({
      method: 'POST',
      url: commentsPath(generatePublicId('instagramComment'), 'hide'),
      token: personal.token,
    });
    expect(write.statusCode).toBe(422);
  });
});

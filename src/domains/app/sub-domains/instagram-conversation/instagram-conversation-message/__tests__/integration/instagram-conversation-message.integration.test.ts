import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import nock from 'nock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { metaGraphCircuit } from '@/infrastructure/resilience/circuit-breaker.js';
import {
  META_GRAPH_BASE_URL,
  META_GRAPH_VERSION,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import { CONTACT_CHAT_WINDOW_MS } from '@/domains/app/sub-domains/contact/contact.constants.js';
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
  type InstagramTeamFixture,
  readStagedAuditRows,
  TEST_INSTAGRAM_LONG_LIVED_TOKEN,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import { connectInstagramAccountsThroughRoutes } from '@/domains/app/sub-domains/channel-connection/__tests__/factories/channel-connection.factory.js';
import { insertContact } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  type InstagramConversationFixtureRow,
  insertInstagramConversation,
  insertInstagramConversationMessage,
  readInstagramConversationRow,
} from '@/domains/app/sub-domains/instagram-conversation/__tests__/factories/instagram-conversation.factory.js';
import {
  insertSavedReply,
  readSavedReplyRow,
} from '@/domains/app/sub-domains/saved-reply/__tests__/factories/saved-reply.factory.js';

const CONVERSATIONS_PATH = testApiPath('/app/social/instagram/conversations');

/** The path of one conversation's action. */
function conversationPath(conversationPublicId: string, action: string): string {
  return `${CONVERSATIONS_PATH}/${conversationPublicId}/${action}`;
}

/** The Instagram conversation message as the routes answer it (2.B.6). */
interface MessageAnswer {
  id: string;
  sender_type: string;
  kind: string;
  text: string | null;
  sent_by: { member_id: string; name?: string | null } | null;
  send_status: string | null;
  failure_reason: string | null;
}

/** Meta's error body. */
function graphError(code: number, subcode?: number) {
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

let accountSequence = 0;

/**
 * Routes 163–166 of the team inbox (feat-instagram-inbox routes-final § 2.B, ROUTE row R8) over
 * HTTP with Meta mocked by nock: the thread and its filters; the team reply sent directly (saved
 * `sending` → `sent` with Meta's id, the conversation waiting on the contact and auto-assigned, the
 * audit entry), its window, its 503 saving `failed`, its 400s and the API-key 403; the reaction;
 * the typing indicator and its closed window; the Viewer's refused writes; another organization's
 * conversation (404, nothing written).
 */
describe('Instagram conversation message routes (thread, reply, reaction, typing)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let instagramUserId: string;
  let contactInstagramUserId: string;
  let conversation: InstagramConversationFixtureRow;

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
    accountSequence += 1;
    instagramUserId = `17845${`${Date.now()}${accountSequence}`.slice(-11).padStart(11, '0')}`;
    const { pick } = await connectInstagramAccountsThroughRoutes({
      app,
      token: team.ownerToken,
      accounts: [{ id: instagramUserId, username: `shop.${instagramUserId.slice(-6)}` }],
    });
    const [result] = pick.results as Array<{ channel_account: { id: string } | null }>;
    const [account] = await operatorQuery<Array<{ id: string; channel_account_id: string }>>`
      SELECT ia.id::text, ia.channel_account_id::text FROM app.instagram_accounts ia
      JOIN app.channel_accounts ca ON ca.id = ia.channel_account_id
      WHERE ca.public_id = ${result?.channel_account?.id ?? ''}`;
    contactInstagramUserId = `17846${`${Date.now()}${accountSequence}`.slice(-11).padStart(11, '0')}`;
    const contact = await insertContact({
      organizationId: team.organization.id,
      instagramAccountId: Number(account?.id),
      instagram_user_id: contactInstagramUserId,
      username: 'jane.doe',
      last_direct_message_received_at: new Date(),
    });
    conversation = await insertInstagramConversation({
      organizationId: team.organization.id,
      channelAccountId: Number(account?.channel_account_id),
      contactId: contact.id,
      state: 'waiting_on_us',
      unread_count: 1,
    });
  });

  afterEach(async () => {
    nock.cleanAll();
    await metaGraphCircuit.reset();
  });

  function dataOf<T>(response: InjectHttpResult): T {
    return (response.json() as { data: T }).data;
  }

  function errorOf(response: InjectHttpResult): {
    reason?: string;
    window_ends_at?: string | null;
    errors?: { field: string }[];
  } {
    return (response.json() as { error: Record<string, never> }).error;
  }

  function request({
    method,
    url,
    token = team.editorToken,
    payload,
    idempotencyKey,
  }: {
    method: 'GET' | 'POST';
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

  /** Meta's send for this account, answered once. */
  function metaSend(): nock.Interceptor {
    return nock(META_GRAPH_BASE_URL)
      .matchHeader('authorization', `Bearer ${TEST_INSTAGRAM_LONG_LIVED_TOKEN}`)
      .post(`/${META_GRAPH_VERSION}/${instagramUserId}/messages`)
      .query(true);
  }

  async function closeWindow(): Promise<void> {
    await operatorQuery`
      UPDATE app.contact_activities
      SET last_direct_message_received_at = ${new Date(Date.now() - CONTACT_CHAT_WINDOW_MS - 60_000)}
      WHERE contact_id = ${conversation.contact_id}`;
  }

  async function countMessages(): Promise<number> {
    const [row] = await operatorQuery<Array<{ value: number }>>`
      SELECT count(*)::int AS value FROM app.instagram_conversation_messages
      WHERE instagram_conversation_id = ${conversation.id}`;
    return row?.value ?? 0;
  }

  it('lists the thread newest first and filters by sender type (164)', async () => {
    await insertInstagramConversationMessage({
      conversation,
      sentAt: new Date(Date.now() - 60_000),
    });
    await insertInstagramConversationMessage({
      conversation,
      sentAt: new Date(),
      senderType: 'automation',
    });
    const thread = await request({
      method: 'GET',
      url: conversationPath(conversation.public_id, 'messages'),
      token: team.viewerToken,
    });
    expect(thread.statusCode).toBe(200);
    expect(dataOf<MessageAnswer[]>(thread).map((message) => message.sender_type)).toEqual([
      'automation',
      'contact',
    ]);
    const filtered = await request({
      method: 'GET',
      url: `${conversationPath(conversation.public_id, 'messages')}?sender_type=contact`,
      token: team.viewerToken,
    });
    expect(dataOf<MessageAnswer[]>(filtered)).toHaveLength(1);
  });

  it('sends a team reply directly: sent with Meta’s id, waiting on the contact, auto-assigned, audited (165)', async () => {
    const sent = metaSend().reply(200, {
      message_id: 'mid.team.1',
      recipient_id: contactInstagramUserId,
    });
    const response = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'messages'),
      payload: { text: 'Yes, we ship to Pune.' },
      idempotencyKey: randomUUID(),
    });
    expect(response.statusCode).toBe(200);
    expect(sent.isDone()).toBe(true);
    expect(dataOf<MessageAnswer>(response)).toMatchObject({
      sender_type: 'team_member',
      kind: 'text',
      text: 'Yes, we ship to Pune.',
      send_status: 'sent',
      failure_reason: null,
    });
    const [stored] = await operatorQuery<Array<{ meta_message_id: string | null }>>`
      SELECT meta_message_id FROM app.instagram_conversation_messages
      WHERE instagram_conversation_id = ${conversation.id}`;
    expect(stored?.meta_message_id).toBe('mid.team.1');
    const row = await readInstagramConversationRow(conversation.id);
    expect(row).toMatchObject({ state: 'waiting_on_contact', taken_by: 'team_member' });
    expect(row?.last_team_message_at).not.toBeNull();
    expect(row?.first_response_at).not.toBeNull();
    const audit = await readStagedAuditRows({
      organizationPublicId: team.organization.public_id,
      action: 'app.instagram_conversation.reply',
    });
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0]?.metadata)).not.toContain('Pune');
    // Another member reads the Editor's name on the reply — resolved past auth.users' FORCE RLS
    // (the pre-merge review; under `pnpm test:rls-role` a join answered null).
    const [editor] = await operatorQuery<
      Array<{ first_name: string | null; last_name: string | null }>
    >`SELECT first_name, last_name FROM auth.users WHERE id = ${team.editor.id}`;
    const thread = await request({
      method: 'GET',
      url: conversationPath(conversation.public_id, 'messages'),
      token: team.ownerToken,
    });
    const reply = dataOf<MessageAnswer[]>(thread).find((item) => item.sent_by !== null);
    expect(reply?.sent_by?.name).toBe(
      [editor?.first_name, editor?.last_name]
        .filter((part): part is string => typeof part === 'string' && part.length > 0)
        .join(' '),
    );
  });

  it('answers 409 instagram_conversation_window_closed with window_ends_at and saves nothing (165)', async () => {
    await closeWindow();
    const response = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'messages'),
      payload: { text: 'Hello again' },
      idempotencyKey: randomUUID(),
    });
    expect(response.statusCode).toBe(409);
    expect(errorOf(response).reason).toBe('instagram_conversation_window_closed');
    expect(errorOf(response).window_ends_at).toEqual(expect.any(String));
    expect(await countMessages()).toBe(0);
  });

  it('answers 503 instagram_unavailable when Meta is down and keeps the reply failed (165)', async () => {
    metaSend().reply(500, graphError(2));
    const response = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'messages'),
      payload: { text: 'Are you there?' },
      idempotencyKey: randomUUID(),
    });
    expect(response.statusCode).toBe(503);
    expect(errorOf(response).reason).toBe('instagram_unavailable');
    const [stored] = await operatorQuery<Array<{ send_status: string }>>`
      SELECT send_status FROM app.instagram_conversation_messages
      WHERE instagram_conversation_id = ${conversation.id}`;
    expect(stored?.send_status).toBe('failed');
  });

  it('records the routing fact when Meta refuses the reply with 100 / 2534037, the answer unchanged (165, fix-loose-ends R2)', async () => {
    metaSend().reply(400, graphError(100, 2_534_037));
    const response = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'messages'),
      payload: { text: 'Are you there?' },
      idempotencyKey: randomUUID(),
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(dataOf<{ send_status: string; failure_reason: string | null }>(response)).toMatchObject({
      send_status: 'failed',
    });
    const [account] = await operatorQuery<Array<{ routing_owned_elsewhere_at: Date | null }>>`
      SELECT ia.routing_owned_elsewhere_at FROM app.instagram_accounts ia
      WHERE ia.channel_account_id = ${conversation.channel_account_id}`;
    expect(account?.routing_owned_elsewhere_at).toBeInstanceOf(Date);
  });

  it('replays a repeat with the same key: one Meta call, one reply (165, idempotency)', async () => {
    const sent = metaSend().once().reply(200, { recipient_id: 'r', message_id: 'm_once' });
    const idempotencyKey = randomUUID();
    const url = conversationPath(conversation.public_id, 'messages');
    const first = await request({ method: 'POST', url, payload: { text: 'Hi' }, idempotencyKey });
    const repeat = await request({ method: 'POST', url, payload: { text: 'Hi' }, idempotencyKey });

    expect(first.statusCode).toBe(200);
    expect(repeat.statusCode).toBe(200);
    expect(repeat.headers['x-idempotency-replay']).toBe('true');
    expect(sent.isDone()).toBe(true);
    expect(await countMessages()).toBe(1);
  });

  it('answers a reply Meta may have taken (no answer) as a 200 saved failed no_answer, which the same key replays — never sent twice (165)', async () => {
    const sent = metaSend().once().reply(200, 'not json at all');
    const idempotencyKey = randomUUID();
    const url = conversationPath(conversation.public_id, 'messages');
    const first = await request({ method: 'POST', url, payload: { text: 'Hi' }, idempotencyKey });

    expect(first.statusCode).toBe(200);
    expect(dataOf<{ send_status: string; failure_reason: string | null }>(first)).toMatchObject({
      send_status: 'failed',
      failure_reason: 'no_answer',
    });
    const repeat = await request({ method: 'POST', url, payload: { text: 'Hi' }, idempotencyKey });
    expect(repeat.statusCode).toBe(200);
    expect(repeat.headers['x-idempotency-replay']).toBe('true');
    expect(sent.isDone()).toBe(true);
    expect(await countMessages()).toBe(1);
  });

  it('refuses an empty body, a too-long text, a missing key and a Viewer (165)', async () => {
    const url = conversationPath(conversation.public_id, 'messages');
    const empty = await request({ method: 'POST', url, payload: {}, idempotencyKey: randomUUID() });
    expect(empty.statusCode).toBe(400);
    const long = await request({
      method: 'POST',
      url,
      payload: { text: 'é'.repeat(600) },
      idempotencyKey: randomUUID(),
    });
    expect(long.statusCode).toBe(400);
    expect(errorOf(long).errors?.[0]?.field).toBe('text');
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
    expect(await countMessages()).toBe(0);
  });

  it('reacts to her message and answers 404 for a message without Meta’s id (166)', async () => {
    const withId = await insertInstagramConversationMessage({
      conversation,
      sentAt: new Date(),
      metaMessageId: 'mid.contact.1',
    });
    const withoutId = await insertInstagramConversationMessage({
      conversation,
      sentAt: new Date(),
    });
    const reacted = metaSend().reply(200, { recipient_id: contactInstagramUserId });
    const response = await request({
      method: 'POST',
      url: `${conversationPath(conversation.public_id, 'messages')}/${withId}/reactions`,
      payload: { emoji: 'love' },
    });
    expect(response.statusCode).toBe(200);
    expect(reacted.isDone()).toBe(true);
    const missing = await request({
      method: 'POST',
      url: `${conversationPath(conversation.public_id, 'messages')}/${withoutId}/reactions`,
      payload: { action: 'unreact' },
    });
    expect(missing.statusCode).toBe(404);
    expect(errorOf(missing).reason).toBe('instagram_conversation_message_not_found');
  });

  it('sends typing inside the window and answers 409 once it closed (163)', async () => {
    const typing = metaSend().reply(200, { recipient_id: contactInstagramUserId });
    const sent = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'typing'),
    });
    expect(sent.statusCode).toBe(200);
    expect(dataOf<{ is_sent: boolean }>(sent)).toEqual({ is_sent: true });
    expect(typing.isDone()).toBe(true);
    await closeWindow();
    const closed = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'typing'),
    });
    expect(closed.statusCode).toBe(409);
    expect(errorOf(closed).reason).toBe('instagram_conversation_window_closed');
  });

  it('sends a saved reply with its placeholders filled and counts its use (165, routes-final § 3 SR4, SR6)', async () => {
    const savedReply = await insertSavedReply({
      organizationId: team.organization.id,
      title: 'Thanks',
      text: 'Thanks {first_name}! (@{username})',
    });
    const sent = nock(META_GRAPH_BASE_URL)
      .post(
        `/${META_GRAPH_VERSION}/${instagramUserId}/messages`,
        (body: { message?: { text?: string } }) =>
          body.message?.text === 'Thanks jane.doe! (@jane.doe)',
      )
      .query(true)
      .reply(200, { message_id: 'mid.saved.1', recipient_id: contactInstagramUserId });
    const response = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'messages'),
      payload: { saved_reply_id: savedReply.public_id },
      idempotencyKey: randomUUID(),
    });
    expect(response.statusCode).toBe(200);
    expect(sent.isDone()).toBe(true);
    expect(dataOf<MessageAnswer>(response)).toMatchObject({
      text: 'Thanks jane.doe! (@jane.doe)',
      send_status: 'sent',
    });
    const used = await readSavedReplyRow(savedReply.public_id);
    expect(used?.use_count).toBe(1);
    expect(used?.last_used_at).not.toBeNull();
    expect(used?.updated_at.toISOString()).toBe(savedReply.updated_at.toISOString());
  });

  it("answers 404 saved_reply_not_found for another organization's saved reply and sends nothing (165)", async () => {
    const other = await createInstagramTeam();
    const foreign = await insertSavedReply({ organizationId: other.organization.id });
    const before = await countMessages();
    const response = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'messages'),
      payload: { saved_reply_id: foreign.public_id },
      idempotencyKey: randomUUID(),
    });
    expect(response.statusCode).toBe(404);
    expect(errorOf(response).reason).toBe('saved_reply_not_found');
    expect(await countMessages()).toBe(before);
    expect((await readSavedReplyRow(foreign.public_id))?.use_count).toBe(0);
  });

  it("answers 404 for another organization's conversation on every route and writes nothing", async () => {
    const other = await createInstagramTeam();
    const url = conversationPath(conversation.public_id, 'messages');
    const reads = await request({ method: 'GET', url, token: other.editorToken });
    expect(reads.statusCode).toBe(404);
    expect(errorOf(reads).reason).toBe('instagram_conversation_not_found');
    const reply = await request({
      method: 'POST',
      url,
      token: other.editorToken,
      payload: { text: 'Hi' },
      idempotencyKey: randomUUID(),
    });
    expect(reply.statusCode).toBe(404);
    const typing = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'typing'),
      token: other.editorToken,
    });
    expect(typing.statusCode).toBe(404);
    const messageId = await insertInstagramConversationMessage({
      conversation,
      sentAt: new Date(),
      metaMessageId: 'mid.contact.2',
    });
    const reaction = await request({
      method: 'POST',
      url: `${url}/${messageId}/reactions`,
      token: other.editorToken,
      payload: { emoji: 'love' },
    });
    expect(reaction.statusCode).toBe(404);
    expect(await countMessages()).toBe(1);
  });
});

import type { Queue } from 'bullmq';
import type { FastifyInstance } from 'fastify';
import nock from 'nock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { insertContact } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { readInstagramOutgoingMessages } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { injectAuthenticated } from '@/tests/helpers/test-http-inject.helper.js';
import {
  type FlowAccount,
  emptyFlowQueues,
  freeTheBox,
  mockInstagramSends,
  openFlowQueues,
  postAsMember,
  readBroadcast,
  readFlowAccount,
  workDatabaseTasks,
  workLaneTurn,
} from './instagram-broadcast-flow.helper.js';
import {
  type ConnectedInstagramTeam,
  JORDAN,
  connectInstagramTeam,
  deliverInstagramEvents,
  processInstagramEvents,
} from './instagram-retention-erasure.helper.js';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 120_000 });

const VIP = { op: 'and', items: [{ field: 'tags', match: 'any', values: ['vip'] }] };

/**
 * Flow — a tap on a broadcast's quick reply, replayed through the stack (fix-broadcast-quick-reply-replay
 * P1; F2's step 8 under bug-fix process v4 — `fix-broadcast-quick-reply-taps-2026-12-01-ucob` Q-D11,
 * AC-6): a broadcast with quick replies made and sent over routes 71 and 75 by the team's member,
 * sent by the app's real send core in the broadcast lane (Meta via nock); then her tap — Meta's
 * `message` event carrying the very `quick_reply.payload` our send put under each reply —
 * delivered signed to route 61 and taken in by the real intake over the app's own services, no
 * service replaced. The broadcast's numbers are read back from the database.
 */
describe('Flow — a broadcast quick-reply tap through the stack (F2 step 8)', () => {
  let app: FastifyInstance;
  let queues: Queue[];
  let team: ConnectedInstagramTeam;
  let account: FlowAccount;

  /**
   * A broadcast of one quick-replies message to Jordan (an open chat, tagged `vip`), sent over the
   * routes and the broadcast lane; answers its `brc_…`, its message's `igm_…` and the payload our
   * send put under her quick replies.
   */
  async function sendQuickReplyBroadcast(): Promise<{
    broadcastPublicId: string;
    messagePublicId: string;
    quickReplyPayload: string;
  }> {
    await insertContact({
      organizationId: team.organization.id,
      instagramAccountId: account.instagramAccountId,
      instagram_user_id: JORDAN.instagramUserId,
      tags: ['vip'],
      last_direct_message_received_at: new Date(Date.now() - 60_000),
    });
    const draft = await postAsMember<{ id: string }>({
      app,
      token: team.editorToken,
      path: '/app/broadcasts',
      payload: {
        channel_account_id: account.channelAccountPublicId,
        name: 'Diwali offer',
        messages: [
          {
            kind: 'quick_replies',
            wait_minutes: 0,
            text: 'Want the Diwali offer?',
            replies: ['Yes please', 'No thanks'],
          },
        ],
        conditions: VIP,
      },
    });
    await postAsMember({
      app,
      token: team.editorToken,
      path: `/app/broadcasts/${draft.id}/send`,
      payload: { mode: 'now' },
    });
    expect(await workDatabaseTasks({ app, queue: queues[0]! })).toContain('broadcast-audience');

    const { bodies } = mockInstagramSends();
    await freeTheBox({ account, lane: 'broadcast' });
    await workLaneTurn({ app, team, account, lane: 'broadcast' });
    expect(bodies).toHaveLength(1);
    const sent = bodies[0] as {
      message: { quick_replies: Array<{ title: string; payload: string }> };
    };
    expect(sent.message.quick_replies.map((reply) => reply.title)).toEqual([
      'Yes please',
      'No thanks',
    ]);
    const quickReplyPayload = sent.message.quick_replies[0]!.payload;

    const [message] = (await readInstagramOutgoingMessages(team.organization.id)).filter(
      (row) => row.lane === 'broadcast',
    );
    expect(message?.status).toBe('sent');
    expect(quickReplyPayload).toBe(`${draft.id}::${message!.public_id}`);
    return { broadcastPublicId: draft.id, messagePublicId: message!.public_id, quickReplyPayload };
  }

  /** Her tap on "Yes please" as Meta delivers it: a `message` with the quick reply's payload. */
  function quickReplyTap(payload: string): Record<string, unknown> {
    return {
      sender: { id: JORDAN.instagramUserId },
      timestamp: Date.now(),
      message: {
        mid: `m_quick_reply_${Date.now()}`,
        text: 'Yes please',
        quick_reply: { payload },
      },
    };
  }

  /** The account's stored `message` events of Jordan. */
  async function storedTaps() {
    return operatorQuery<Array<{ status: string; skip_reason: string | null }>>`
      SELECT status, skip_reason FROM app.instagram_webhook_events
      WHERE organization_id = ${team.organization.id} AND event_kind = 'message'
        AND contact_instagram_user_id = ${JORDAN.instagramUserId}`;
  }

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
  });

  afterEach(() => {
    nock.cleanAll();
  });

  it('her tap on "Yes please", delivered signed and taken in: the broadcast\'s taps 1, replies 0, her message `sent`, "Yes please" in the team inbox (AC-1–AC-3)', async () => {
    const { broadcastPublicId, messagePublicId, quickReplyPayload } =
      await sendQuickReplyBroadcast();
    // Meta's answer to the send was lost: the message stands `unknown` until her tap proves it (R44).
    await operatorQuery`
      UPDATE app.instagram_outgoing_messages SET status = 'unknown', sent_at = NULL
      WHERE public_id = ${messagePublicId}`;

    // The receiver answers 200 (the fixture throws on anything else) and stores one `message` event.
    expect(await readBroadcast(broadcastPublicId)).toMatchObject({ taps: 0, replies: 0 });
    await deliverInstagramEvents({ app, team, messaging: [quickReplyTap(quickReplyPayload)] });
    expect(await storedTaps()).toEqual([{ status: 'received', skip_reason: null }]);

    await processInstagramEvents({ app, team });

    expect(await storedTaps()).toEqual([{ status: 'processed', skip_reason: null }]);
    expect(await readBroadcast(broadcastPublicId)).toMatchObject({ taps: 1, replies: 0 });
    const tapped = (await readInstagramOutgoingMessages(team.organization.id)).find(
      (row) => row.public_id === messagePublicId,
    );
    expect(tapped?.status).toBe('sent');
    // Her messages in the team inbox: only her tap's text.
    const inbox = await operatorQuery<Array<{ text: string | null }>>`
      SELECT text FROM app.instagram_conversation_messages
      WHERE organization_id = ${team.organization.id} AND sender_type = 'contact'`;
    expect(inbox).toEqual([{ text: 'Yes please' }]);
  });

  it("with automations off: her tap is skipped `automation_disabled`, yet the broadcast's taps 1, replies 0 (AC-4, WH3)", async () => {
    const { broadcastPublicId, quickReplyPayload } = await sendQuickReplyBroadcast();
    const switchedOff = await injectAuthenticated(app, {
      method: 'PATCH',
      url: testApiPath(`/app/social/instagram/accounts/${account.channelAccountPublicId}/settings`),
      token: team.ownerToken,
      payload: { is_automation_enabled: false },
    });
    expect(switchedOff.statusCode).toBe(200);

    expect(await readBroadcast(broadcastPublicId)).toMatchObject({ taps: 0, replies: 0 });
    await deliverInstagramEvents({ app, team, messaging: [quickReplyTap(quickReplyPayload)] });
    await processInstagramEvents({ app, team });

    expect(await storedTaps()).toEqual([{ status: 'skipped', skip_reason: 'automation_disabled' }]);
    expect(await readBroadcast(broadcastPublicId)).toMatchObject({ taps: 1, replies: 0 });
  });
});

import { Queue } from 'bullmq';
import type { FastifyInstance } from 'fastify';
import nock from 'nock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getBullMQConnectionOptions,
  getBullMQKeyPrefix,
} from '@/infrastructure/queue/connection.js';
import { metaGraphCircuit } from '@/infrastructure/resilience/circuit-breaker.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { RecordingSendingPort } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/recording-sending-port.factory.js';
import { nextInstagramObjectId } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import { INSTAGRAM_WEBHOOK_QUEUE_NAME } from '@/domains/app/sub-domains/instagram-webhook/queues/instagram-webhook.queue.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { injectAuthenticated } from '@/tests/helpers/test-http-inject.helper.js';
import {
  type ConnectedInstagramTeam,
  JORDAN,
  connectInstagramTeam,
  contactOf,
  deliverInstagramEvents,
  mockInstagramConversation,
  processInstagramEvents,
} from './instagram-retention-erasure.helper.js';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 120_000 });

const CONVERSATIONS_PATH = testApiPath('/app/social/instagram/conversations');

/** Jordan's text as Meta delivers it (`messaging[]`), at a fixed time. */
function textItem({ mid, text, at }: { mid: string; text: string; at: number }) {
  return { sender: { id: JORDAN.instagramUserId }, timestamp: at, message: { mid, text } };
}

/** Jordan's ❤️ on one of her own messages, as Meta delivers a reaction (`messaging[]`). */
function reactionItem({ targetMid, at }: { targetMid: string; at: number }) {
  return {
    sender: { id: JORDAN.instagramUserId },
    timestamp: at,
    reaction: { mid: targetMid, action: 'react', reaction: 'love', emoji: '❤' },
  };
}

/**
 * Flow — mark read up to a message, with her reaction after it, replayed through the stack
 * (fix-mark-read-reactions-replay R1; step 8 under bug-fix process v4 of
 * `fix-mark-read-reactions-2026-12-07-mvcw`, AC-5): Jordan's text M, her text T and her reaction to
 * T are delivered signed to route 61 and taken in by the real intake over the app's own services;
 * then a team member marks the conversation read up to M over route 162. The reaction never counts
 * as unread — neither at the intake nor in route 162's recount — and the stored number is read back
 * from the database.
 */
describe('Flow — mark read up to a message, her reaction after it (fix-mark-read-reactions step 8)', () => {
  let app: FastifyInstance;
  let processingQueue: Queue;
  let team: ConnectedInstagramTeam;

  beforeAll(async () => {
    ({ app } = await createTestApp());
    app.appDomain.channelSendingPorts.instagram = new RecordingSendingPort();
    processingQueue = new Queue(INSTAGRAM_WEBHOOK_QUEUE_NAME, {
      connection: getBullMQConnectionOptions(),
      prefix: getBullMQKeyPrefix(),
    });
  });

  afterAll(async () => {
    await processingQueue.obliterate({ force: true });
    await processingQueue.close();
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    team = await connectInstagramTeam(app);
    mockInstagramConversation({ instagramAppUserId: team.profile.id, people: [JORDAN] });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    nock.cleanAll();
    await metaGraphCircuit.reset();
  });

  /** The conversation row of Jordan's contact, as stored. */
  async function readConversation(): Promise<{ public_id: string; unread_count: number }> {
    const contact = await contactOf({ team, person: JORDAN });
    const rows = await operatorQuery<Array<{ public_id: string; unread_count: number }>>`
      SELECT public_id, unread_count FROM app.instagram_conversations
      WHERE organization_id = ${team.organization.id} AND contact_id = ${contact.id}`;
    const row = rows[0];
    if (row === undefined) throw new Error('the intake stored no conversation');
    return row;
  }

  it('her text M, her text T and her ❤️ on T, delivered signed and taken in: unread 2; read up to M answers 1 and stores 1 (AR-1, AR-2)', async () => {
    const start = Date.now() - 60_000;
    const messageMid = `m_${nextInstagramObjectId()}`;
    const textMid = `m_${nextInstagramObjectId()}`;
    for (const item of [
      textItem({ mid: messageMid, text: 'hi there', at: start }),
      textItem({ mid: textMid, text: 'are you open today?', at: start + 10_000 }),
      reactionItem({ targetMid: textMid, at: start + 20_000 }),
    ]) {
      await deliverInstagramEvents({ app, team, messaging: [item] });
      await processInstagramEvents({ app, team });
    }

    const stored = await readConversation();
    const messages = await operatorQuery<
      Array<{ public_id: string; kind: string; meta_message_id: string | null }>
    >`
      SELECT m.public_id, m.kind, m.meta_message_id
      FROM app.instagram_conversation_messages m
      JOIN app.instagram_conversations c ON c.id = m.instagram_conversation_id
      WHERE c.public_id = ${stored.public_id}
      ORDER BY m.sent_at, m.id`;
    expect(messages.map((message) => message.kind)).toEqual(['text', 'text', 'reaction']);
    expect(stored.unread_count).toBe(2);

    const messageM = messages.find((message) => message.meta_message_id === messageMid);
    if (messageM === undefined) throw new Error('message M was not stored');
    const read = await injectAuthenticated(app, {
      method: 'POST',
      url: `${CONVERSATIONS_PATH}/${stored.public_id}/read`,
      token: team.viewerToken,
      payload: { up_to_message_id: messageM.public_id },
    });
    expect(read.statusCode).toBe(200);
    expect((read.json() as { data: { unread_count: number } }).data.unread_count).toBe(1);
    expect((await readConversation()).unread_count).toBe(1);
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  InstagramConversationMessageService,
  type InstagramConversationMessageServiceDependencies,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.service.js';
import type { InstagramConversationMessageSentContent } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.schema.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * A4 R7 (routes-final § 3 IX1, IX2, IX5 — IXC2, IXC3): the sender's result save writes what an
 * automation or broadcast sent beyond the text to `sent_content`, and the intake keeps a tap's raw
 * payload in `tap_payload`.
 */
describe('InstagramConversationMessageService — sent content and tap payloads (database)', () => {
  let organizationId: number;
  let channelAccountId: number;
  let contactId: number;
  const handle = () => getOperatorDatabase() as unknown as WorkerDatabaseHandle;
  const service = new InstagramConversationMessageService(
    {} as InstagramConversationMessageServiceDependencies,
  );

  async function storedByMetaId(metaMessageId: string) {
    const rows = await operatorQuery<
      Array<{
        kind: string;
        sent_content: InstagramConversationMessageSentContent | null;
        tap_payload: string | null;
      }>
    >`SELECT kind, sent_content, tap_payload FROM app.instagram_conversation_messages
      WHERE organization_id = ${organizationId} AND meta_message_id = ${metaMessageId}`;
    return rows[0];
  }

  function recordSent({
    metaMessageId,
    sentContent,
  }: {
    metaMessageId: string;
    sentContent: InstagramConversationMessageSentContent | null;
  }) {
    return service.recordSentMessage({
      databaseHandle: handle(),
      organizationId,
      channelAccountId,
      contactId,
      senderType: 'broadcast',
      kind: 'text',
      text: 'Pick one',
      uploadPublicId: null,
      sentContent,
      metaMessageId,
      automationId: null,
      automationRunId: null,
      broadcastId: null,
      instagramOutgoingMessageId: 1,
      sentAt: new Date(),
    });
  }

  beforeEach(async () => {
    await cleanupDatabase();
    const owner = await createTestUser();
    const organization = await createTestOrganization({ ownerUserId: owner.id });
    organizationId = organization.id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    contactId = (await insertContact({ organizationId, instagramAccountId: account.id })).id;
  });

  it('writes the composed buttons, quick replies and cards to sent_content (IX1, IX2)', async () => {
    const sentContent: InstagramConversationMessageSentContent = {
      version_number: 2,
      buttons: [{ title: 'Shop', kind: 'url', url: 'https://shop.example/a' }],
      quick_replies: [{ title: 'Yes' }, { title: 'No' }],
      cards: [
        {
          title: 'Card',
          url: 'https://shop.example/card',
          buttons: [{ title: 'See', kind: 'url', url: 'https://shop.example/card' }],
        },
      ],
    };
    await recordSent({ metaMessageId: 'm_sent_content', sentContent });
    expect((await storedByMetaId('m_sent_content'))?.sent_content).toEqual(sentContent);
  });

  it('keeps sent_content null for a text-only send, and drops one past the 16 KB check', async () => {
    await recordSent({ metaMessageId: 'm_text_only', sentContent: null });
    expect((await storedByMetaId('m_text_only'))?.sent_content).toBeNull();
    await recordSent({
      metaMessageId: 'm_too_large',
      sentContent: {
        version_number: 1,
        buttons: Array.from({ length: 20 }, () => ({
          title: 'Shop',
          kind: 'url' as const,
          url: `https://shop.example/${'y'.repeat(900)}`,
        })),
      },
    });
    // The result save never fails on it: the message is written, without its content.
    const stored = await storedByMetaId('m_too_large');
    expect(stored).toBeDefined();
    expect(stored?.sent_content).toBeNull();
  });

  it('keeps a button tap’s and a quick-reply tap’s payload (IX5)', async () => {
    const record = ({
      metaMessageId,
      kind,
      tapPayload,
    }: {
      metaMessageId: string;
      kind: 'button_tap' | 'text';
      tapPayload: string | null;
    }) =>
      service.recordInboundMessage({
        databaseHandle: handle(),
        organizationId,
        channelAccountId,
        contactId,
        message: {
          metaMessageId,
          kind,
          text: 'Yes',
          attachments: [],
          replyToMetaMessageId: null,
          reaction: null,
          tapPayload,
        },
        sentAt: new Date(),
      });
    await record({
      metaMessageId: 'm_button_tap',
      kind: 'button_tap',
      tapPayload: 'aut_k7x9m2pqr4w8n1v3a1b2c::run_m3n5p7q9r2s4t6v8w1x3y',
    });
    await record({
      metaMessageId: 'm_quick_reply',
      kind: 'text',
      tapPayload: 'brc_k7x9m2pqr4w8n1v3a1b2c::igm_m3n5p7q9r2s4t6v8w1x3y',
    });
    await record({ metaMessageId: 'm_plain', kind: 'text', tapPayload: null });
    expect(await storedByMetaId('m_button_tap')).toMatchObject({
      kind: 'button_tap',
      tap_payload: 'aut_k7x9m2pqr4w8n1v3a1b2c::run_m3n5p7q9r2s4t6v8w1x3y',
    });
    expect(await storedByMetaId('m_quick_reply')).toMatchObject({
      kind: 'text',
      tap_payload: 'brc_k7x9m2pqr4w8n1v3a1b2c::igm_m3n5p7q9r2s4t6v8w1x3y',
    });
    expect((await storedByMetaId('m_plain'))?.tap_payload).toBeNull();
  });
});

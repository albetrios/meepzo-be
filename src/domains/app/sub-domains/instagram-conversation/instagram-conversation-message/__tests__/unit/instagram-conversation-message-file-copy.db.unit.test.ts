import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import {
  InstagramConversationMessageService,
  type InstagramConversationMessageServiceDependencies,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.service.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/** A file attachment as the intake stores it before the copy (WC-6). */
function metaFile(url: string, upload_id: string | null = null) {
  return {
    type: 'image',
    upload_id,
    meta_url: url,
    meta_url_expires_at: new Date(Date.now() + 60 * 60_000).toISOString(),
  };
}

/**
 * The inbound file copy (feat-instagram-inbox WC-6, ROUTE row R11, AC-2.7) against the database:
 * her DM's files copied from Meta's link into our storage and the message pointed at the copy;
 * a file already copied, a refused download and an unsent message.
 */
describe('InstagramConversationMessageService.copyInboundFiles (database)', () => {
  let organizationId: number;
  let organizationPublicId: string;
  let channelAccountId: number;
  let contactId: number;
  let conversationId: number;
  const stored: Array<{ contentType: string; size: number }> = [];
  const download = vi.fn();

  function service() {
    return new InstagramConversationMessageService({
      organizationService: {
        requireOrganizationByPublicId: async () => ({ id: organizationId }),
      },
      downloadInboundFile: download,
      inboundFilePort: {
        storeInboundMessageFile: async ({
          contentType,
          body,
        }: {
          contentType: string;
          body: Buffer;
        }) => {
          stored.push({ contentType, size: body.length });
          return { kind: 'stored', uploadPublicId: generatePublicId('upload') };
        },
        createInboundMessageFileReadUrls: async () => new Map(),
        deleteInboundMessageFiles: async () => undefined,
      },
    } as unknown as InstagramConversationMessageServiceDependencies);
  }

  async function insertMessage({
    attachments,
    isUnsent = false,
  }: {
    attachments: unknown[];
    isUnsent?: boolean;
  }): Promise<{ publicId: string; sentAt: Date }> {
    const publicId = generatePublicId('instagramConversationMessage');
    const rows = await operatorQuery<Array<{ sent_at: Date }>>`
      INSERT INTO app.instagram_conversation_messages (public_id, organization_id,
        instagram_conversation_id, channel_account_id, contact_id, sender_type, kind, text,
        attachments, is_unsent, sent_at)
      VALUES (${publicId}, ${organizationId}, ${conversationId}, ${channelAccountId}, ${contactId},
        'contact', 'image', NULL, ${JSON.stringify(attachments)}::jsonb, ${isUnsent}, now())
      RETURNING sent_at`;
    return { publicId, sentAt: new Date(rows[0]?.sent_at ?? Date.now()) };
  }

  async function attachmentsOf(publicId: string) {
    const rows = await operatorQuery<Array<{ attachments: Array<{ upload_id: string | null }> }>>`
      SELECT attachments FROM app.instagram_conversation_messages WHERE public_id = ${publicId}`;
    return rows[0]?.attachments ?? [];
  }

  function copy(message: { publicId: string; sentAt: Date }) {
    return service().copyInboundFiles({
      scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
      messagePublicId: message.publicId,
      sentAt: message.sentAt,
      runInDatabaseSlot: (callback) => callback(),
    });
  }

  beforeEach(async () => {
    await cleanupDatabase();
    stored.length = 0;
    download.mockReset();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    organizationId = organization.id;
    organizationPublicId = organization.public_id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    contactId = (await insertContact({ organizationId, instagramAccountId: account.id })).id;
    const rows = await operatorQuery<Array<{ id: string }>>`
      INSERT INTO app.instagram_conversations (public_id, organization_id, channel_account_id,
        contact_id, last_message_at, last_message_sender_type)
      VALUES (${generatePublicId('instagramConversation')}, ${organizationId}, ${channelAccountId},
        ${contactId}, now(), 'contact')
      RETURNING id::text`;
    conversationId = Number(rows[0]?.id);
  });

  it('copies her file into our storage and points the message at the copy; a copied one is left alone', async () => {
    download.mockResolvedValue({
      kind: 'downloaded',
      contentType: 'image/jpeg',
      body: Buffer.from([0xff, 0xd8, 0xff, 0x00]),
    });
    const message = await insertMessage({
      attachments: [
        metaFile('https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1'),
        metaFile('https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=2', 'upl_kept'),
      ],
    });

    await expect(copy(message)).resolves.toBe('copied');

    expect(download).toHaveBeenCalledTimes(1);
    expect(stored).toEqual([{ contentType: 'image/jpeg', size: 4 }]);
    const [copied, kept] = await attachmentsOf(message.publicId);
    expect(copied?.upload_id).toMatch(/^upl_/);
    expect(copied?.upload_id).not.toBe('upl_kept');
    expect(kept?.upload_id).toBe('upl_kept');
  });

  it('answers partial when the download is refused, keeps Meta’s link and records the refusal', async () => {
    download.mockResolvedValue({ kind: 'refused', reason: 'host' });
    const message = await insertMessage({
      attachments: [metaFile('https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=3')],
    });

    await expect(copy(message)).resolves.toBe('partial');

    expect(stored).toEqual([]);
    const [refused] = await attachmentsOf(message.publicId);
    expect(refused?.upload_id).toBeNull();
    // Refused for good: recorded, so the upkeep's late-copy sweep never downloads it again.
    expect((refused as { copy_refused_at?: string | null } | undefined)?.copy_refused_at).toEqual(
      expect.any(String),
    );
  });

  it('copies nothing of an unsent message', async () => {
    const message = await insertMessage({
      attachments: [metaFile('https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=4')],
      isUnsent: true,
    });

    await expect(copy(message)).resolves.toBe('skipped');

    expect(download).not.toHaveBeenCalled();
    expect(stored).toEqual([]);
  });
});

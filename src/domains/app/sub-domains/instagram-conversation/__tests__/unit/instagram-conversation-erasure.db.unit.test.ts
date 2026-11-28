import { beforeEach, describe, expect, it } from 'vitest';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { UploadRepository } from '@/domains/upload/upload.repository.js';
import { uploads } from '@/domains/upload/upload.schema.js';
import { UPLOAD_PURPOSE_CONFIG, UPLOAD_PURPOSES } from '@/domains/upload/upload.constants.js';
import { instagram_conversation_messages } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.schema.js';
import { InstagramConversationErasureService } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-erasure.service.js';
import {
  type InstagramConversationFixtureRow,
  insertInstagramConversation,
} from '@/domains/app/sub-domains/instagram-conversation/__tests__/factories/instagram-conversation.factory.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/**
 * The team inbox's erase (feat-instagram-inbox CV11, I-D6, ROUTE row R13) against the database: a
 * contact's conversation and an account's conversations go with their messages, and only the copied
 * DM files (`instagram-inbound-media`) of the contact's own messages are tombstoned — an automation's
 * `message-media` file stays.
 */
describe('InstagramConversationErasureService (database)', () => {
  let organizationId: number;
  let organizationPublicId: string;
  let channelAccountId: number;
  let instagramAccountId: number;

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    organizationId = organization.id;
    organizationPublicId = organization.public_id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    instagramAccountId = account.id;
  });

  /** One upload of the organization under a purpose's key prefix; answers its public id. */
  async function insertUpload(purposeKeyPrefix: string): Promise<string> {
    const publicId = generatePublicId('upload');
    await getOperatorDatabase()
      .insert(uploads)
      .values({
        public_id: publicId,
        user_id: null,
        organization_id: organizationId,
        file_name: 'photo.jpg',
        file_key: `${purposeKeyPrefix}/${organizationPublicId}/${publicId}.jpg`,
        mime_type: 'image/jpeg',
        file_size: 1024,
        storage_provider: 's3',
        bucket: 'test-bucket',
        status: 'UPLOADED',
        metadata: {},
        uploaded_at: new Date(),
      });
    return publicId;
  }

  /** One message carrying a file of `uploadPublicId`. */
  async function insertFileMessage({
    conversation,
    senderType,
    uploadPublicId,
  }: {
    conversation: InstagramConversationFixtureRow;
    senderType: 'contact' | 'automation';
    uploadPublicId: string;
  }): Promise<void> {
    await getOperatorDatabase()
      .insert(instagram_conversation_messages)
      .values({
        public_id: generatePublicId('instagramConversationMessage'),
        organization_id: conversation.organization_id,
        instagram_conversation_id: conversation.id,
        channel_account_id: conversation.channel_account_id,
        contact_id: conversation.contact_id,
        sender_type: senderType,
        kind: 'image',
        attachments: [
          { type: 'image', upload_id: uploadPublicId, meta_url: null, meta_url_expires_at: null },
        ],
        sent_at: new Date(),
      });
  }

  async function conversationWithFiles() {
    const contact = await insertContact({ organizationId, instagramAccountId });
    const conversation = await insertInstagramConversation({
      organizationId,
      channelAccountId,
      contactId: contact.id,
    });
    const copied = await insertUpload(
      UPLOAD_PURPOSE_CONFIG[UPLOAD_PURPOSES.INSTAGRAM_INBOUND_MEDIA].keyPrefix,
    );
    const teamFile = await insertUpload(
      UPLOAD_PURPOSE_CONFIG[UPLOAD_PURPOSES.MESSAGE_MEDIA].keyPrefix,
    );
    await insertFileMessage({ conversation, senderType: 'contact', uploadPublicId: copied });
    await insertFileMessage({ conversation, senderType: 'automation', uploadPublicId: teamFile });
    return { contact, conversation, copied, teamFile };
  }

  /** The erase as production wires it: the upload repository's tombstone, in one unit of work. */
  function eraseInUnit(
    erase: (service: InstagramConversationErasureService) => Promise<unknown>,
  ): Promise<unknown> {
    return withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId }),
      callback: () =>
        erase(
          new InstagramConversationErasureService((input) =>
            new UploadRepository().softDeleteOrganizationFilesByPublicIds({
              organizationId: input.organizationInternalId,
              publicIds: input.uploadPublicIds,
              keyPrefix: UPLOAD_PURPOSE_CONFIG[UPLOAD_PURPOSES.INSTAGRAM_INBOUND_MEDIA].keyPrefix,
            }),
          ),
        ),
    });
  }

  async function uploadDeletedAt(publicId: string): Promise<string | null> {
    const rows = await operatorQuery<Array<{ deleted_at: string | null }>>`
      SELECT deleted_at::text FROM upload.uploads WHERE public_id = ${publicId}`;
    return rows[0]?.deleted_at ?? null;
  }

  async function conversationCount(): Promise<number> {
    const rows = await operatorQuery<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM app.instagram_conversations
      WHERE organization_id = ${organizationId}`;
    return rows[0]?.count ?? 0;
  }

  async function messageCount(): Promise<number> {
    const rows = await operatorQuery<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM app.instagram_conversation_messages
      WHERE organization_id = ${organizationId}`;
    return rows[0]?.count ?? 0;
  }

  it("erases a contact's conversation and messages, and tombstones only her copied files (AC-6.1)", async () => {
    const { contact, copied, teamFile } = await conversationWithFiles();
    await eraseInUnit((service) =>
      service.eraseContactConversation({
        organizationId,
        contactId: contact.id,
        instagramUserId: '17841400000000001',
      }),
    );
    expect(await conversationCount()).toBe(0);
    expect(await messageCount()).toBe(0);
    expect(await uploadDeletedAt(copied)).not.toBeNull();
    expect(await uploadDeletedAt(teamFile)).toBeNull();
  });

  it("erases every conversation of an account (Meta's data deletion, I-D6)", async () => {
    const first = await conversationWithFiles();
    const second = await conversationWithFiles();
    const deleted = await eraseInUnit((service) =>
      service.eraseChannelAccountConversations({ organizationId, channelAccountId }),
    );
    expect(deleted).toBe(2);
    expect(await conversationCount()).toBe(0);
    expect(await uploadDeletedAt(first.copied)).not.toBeNull();
    expect(await uploadDeletedAt(second.copied)).not.toBeNull();
    expect(await uploadDeletedAt(second.teamFile)).toBeNull();
  });
});

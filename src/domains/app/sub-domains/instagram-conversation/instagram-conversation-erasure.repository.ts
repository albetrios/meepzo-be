import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  type RequestScopedPostgresDatabase,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import { instagram_conversation_messages } from './instagram-conversation-message/instagram-conversation-message.schema.js';
import { instagram_conversations } from './instagram-conversation.schema.js';

/**
 * Whose messages carry the copies of Meta's files (WC-6): the contact's own messages and the
 * account's Instagram-app echoes — never a team member's, an automation's or a broadcast's upload.
 */
const COPIED_FILE_SENDER_TYPES = ['contact', 'instagram_app'] as const;

/**
 * The team inbox's erase (feat-instagram-inbox CV11, K3, ROUTE row R13): the copied files a
 * conversation's messages hold, and every conversation of an account.
 *
 * @remarks
 * - **Algorithm:** the file read unnests each message's `attachments` and keeps the `upload_id`s of
 *   the contact's and the Instagram app's messages; the account delete removes the conversations,
 *   their messages and notes going with them by their `ON DELETE CASCADE` keys.
 * - **Failure modes:** database errors propagate (the erase rolls back).
 * - **Side effects:** the delete removes rows; the read none.
 * - **Notes:** runs inside the erase's unit of work; no message text is read (K2).
 */
export class InstagramConversationErasureRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /** The copied files' upload public ids of a contact's conversation, or of an account's. */
  async listCopiedUploadPublicIds({
    organizationId,
    by,
  }: {
    organizationId: number;
    by: { contactId: number } | { channelAccountId: number };
  }): Promise<string[]> {
    // Through her (or the account's) conversations: each message part's conversation index serves
    // the read — no message index starts with the contact or the account (the review's fix).
    const conversationIds = this.db()
      .select({ id: instagram_conversations.id })
      .from(instagram_conversations)
      .where(
        and(
          eq(instagram_conversations.organization_id, organizationId),
          'contactId' in by
            ? eq(instagram_conversations.contact_id, by.contactId)
            : eq(instagram_conversations.channel_account_id, by.channelAccountId),
        ),
      );
    const owner = inArray(
      instagram_conversation_messages.instagram_conversation_id,
      conversationIds,
    );
    const uploadPublicId = sql<
      string | null
    >`jsonb_array_elements(${instagram_conversation_messages.attachments}) ->> 'upload_id'`;
    const rows = await this.db()
      .select({ upload_public_id: uploadPublicId })
      .from(instagram_conversation_messages)
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          owner,
          inArray(instagram_conversation_messages.sender_type, [...COPIED_FILE_SENDER_TYPES]),
          sql`jsonb_array_length(${instagram_conversation_messages.attachments}) > 0`,
        ),
      );
    return [
      ...new Set(
        rows
          .map((row) => row.upload_public_id)
          .filter((value): value is string => typeof value === 'string' && value !== ''),
      ),
    ];
  }

  /** Deletes every conversation of the account; answers how many. */
  async deleteForChannelAccount({
    organizationId,
    channelAccountId,
  }: {
    organizationId: number;
    channelAccountId: number;
  }): Promise<number> {
    const rows = await this.db()
      .delete(instagram_conversations)
      .where(
        and(
          eq(instagram_conversations.organization_id, organizationId),
          eq(instagram_conversations.channel_account_id, channelAccountId),
        ),
      )
      .returning({ id: instagram_conversations.id });
    return rows.length;
  }

  /** Deletes her conversation (the contact erase); answers how many (0 or 1). */
  async deleteForContact({
    organizationId,
    contactId,
  }: {
    organizationId: number;
    contactId: number;
  }): Promise<number> {
    const rows = await this.db()
      .delete(instagram_conversations)
      .where(
        and(
          eq(instagram_conversations.organization_id, organizationId),
          eq(instagram_conversations.contact_id, contactId),
        ),
      )
      .returning({ id: instagram_conversations.id });
    return rows.length;
  }
}

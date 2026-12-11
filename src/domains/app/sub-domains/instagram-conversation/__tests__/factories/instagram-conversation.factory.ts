import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { instagram_conversations } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.schema.js';
import { instagram_conversation_messages } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.schema.js';

/** One `app.instagram_conversations` row as the fixtures write it. */
export type InstagramConversationFixtureRow = typeof instagram_conversations.$inferSelect;

/**
 * Inserts one conversation for a contact through the operator (feat-instagram-inbox R7): open,
 * nobody holding it, its newest message from the contact now; every column may be overridden.
 */
export async function insertInstagramConversation({
  organizationId,
  channelAccountId,
  contactId,
  ...overrides
}: {
  organizationId: number;
  channelAccountId: number;
  contactId: number;
} & Partial<
  typeof instagram_conversations.$inferInsert
>): Promise<InstagramConversationFixtureRow> {
  const [row] = await getOperatorDatabase()
    .insert(instagram_conversations)
    .values({
      public_id: generatePublicId('instagramConversation'),
      organization_id: organizationId,
      channel_account_id: channelAccountId,
      contact_id: contactId,
      last_message_at: new Date(),
      last_message_sender_type: 'contact',
      ...overrides,
    })
    .returning();
  if (row === undefined) throw new Error('conversation fixture insert returned no row');
  return row;
}

/** Inserts one message of a conversation through the operator; answers its public id. */
export async function insertInstagramConversationMessage({
  conversation,
  sentAt,
  senderType = 'contact',
  metaMessageId = null,
  kind = 'text',
  overrides = {},
}: {
  conversation: InstagramConversationFixtureRow;
  sentAt: Date;
  senderType?: 'contact' | 'automation';
  /** Meta's `mid` (route 166 reacts only to a message that has one). */
  metaMessageId?: string | null;
  /** The message kind: `text` (default) or `reaction` — a ❤️ on an earlier message, no text. */
  kind?: 'text' | 'reaction';
  /**
   * Any other column (A4 R7, R8): `sent_content`, `tap_payload`, a `button_tap` kind, a failed team
   * reply's `sender_type`, `send_status`, `failure_reason`, `sent_by_membership_id`.
   */
  overrides?: Partial<typeof instagram_conversation_messages.$inferInsert>;
}): Promise<string> {
  const publicId = generatePublicId('instagramConversationMessage');
  const isReaction = kind === 'reaction';
  await getOperatorDatabase()
    .insert(instagram_conversation_messages)
    .values({
      public_id: publicId,
      organization_id: conversation.organization_id,
      instagram_conversation_id: conversation.id,
      channel_account_id: conversation.channel_account_id,
      contact_id: conversation.contact_id,
      sender_type: senderType,
      kind,
      text: isReaction ? null : 'Hello',
      reaction: isReaction ? { emoji: 'love', target_meta_message_id: 'm_target' } : null,
      meta_message_id: metaMessageId,
      sent_at: sentAt,
      ...overrides,
    });
  return publicId;
}

/** The `mem_…` id and internal id of a user's membership of an organization. */
export async function readMembership({
  organizationId,
  userId,
}: {
  organizationId: number;
  userId: number;
}): Promise<{ id: number; public_id: string }> {
  const rows = await operatorQuery<Array<{ id: string; public_id: string }>>`
    SELECT id::text, public_id FROM tenancy.memberships
    WHERE organization_id = ${organizationId} AND user_id = ${userId}`;
  const row = rows[0];
  if (row === undefined) throw new Error('membership fixture read returned no row');
  return { id: Number(row.id), public_id: row.public_id };
}

/** A conversation row read back as the operator. */
export async function readInstagramConversationRow(
  conversationId: number,
): Promise<InstagramConversationFixtureRow | undefined> {
  const rows = await operatorQuery<InstagramConversationFixtureRow[]>`
    SELECT * FROM app.instagram_conversations WHERE id = ${conversationId}`;
  return rows[0];
}

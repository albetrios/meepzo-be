import { beforeEach, describe, expect, it } from 'vitest';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { getPostgresConstraintName } from '@/shared/utils/infrastructure/postgres-error.util.js';
import { instagram_conversations } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.schema.js';
import { instagram_conversation_messages } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.schema.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import {
  INSTAGRAM_CONVERSATION_MESSAGE_SENT_CONTENT_MAX_BYTES,
  INSTAGRAM_CONVERSATION_MESSAGE_TAP_PAYLOAD_MAX_LENGTH,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.constants.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/** The constraint a refused statement named, or `null` when it was not refused. */
async function constraintRefusing(statement: () => Promise<unknown>): Promise<string | null> {
  try {
    await statement();
    return null;
  } catch (error) {
    return getPostgresConstraintName(error) ?? 'unknown';
  }
}

/**
 * `app.instagram_conversation_messages` (feat-instagram-inbox routes-final § 2.B.3, ROUTE row R3) against
 * the database: a message lands in its month part, once per Meta message id, the sender / kind lists, a
 * send status and a member exactly for team replies, the file cap, and the conversation cascade; what we
 * sent (`sent_content`, a JSON object of at most 16 KB) and a tap's payload (`tap_payload`, at most 1000
 * characters) — feat-notifications-links-tags-and-inbox ROUTE row R6 (IXC1).
 */
describe('app.instagram_conversation_messages (database)', () => {
  let organizationId: number;
  let channelAccountId: number;
  let contactId: number;
  let conversationId: number;

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    organizationId = organization.id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    contactId = (await insertContact({ organizationId, instagramAccountId: account.id })).id;
    const [conversation] = await getOperatorDatabase()
      .insert(instagram_conversations)
      .values({
        public_id: generatePublicId('instagramConversation'),
        organization_id: organizationId,
        channel_account_id: channelAccountId,
        contact_id: contactId,
        last_message_at: new Date(),
        last_message_sender_type: 'contact',
      })
      .returning();
    conversationId = conversation!.id;
  });

  function insertMessage(
    values: Partial<typeof instagram_conversation_messages.$inferInsert> = {},
  ) {
    return getOperatorDatabase()
      .insert(instagram_conversation_messages)
      .values({
        public_id: generatePublicId('instagramConversationMessage'),
        organization_id: organizationId,
        instagram_conversation_id: conversationId,
        channel_account_id: channelAccountId,
        contact_id: contactId,
        sender_type: 'contact',
        kind: 'text',
        text: 'Hello',
        sent_at: new Date(),
        ...values,
      })
      .returning();
  }

  it('stores a message in its month part with an igcm_ id and no files', async () => {
    const [row] = await insertMessage();
    expect(row?.public_id).toMatch(/^igcm_[a-z0-9]{21}$/);
    expect(row?.attachments).toEqual([]);
    const [part] = await operatorQuery<Array<{ part: string }>>`
      SELECT tableoid::regclass::text AS part FROM app.instagram_conversation_messages
      WHERE public_id = ${row!.public_id}`;
    expect(part?.part).toMatch(/^app\.instagram_conversation_messages_p\d{6}$/);
  });

  it('keeps one row per Meta message id on an account', async () => {
    const sentAt = new Date();
    await insertMessage({ meta_message_id: 'aWdfZAG1faW', sent_at: sentAt });
    // The refusal names the month part's copy of `idx_instagram_conversation_messages_meta_message_id`.
    expect(
      await constraintRefusing(() =>
        insertMessage({ meta_message_id: 'aWdfZAG1faW', sent_at: sentAt }),
      ),
    ).not.toBeNull();
  });

  it('refuses a sender or kind outside its list, and more than 10 files', async () => {
    expect(await constraintRefusing(() => insertMessage({ sender_type: 'system' }))).toBe(
      'chk_instagram_conversation_messages_sender_type',
    );
    expect(await constraintRefusing(() => insertMessage({ kind: 'sticker' }))).toBe(
      'chk_instagram_conversation_messages_kind',
    );
    const tooMany = Array.from({ length: 11 }, () => ({
      type: 'image',
      upload_id: null,
      meta_url: null,
      meta_url_expires_at: null,
    }));
    expect(await constraintRefusing(() => insertMessage({ attachments: tooMany }))).toBe(
      'chk_instagram_conversation_messages_attachments',
    );
  });

  it('gives a send status and a member to team replies only (CV5); a team reply keeps no member once the user is purged', async () => {
    expect(await constraintRefusing(() => insertMessage({ send_status: 'sent' }))).toBe(
      'chk_instagram_conversation_messages_send_status',
    );
    // A member on her own message is refused (the CHECK runs before the key).
    expect(await constraintRefusing(() => insertMessage({ sent_by_membership_id: 999_999 }))).toBe(
      'chk_instagram_conversation_messages_sent_by',
    );
    // A team reply whose member's user was purged (`ON DELETE SET NULL (sent_by_membership_id)`).
    expect(
      await constraintRefusing(() =>
        insertMessage({ sender_type: 'team_member', send_status: 'sent' }),
      ),
    ).toBeNull();
  });

  it('keeps what we sent and a tap payload; both read null when not given (IXC1)', async () => {
    const [plain] = await insertMessage();
    expect(plain?.sent_content).toBeNull();
    expect(plain?.tap_payload).toBeNull();

    const sentContent = {
      version_number: 2,
      buttons: [{ title: 'Shop', kind: 'url' as const, url: 'https://example.com/shop' }],
      quick_replies: [{ title: 'Yes' }],
      cards: [
        { title: 'Spring', subtitle: 'New in', buttons: [{ title: 'More', kind: 'tap' as const }] },
      ],
    };
    const [sent] = await insertMessage({ sender_type: 'automation', sent_content: sentContent });
    expect(sent?.sent_content).toEqual(sentContent);

    const [tap] = await insertMessage({
      kind: 'button_tap',
      text: 'Shop',
      tap_payload: 'automation:abc',
    });
    expect(tap?.tap_payload).toBe('automation:abc');
  });

  it('refuses a sent_content that is not an object or is over 16 KB, and a tap payload over 1000 characters', async () => {
    expect(
      await constraintRefusing(
        () =>
          operatorQuery`
          INSERT INTO app.instagram_conversation_messages
            (public_id, organization_id, instagram_conversation_id, channel_account_id, contact_id,
             sender_type, kind, text, sent_at, sent_content)
          VALUES (${generatePublicId('instagramConversationMessage')}, ${organizationId}, ${conversationId},
            ${channelAccountId}, ${contactId}, 'automation', 'text', 'Hi', now(), '[]'::jsonb)`,
      ),
    ).toBe('chk_instagram_conversation_messages_sent_content');
    const tooLarge = {
      version_number: null,
      quick_replies: [{ title: 'x'.repeat(INSTAGRAM_CONVERSATION_MESSAGE_SENT_CONTENT_MAX_BYTES) }],
    };
    expect(
      await constraintRefusing(() =>
        insertMessage({ sender_type: 'automation', sent_content: tooLarge }),
      ),
    ).toBe('chk_instagram_conversation_messages_sent_content');
    // The column's own length (no named constraint): refused all the same.
    expect(
      await constraintRefusing(() =>
        insertMessage({
          kind: 'button_tap',
          tap_payload: 'p'.repeat(INSTAGRAM_CONVERSATION_MESSAGE_TAP_PAYLOAD_MAX_LENGTH + 1),
        }),
      ),
    ).not.toBeNull();
  });

  it('goes with its conversation (the key cascade)', async () => {
    await insertMessage();
    await operatorQuery`DELETE FROM app.instagram_conversations WHERE id = ${conversationId}`;
    const rows = await operatorQuery<Array<{ id: string }>>`
      SELECT id::text FROM app.instagram_conversation_messages WHERE organization_id = ${organizationId}`;
    expect(rows).toHaveLength(0);
  });
});

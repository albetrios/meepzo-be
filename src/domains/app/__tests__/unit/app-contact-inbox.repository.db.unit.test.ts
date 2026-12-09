import { and, eq, isNull, type SQL } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  appContactInboxConditions,
  contactAssigneeSql,
  contactHasUnreadSql,
  countContactMessagesSent,
} from '@/domains/app/app-contact-inbox.repository.js';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import type { InstagramConversationSenderType } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.constants.js';
import type { InstagramConversationMessageSendStatus } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.constants.js';
import { instagram_conversation_messages } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.schema.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import { contact_activities } from '@/domains/app/sub-domains/contact/contact-activity.schema.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  type InstagramConversationFixtureRow,
  insertInstagramConversation,
} from '@/domains/app/sub-domains/instagram-conversation/__tests__/factories/instagram-conversation.factory.js';
import {
  createMembership,
  createRoleWithPermissions,
} from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/**
 * The app-level inbox reader (feat-audience routes-final § 1.A CT4, CT9; AU-A9) against the
 * database: `has_unread` selects the contacts whose conversation has unread messages, and its
 * `false` includes the contacts with no conversation; `assignee` names the conversations a
 * membership took, and `none` the ones nobody took plus the contacts with no conversation.
 */
describe('app contact inbox reader (database)', () => {
  let organizationId: number;
  let channelAccountId: number;
  let holderMembershipId: number;
  let otherMembershipId: number;

  beforeEach(async () => {
    await cleanupDatabase();
    const owner = await createTestUser();
    const organization = await createTestOrganization({ ownerUserId: owner.id });
    organizationId = organization.id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    const role = await createRoleWithPermissions({ organizationId, permissionCodes: [] });
    holderMembershipId = (
      await createMembership({
        userId: (await createTestUser()).id,
        organizationId,
        roleId: role.id,
      })
    ).id;
    otherMembershipId = (
      await createMembership({
        userId: (await createTestUser()).id,
        organizationId,
        roleId: role.id,
      })
    ).id;
    const contact = (username: string) =>
      insertContact({ organizationId, instagramAccountId: account.id, username });
    const conversation = async (
      username: string,
      overrides: Omit<
        Parameters<typeof insertInstagramConversation>[0],
        'organizationId' | 'channelAccountId' | 'contactId'
      >,
    ) => {
      const { id } = await contact(username);
      await insertInstagramConversation({
        organizationId,
        channelAccountId,
        contactId: id,
        ...overrides,
      });
    };

    // Nadia never wrote: no conversation.
    await contact('nadia');
    // Olive: three unread, taken by the holder.
    await conversation('olive', {
      unread_count: 3,
      taken_by: 'team_member',
      taken_by_membership_id: holderMembershipId,
      taken_at: new Date(),
    });
    // Piper: all read, nobody took it.
    await conversation('piper', { unread_count: 0 });
    // Quinn: all read, taken by another member.
    await conversation('quinn', {
      unread_count: 0,
      taken_by: 'team_member',
      taken_by_membership_id: otherMembershipId,
      taken_at: new Date(),
    });
    // Rowan: one unread, held by the Instagram app (no member).
    await conversation('rowan', {
      unread_count: 1,
      taken_by: 'instagram_app',
      taken_at: new Date(),
    });
  });

  /** The live contacts of the account a `WHERE` part selects, by username. */
  async function select(where: SQL): Promise<string[]> {
    const rows = await getOperatorDatabase()
      .select({ username: contacts.username })
      .from(contacts)
      .innerJoin(
        contact_activities,
        and(
          eq(contact_activities.organization_id, contacts.organization_id),
          eq(contact_activities.contact_id, contacts.id),
        ),
      )
      .where(
        and(
          eq(contacts.organization_id, organizationId),
          eq(contacts.channel_account_id, channelAccountId),
          isNull(contacts.deleted_at),
          where,
        ),
      );
    return rows.map((row) => row.username ?? '').sort();
  }

  it('has_unread true: the conversations with unread messages, whoever holds them', async () => {
    expect(await select(contactHasUnreadSql(true))).toEqual(['olive', 'rowan']);
  });

  it('has_unread false: none unread, and a contact with no conversation (CT9)', async () => {
    expect(await select(contactHasUnreadSql(false))).toEqual(['nadia', 'piper', 'quinn']);
  });

  it("assignee me: the conversations the membership took, never another member's", async () => {
    expect(await select(contactAssigneeSql({ membershipId: holderMembershipId }))).toEqual([
      'olive',
    ]);
    expect(await select(contactAssigneeSql({ membershipId: otherMembershipId }))).toEqual([
      'quinn',
    ]);
  });

  it('assignee none: nobody took it, or no conversation — a member or the Instagram app holding it is not none (CT9)', async () => {
    expect(await select(contactAssigneeSql('none'))).toEqual(['nadia', 'piper']);
  });

  it('is the inbox port the condition service takes (AU-A9)', () => {
    expect(appContactInboxConditions.hasUnreadSql).toBe(contactHasUnreadSql);
    expect(appContactInboxConditions.assigneeSql).toBe(contactAssigneeSql);
  });
});

/**
 * The contact detail's `messages_sent` (feat-audience CT10, CTC13, AU-D13, AU-A13) against the
 * database, inside the organization's own context: automation, broadcast and team replies that
 * reached `sent`, and what the team typed in the Instagram app — never her own messages, never a
 * team reply still sending or failed — counted per contact in one batched read; a contact with no
 * conversation, or none sent, is absent.
 */
describe('app contact inbox reader — messages sent (database)', () => {
  let organization: { id: number; public_id: string };
  let instagramAccountId: number;
  let channelAccountId: number;

  beforeEach(async () => {
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    const account = await insertInstagramAccount({ organizationId: organization.id });
    instagramAccountId = account.id;
    channelAccountId = account.channel_account_id;
  });

  /** A contact with a conversation — of the test account unless another organization is named. */
  async function contactWithConversation({
    organizationId = organization.id,
    accountId = instagramAccountId,
    conversationChannelAccountId = channelAccountId,
  }: {
    organizationId?: number;
    accountId?: number;
    conversationChannelAccountId?: number;
  } = {}): Promise<{ contactId: number; conversation: InstagramConversationFixtureRow }> {
    const contact = await insertContact({ organizationId, instagramAccountId: accountId });
    const conversation = await insertInstagramConversation({
      organizationId,
      channelAccountId: conversationChannelAccountId,
      contactId: contact.id,
    });
    return { contactId: contact.id, conversation };
  }

  /** Stores `times` messages of one sender in the conversation (a team reply with its status). */
  async function insertMessages({
    conversation,
    senderType,
    sendStatus = null,
    times = 1,
  }: {
    conversation: InstagramConversationFixtureRow;
    senderType: InstagramConversationSenderType;
    sendStatus?: InstagramConversationMessageSendStatus | null;
    times?: number;
  }): Promise<void> {
    for (let index = 0; index < times; index += 1) {
      await getOperatorDatabase()
        .insert(instagram_conversation_messages)
        .values({
          public_id: generatePublicId('instagramConversationMessage'),
          organization_id: conversation.organization_id,
          instagram_conversation_id: conversation.id,
          channel_account_id: conversation.channel_account_id,
          contact_id: conversation.contact_id,
          sender_type: senderType,
          kind: 'text',
          text: 'Hello',
          send_status: sendStatus,
          sent_at: new Date(),
        });
    }
  }

  /** The count as the contact service reads it: inside the organization's own context. */
  function countInOrganization(
    contactIds: readonly number[],
  ): Promise<ReadonlyMap<number, number>> {
    return withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id }),
      callback: () => countContactMessagesSent({ organizationId: organization.id, contactIds }),
    });
  }

  it('counts sent automation, broadcast, team and Instagram-app messages — never hers, never a team reply sending or failed (AU-D13, AU-A13)', async () => {
    const { contactId, conversation } = await contactWithConversation();
    await insertMessages({ conversation, senderType: 'automation', times: 2 });
    await insertMessages({ conversation, senderType: 'broadcast' });
    await insertMessages({ conversation, senderType: 'team_member', sendStatus: 'sent' });
    await insertMessages({ conversation, senderType: 'instagram_app' });
    // Not counted: her own messages, and team replies that never reached `sent`.
    await insertMessages({ conversation, senderType: 'contact', times: 3 });
    await insertMessages({ conversation, senderType: 'team_member', sendStatus: 'sending' });
    await insertMessages({ conversation, senderType: 'team_member', sendStatus: 'failed' });

    expect((await countInOrganization([contactId])).get(contactId)).toBe(5);
  });

  it('counts many contacts in one read; one with only her own messages, or no conversation, is absent', async () => {
    const olive = await contactWithConversation();
    await insertMessages({ conversation: olive.conversation, senderType: 'automation' });
    const piper = await contactWithConversation();
    await insertMessages({ conversation: piper.conversation, senderType: 'broadcast', times: 2 });
    const quinn = await contactWithConversation();
    await insertMessages({ conversation: quinn.conversation, senderType: 'contact' });
    const nadia = await insertContact({ organizationId: organization.id, instagramAccountId });

    const counts = await countInOrganization([
      olive.contactId,
      piper.contactId,
      quinn.contactId,
      nadia.id,
    ]);

    expect(counts.get(olive.contactId)).toBe(1);
    expect(counts.get(piper.contactId)).toBe(2);
    expect(counts.has(quinn.contactId)).toBe(false);
    expect(counts.has(nadia.id)).toBe(false);
    expect((await countInOrganization([])).size).toBe(0);
  });

  it("never counts another organization's messages", async () => {
    const other = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    const otherAccount = await insertInstagramAccount({ organizationId: other.id });
    const foreign = await contactWithConversation({
      organizationId: other.id,
      accountId: otherAccount.id,
      conversationChannelAccountId: otherAccount.channel_account_id,
    });
    await insertMessages({ conversation: foreign.conversation, senderType: 'automation' });

    expect((await countInOrganization([foreign.contactId])).size).toBe(0);
  });
});

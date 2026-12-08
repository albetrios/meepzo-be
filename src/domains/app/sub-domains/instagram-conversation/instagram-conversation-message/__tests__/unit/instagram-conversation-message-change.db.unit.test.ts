import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import {
  InstagramConversationMessageService,
  type InstagramConversationMessageServiceDependencies,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.service.js';
import { addAnalyticsDayCounts } from '@/domains/app/sub-domains/instagram-analytics/instagram-analytics.service.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  createMembership,
  createRoleWithPermissions,
} from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * The team inbox's intake writes of ROUTE row R11 against the database: her edit, her unsend and
 * her read receipt applied to the messages the inbox holds (WC-2, CV9), and the Instagram app's
 * takeover of a conversation (CV4, WC-4).
 */
describe('InstagramConversationMessageService — message changes and the takeover (database)', () => {
  let organizationId: number;
  let channelAccountId: number;
  let contact: { id: number; instagram_user_id: string | null };
  let conversationId: number;
  let membershipId: number;
  const handle = () => getOperatorDatabase() as unknown as WorkerDatabaseHandle;
  const service = new InstagramConversationMessageService(
    {} as InstagramConversationMessageServiceDependencies,
  );

  async function insertMessage({
    metaMessageId,
    senderType,
    sentAgo,
    attachments = [],
  }: {
    metaMessageId: string;
    senderType: 'contact' | 'automation';
    sentAgo: string;
    attachments?: unknown[];
  }): Promise<number> {
    const rows = await operatorQuery<Array<{ id: string }>>`
      INSERT INTO app.instagram_conversation_messages (public_id, organization_id,
        instagram_conversation_id, channel_account_id, contact_id, sender_type, kind, text,
        attachments, meta_message_id, sent_at)
      VALUES (${generatePublicId('instagramConversationMessage')}, ${organizationId},
        ${conversationId}, ${channelAccountId}, ${contact.id}, ${senderType}, 'text', 'first text',
        ${JSON.stringify(attachments)}::jsonb, ${metaMessageId}, now() - ${sentAgo}::interval)
      RETURNING id::text`;
    return Number(rows[0]?.id);
  }

  async function message(id: number) {
    const rows = await operatorQuery<
      Array<{
        text: string | null;
        is_edited: boolean;
        is_unsent: boolean;
        attachments: unknown[];
        seen_at: Date | null;
      }>
    >`SELECT text, is_edited, is_unsent, attachments, seen_at
      FROM app.instagram_conversation_messages WHERE id = ${id}`;
    return rows[0];
  }

  async function takenBy(): Promise<string | null> {
    const rows = await operatorQuery<Array<{ taken_by: string | null }>>`
      SELECT taken_by FROM app.instagram_conversations WHERE id = ${conversationId}`;
    return rows[0]?.taken_by ?? null;
  }

  beforeEach(async () => {
    await cleanupDatabase();
    const owner = await createTestUser();
    const organization = await createTestOrganization({ ownerUserId: owner.id });
    organizationId = organization.id;
    const role = await createRoleWithPermissions({ organizationId, permissionCodes: [] });
    membershipId = (await createMembership({ userId: owner.id, organizationId, roleId: role.id }))
      .id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    contact = await insertContact({ organizationId, instagramAccountId: account.id });
    const rows = await operatorQuery<Array<{ id: string }>>`
      INSERT INTO app.instagram_conversations (public_id, organization_id, channel_account_id,
        contact_id, last_message_at, last_message_sender_type)
      VALUES (${generatePublicId('instagramConversation')}, ${organizationId}, ${channelAccountId},
        ${contact.id}, now(), 'contact')
      RETURNING id::text`;
    conversationId = Number(rows[0]?.id);
  });

  it("counts her message once on the account's day — the same mid delivered again adds nothing (AN1, WC-4)", async () => {
    const countingService = new InstagramConversationMessageService({
      dayCounts: addAnalyticsDayCounts,
    } as unknown as InstagramConversationMessageServiceDependencies);
    const record = () =>
      countingService.recordInboundMessage({
        databaseHandle: handle(),
        organizationId,
        channelAccountId,
        contactId: contact.id,
        message: {
          metaMessageId: 'm_counted_once',
          kind: 'text',
          text: 'hello',
          attachments: [],
          replyToMetaMessageId: null,
          reaction: null,
        },
        sentAt: new Date(),
      });
    await record();
    await record();
    const rows = await operatorQuery<Array<{ replies_received: number }>>`
      SELECT coalesce(sum(replies_received), 0)::int AS replies_received
      FROM app.instagram_analytics_day_counts
      WHERE organization_id = ${organizationId} AND channel_account_id = ${channelAccountId}`;
    expect(rows[0]?.replies_received).toBe(1);
  });

  it('her text counts as unread, her reaction after it does not (fix-mark-read-reactions AC-4)', async () => {
    const record = ({
      metaMessageId,
      isReaction,
    }: {
      metaMessageId: string;
      isReaction: boolean;
    }) =>
      service.recordInboundMessage({
        databaseHandle: handle(),
        organizationId,
        channelAccountId,
        contactId: contact.id,
        message: {
          metaMessageId,
          kind: isReaction ? 'reaction' : 'text',
          text: isReaction ? null : 'hello',
          attachments: [],
          replyToMetaMessageId: null,
          reaction: isReaction ? { emoji: 'love', target_meta_message_id: 'm_text' } : null,
        },
        sentAt: new Date(),
      });
    await record({ metaMessageId: 'm_text', isReaction: false });
    await record({ metaMessageId: 'm_reaction', isReaction: true });
    const rows = await operatorQuery<Array<{ unread_count: number }>>`
      SELECT unread_count FROM app.instagram_conversations WHERE id = ${conversationId}`;
    expect(rows[0]?.unread_count).toBe(1);
  });

  it('her edit replaces the text and marks it edited (WC-2)', async () => {
    const id = await insertMessage({
      metaMessageId: 'm_hers',
      senderType: 'contact',
      sentAgo: '5 minutes',
    });

    const result = await service.applyMessageChange({
      databaseHandle: handle(),
      organizationId,
      channelAccountId,
      change: { type: 'edit', metaMessageId: 'm_hers', text: 'second text' },
      occurredAt: new Date(),
    });

    expect(result).toEqual({ isApplied: true, uploadPublicIdsToDelete: [] });
    expect(await message(id)).toMatchObject({ text: 'second text', is_edited: true });
  });

  it('her unsend erases the text and files and answers our copies to remove (WC-2)', async () => {
    const id = await insertMessage({
      metaMessageId: 'm_hers',
      senderType: 'contact',
      sentAgo: '5 minutes',
      attachments: [
        {
          type: 'image',
          upload_id: 'upl_aaaaaaaaaaaaaaaaaaaaa',
          meta_url: null,
          meta_url_expires_at: null,
        },
      ],
    });

    const result = await service.applyMessageChange({
      databaseHandle: handle(),
      organizationId,
      channelAccountId,
      change: { type: 'unsent', metaMessageId: 'm_hers' },
      occurredAt: new Date(),
    });

    expect(result).toEqual({
      isApplied: true,
      uploadPublicIdsToDelete: ['upl_aaaaaaaaaaaaaaaaaaaaa'],
    });
    expect(await message(id)).toMatchObject({ text: null, is_unsent: true, attachments: [] });
    // A later edit of an unsent message changes nothing.
    await expect(
      service.applyMessageChange({
        databaseHandle: handle(),
        organizationId,
        channelAccountId,
        change: { type: 'edit', metaMessageId: 'm_hers', text: 'back' },
        occurredAt: new Date(),
      }),
    ).resolves.toMatchObject({ isApplied: false });
  });

  it('her read receipt marks our messages up to the one she read seen, never hers (CV9)', async () => {
    const older = await insertMessage({
      metaMessageId: 'm_ours_1',
      senderType: 'automation',
      sentAgo: '10 minutes',
    });
    const read = await insertMessage({
      metaMessageId: 'm_ours_2',
      senderType: 'automation',
      sentAgo: '5 minutes',
    });
    const newer = await insertMessage({
      metaMessageId: 'm_ours_3',
      senderType: 'automation',
      sentAgo: '1 minute',
    });
    const hers = await insertMessage({
      metaMessageId: 'm_hers',
      senderType: 'contact',
      sentAgo: '7 minutes',
    });

    await service.applyMessageChange({
      databaseHandle: handle(),
      organizationId,
      channelAccountId,
      change: { type: 'seen', metaMessageId: 'm_ours_2' },
      occurredAt: new Date(),
    });

    expect((await message(older))?.seen_at).not.toBeNull();
    expect((await message(read))?.seen_at).not.toBeNull();
    expect((await message(newer))?.seen_at).toBeNull();
    expect((await message(hers))?.seen_at).toBeNull();
  });

  it('a change to a message the inbox never held does nothing', async () => {
    await expect(
      service.applyMessageChange({
        databaseHandle: handle(),
        organizationId,
        channelAccountId,
        change: { type: 'edit', metaMessageId: 'm_unknown', text: 'x' },
        occurredAt: new Date(),
      }),
    ).resolves.toEqual({ isApplied: false, uploadPublicIdsToDelete: [] });
  });

  it('an echo typed in the Instagram app takes the conversation (CV4, WC-4)', async () => {
    await service.recordInstagramAppMessage({
      databaseHandle: handle(),
      organizationId,
      channelAccountId,
      contactInstagramUserId: contact.instagram_user_id ?? '',
      metaMessageId: 'm_app',
      text: 'typed in the app',
      sentAt: new Date(),
    });

    expect(await takenBy()).toBe('instagram_app');
  });

  it('a member’s hold stays the member’s when the Instagram app echoes', async () => {
    await operatorQuery`
      UPDATE app.instagram_conversations
      SET taken_by = 'team_member', taken_by_membership_id = ${membershipId}, taken_at = now()
      WHERE id = ${conversationId}`;

    await service.recordInstagramAppMessage({
      databaseHandle: handle(),
      organizationId,
      channelAccountId,
      contactInstagramUserId: contact.instagram_user_id ?? '',
      metaMessageId: 'm_app',
      text: 'typed in the app',
      sentAt: new Date(),
    });

    expect(await takenBy()).toBe('team_member');
  });

  /**
   * fix-late-inbound-reopen AC-1–AC-5: only her newest message moves the conversation's state and
   * snooze; a late one — sent before the conversation's newest message, processed after it — is
   * stored and counted unread, and leaves both as they are.
   */
  describe('a late, older inbound message (fix-late-inbound-reopen)', () => {
    const newestAt = new Date(Date.now() - 60_000);
    const snoozedUntil = new Date(Date.now() + 3_600_000);

    async function setConversation({
      state,
      isSnoozed = false,
    }: {
      state: 'waiting_on_contact' | 'closed';
      isSnoozed?: boolean;
    }): Promise<void> {
      await operatorQuery`
        UPDATE app.instagram_conversations
        SET state = ${state}, last_message_at = ${newestAt},
          last_message_sender_type = 'team_member', last_team_message_at = ${newestAt},
          snoozed_until = ${isSnoozed ? snoozedUntil : null}, unread_count = 0
        WHERE id = ${conversationId}`;
    }

    function recordInbound({ metaMessageId, sentAt }: { metaMessageId: string; sentAt: Date }) {
      return service.recordInboundMessage({
        databaseHandle: handle(),
        organizationId,
        channelAccountId,
        contactId: contact.id,
        message: {
          metaMessageId,
          kind: 'text',
          text: 'sent before your reply',
          attachments: [],
          replyToMetaMessageId: null,
          reaction: null,
        },
        sentAt,
      });
    }

    async function conversation() {
      const rows = await operatorQuery<
        Array<{
          state: string;
          snoozed_until: Date | null;
          unread_count: number;
          last_message_at: Date;
          last_message_sender_type: string;
        }>
      >`SELECT state, snoozed_until, unread_count, last_message_at, last_message_sender_type
        FROM app.instagram_conversations
        WHERE organization_id = ${organizationId} AND contact_id = ${contact.id}`;
      return rows[0];
    }

    async function storedCount(metaMessageId: string): Promise<number> {
      const rows = await operatorQuery<Array<{ count: number }>>`
        SELECT count(*)::int AS count FROM app.instagram_conversation_messages
        WHERE organization_id = ${organizationId} AND meta_message_id = ${metaMessageId}`;
      return rows[0]?.count ?? 0;
    }

    it('leaves a conversation answered after it waiting on her — stored, unread + 1 (AC-1)', async () => {
      await setConversation({ state: 'waiting_on_contact' });

      await recordInbound({
        metaMessageId: 'm_late',
        sentAt: new Date(newestAt.getTime() - 300_000),
      });

      expect(await conversation()).toMatchObject({
        state: 'waiting_on_contact',
        unread_count: 1,
        last_message_at: newestAt,
        last_message_sender_type: 'team_member',
      });
      expect(await storedCount('m_late')).toBe(1);
    });

    it('leaves a closed conversation closed (AC-2)', async () => {
      await setConversation({ state: 'closed' });

      await recordInbound({
        metaMessageId: 'm_late',
        sentAt: new Date(newestAt.getTime() - 300_000),
      });

      expect(await conversation()).toMatchObject({ state: 'closed', unread_count: 1 });
    });

    it('keeps a snoozed conversation snoozed (AC-3)', async () => {
      await setConversation({ state: 'waiting_on_contact', isSnoozed: true });

      await recordInbound({
        metaMessageId: 'm_late',
        sentAt: new Date(newestAt.getTime() - 300_000),
      });

      expect(await conversation()).toMatchObject({
        state: 'waiting_on_contact',
        snoozed_until: snoozedUntil,
        unread_count: 1,
      });
    });

    it.each([
      ['newer', 60_000],
      ['same-time', 0],
    ])(
      'a %s message still waits on us, wakes the snooze and adds 1 unread (AC-4)',
      async (_label, after) => {
        await setConversation({ state: 'waiting_on_contact', isSnoozed: true });

        await recordInbound({
          metaMessageId: 'm_new',
          sentAt: new Date(newestAt.getTime() + after),
        });

        expect(await conversation()).toMatchObject({
          state: 'waiting_on_us',
          snoozed_until: null,
          unread_count: 1,
          last_message_sender_type: 'contact',
        });
      },
    );

    it('a first message creates her conversation waiting on us (AC-5)', async () => {
      await operatorQuery`DELETE FROM app.instagram_conversations WHERE id = ${conversationId}`;

      await recordInbound({ metaMessageId: 'm_first', sentAt: newestAt });

      expect(await conversation()).toMatchObject({ state: 'waiting_on_us', unread_count: 1 });
      expect(await storedCount('m_first')).toBe(1);
    });
  });
});

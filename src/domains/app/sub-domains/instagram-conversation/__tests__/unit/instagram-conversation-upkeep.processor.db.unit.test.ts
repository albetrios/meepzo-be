import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RepairDutyContext } from '@/infrastructure/queue/worker-runtime/repair-duty.util.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { runInstagramConversationUpkeepDuty } from '@/domains/app/sub-domains/instagram-conversation/workers/instagram-conversation-upkeep.processor.js';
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
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * The team inbox's upkeep duty (feat-instagram-inbox ROUTE row R11 — WC-6, WC-10, WC-11, WC-12)
 * against the database: the 24-hour idle release, the snooze wake-up, the stuck team reply and the
 * late file copy's re-add.
 */
describe('runInstagramConversationUpkeepDuty (database)', () => {
  let organization: { id: number; public_id: string };
  let account: { id: number; channel_account_id: number };
  let copies: Array<{ organizationPublicId: string; messagePublicId: string }>;
  let membershipId: number;

  const context = (): RepairDutyContext => ({ now: new Date(), isBudgetSpent: () => false });
  const runInDatabaseSlot = <T>(callback: () => Promise<T>) => callback();
  const copyQueue = {
    enqueueInboundFileCopy: async (input: {
      organizationPublicId: string;
      messagePublicId: string;
    }) => {
      copies.push({
        organizationPublicId: input.organizationPublicId,
        messagePublicId: input.messagePublicId,
      });
    },
  };

  async function insertConversation(columns: {
    takenBy?: string | null;
    takenAgo?: string | null;
    snoozedAgo?: string | null;
    state?: string;
  }): Promise<number> {
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    const rows = await operatorQuery<Array<{ id: string }>>`
      INSERT INTO app.instagram_conversations (public_id, organization_id, channel_account_id,
        contact_id, state, taken_by, taken_at, snoozed_until, last_message_at,
        last_message_sender_type, created_at)
      VALUES (${generatePublicId('instagramConversation')}, ${organization.id},
        ${account.channel_account_id}, ${contact.id}, ${columns.state ?? 'open'},
        ${columns.takenBy ?? null},
        CASE WHEN ${columns.takenAgo ?? null}::text IS NULL THEN NULL
             ELSE now() - ${columns.takenAgo ?? null}::interval END,
        CASE WHEN ${columns.snoozedAgo ?? null}::text IS NULL THEN NULL
             ELSE now() - ${columns.snoozedAgo ?? null}::interval END,
        now(), 'contact', now() - interval '3 days')
      RETURNING id::text`;
    return Number(rows[0]?.id);
  }

  async function conversation(id: number) {
    const rows = await operatorQuery<
      Array<{ taken_by: string | null; snoozed_until: Date | null; state: string }>
    >`SELECT taken_by, snoozed_until, state FROM app.instagram_conversations WHERE id = ${id}`;
    return rows[0];
  }

  async function insertMessage({
    conversationId,
    senderType,
    sendStatus,
    createdAgo,
    attachments = [],
  }: {
    conversationId: number;
    senderType: string;
    sendStatus: string | null;
    createdAgo: string;
    attachments?: unknown[];
  }): Promise<{ id: number; publicId: string }> {
    const publicId = generatePublicId('instagramConversationMessage');
    const memberId = senderType === 'team_member' ? membershipId : null;
    const rows = await operatorQuery<Array<{ id: string }>>`
      INSERT INTO app.instagram_conversation_messages (public_id, organization_id,
        instagram_conversation_id, channel_account_id, contact_id, sender_type, kind, text,
        attachments, send_status, sent_by_membership_id, sent_at, created_at)
      SELECT ${publicId}, c.organization_id, c.id, c.channel_account_id, c.contact_id,
        ${senderType}, 'text', 'hello', ${JSON.stringify(attachments)}::jsonb, ${sendStatus},
        ${memberId}::bigint, now() - ${createdAgo}::interval, now() - ${createdAgo}::interval
      FROM app.instagram_conversations c WHERE c.id = ${conversationId}
      RETURNING id::text`;
    return { id: Number(rows[0]?.id), publicId };
  }

  beforeEach(async () => {
    await cleanupDatabase();
    const owner = await createTestUser();
    organization = await createTestOrganization({ ownerUserId: owner.id });
    const role = await createRoleWithPermissions({
      organizationId: organization.id,
      permissionCodes: [],
    });
    membershipId = (
      await createMembership({ userId: owner.id, organizationId: organization.id, roleId: role.id })
    ).id;
    account = await insertInstagramAccount({ organizationId: organization.id });
    copies = [];
  });

  it('releases a conversation taken over 24 hours ago, keeps a recent one (CV4, WC-11)', async () => {
    const idle = await insertConversation({ takenBy: 'instagram_app', takenAgo: '25 hours' });
    const recent = await insertConversation({ takenBy: 'instagram_app', takenAgo: '2 hours' });

    const outcome = await runInstagramConversationUpkeepDuty({
      context: context(),
      copyQueue,
      runInDatabaseSlot,
    });

    expect(outcome.done).toBeGreaterThanOrEqual(1);
    expect((await conversation(idle))?.taken_by).toBeNull();
    expect((await conversation(recent))?.taken_by).toBe('instagram_app');
  });

  it("keeps a hold of 23 hours, and a member's hold whose last team message is recent (AC-3.2)", async () => {
    const nearly = await insertConversation({ takenBy: 'instagram_app', takenAgo: '23 hours' });
    const answered = await insertConversation({ takenBy: 'team_member', takenAgo: '30 hours' });
    await operatorQuery`
      UPDATE app.instagram_conversations
      SET taken_by_membership_id = ${membershipId}, last_team_message_at = now() - interval '1 hour'
      WHERE id = ${answered}`;

    await runInstagramConversationUpkeepDuty({ context: context(), copyQueue, runInDatabaseSlot });

    expect((await conversation(nearly))?.taken_by).toBe('instagram_app');
    expect((await conversation(answered))?.taken_by).toBe('team_member');
  });

  it('wakes a snooze whose time came and reopens a closed one (WC-10); a future snooze stays', async () => {
    const due = await insertConversation({ snoozedAgo: '1 minute', state: 'closed' });
    const later = await insertConversation({ snoozedAgo: '-1 hour' });

    await runInstagramConversationUpkeepDuty({ context: context(), copyQueue, runInDatabaseSlot });

    expect(await conversation(due)).toMatchObject({ snoozed_until: null, state: 'open' });
    expect((await conversation(later))?.snoozed_until).not.toBeNull();
  });

  it('settles a team reply stuck `sending` as failed `worker_lost` (WC-12); a fresh one goes on', async () => {
    const conversationId = await insertConversation({});
    const stuck = await insertMessage({
      conversationId,
      senderType: 'team_member',
      sendStatus: 'sending',
      createdAgo: '10 minutes',
    });
    const fresh = await insertMessage({
      conversationId,
      senderType: 'team_member',
      sendStatus: 'sending',
      createdAgo: '1 minute',
    });

    await runInstagramConversationUpkeepDuty({ context: context(), copyQueue, runInDatabaseSlot });

    const rows = await operatorQuery<
      Array<{ id: string; send_status: string; failure_reason: string | null }>
    >`
      SELECT id::text, send_status, failure_reason FROM app.instagram_conversation_messages
      WHERE organization_id = ${organization.id} ORDER BY id`;
    expect(rows.find((row) => Number(row.id) === stuck.id)).toMatchObject({
      send_status: 'failed',
      failure_reason: 'worker_lost',
    });
    expect(rows.find((row) => Number(row.id) === fresh.id)?.send_status).toBe('sending');
  });

  it('re-adds a late file copy once, never one already copied, given up, refused or expired (WC-6)', async () => {
    const conversationId = await insertConversation({});
    const metaFile = {
      type: 'image',
      upload_id: null,
      meta_url: 'https://lookaside.fbsbx.com/file',
      meta_url_expires_at: null,
    };
    const late = await insertMessage({
      conversationId,
      senderType: 'contact',
      sendStatus: null,
      createdAgo: '20 minutes',
      attachments: [metaFile],
    });
    await insertMessage({
      conversationId,
      senderType: 'contact',
      sendStatus: null,
      createdAgo: '20 minutes',
      attachments: [{ ...metaFile, upload_id: 'upl_aaaaaaaaaaaaaaaaaaaaa' }],
    });
    await insertMessage({
      conversationId,
      senderType: 'contact',
      sendStatus: null,
      createdAgo: '2 days',
      attachments: [metaFile],
    });
    await insertMessage({
      conversationId,
      senderType: 'contact',
      sendStatus: null,
      createdAgo: '1 minute',
      attachments: [metaFile],
    });
    // Refused for good, or Meta's link already expired: never re-added (no download every minute).
    await insertMessage({
      conversationId,
      senderType: 'contact',
      sendStatus: null,
      createdAgo: '20 minutes',
      attachments: [{ ...metaFile, copy_refused_at: new Date().toISOString() }],
    });
    await insertMessage({
      conversationId,
      senderType: 'contact',
      sendStatus: null,
      createdAgo: '20 minutes',
      attachments: [
        { ...metaFile, meta_url_expires_at: new Date(Date.now() - 60_000).toISOString() },
      ],
    });

    await runInstagramConversationUpkeepDuty({ context: context(), copyQueue, runInDatabaseSlot });

    expect(copies).toEqual([
      { organizationPublicId: organization.public_id, messagePublicId: late.publicId },
    ]);
  });
});

import { Queue } from 'bullmq';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeWithHardeningFlags } from '@/tests/helpers/hardening-flags.helper.js';
import {
  getBullMQConnectionOptions,
  getBullMQKeyPrefix,
} from '@/infrastructure/queue/connection.js';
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
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import { insertInstagramOutgoingMessage } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import {
  insertLanes,
  readLaneRows,
} from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import { InstagramSendLaneRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.repository.js';
import { InstagramSendLaneService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.service.js';
import { InstagramSendStopRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-stop.repository.js';
import {
  INSTAGRAM_SEND_FAST_QUEUE_NAME,
  closeInstagramSendFastQueue,
  enqueueInstagramSendFastMessage,
  instagramSendFastMessageJobId,
} from '@/domains/app/sub-domains/instagram-sending/queues/instagram-send-fast.queue.js';
import {
  INSTAGRAM_SEND_SLOW_QUEUE_NAME,
  closeInstagramSendSlowQueue,
  instagramSendLaneTurnJobId,
} from '@/domains/app/sub-domains/instagram-sending/queues/instagram-send-slow.queue.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * The team inbox's upkeep duty (feat-instagram-inbox ROUTE row R11 — WC-6, WC-10, WC-11, WC-12)
 * against the database: the 24-hour idle release, the snooze wake-up, the stuck team reply and the
 * late file copy's re-add.
 */
describe('runInstagramConversationUpkeepDuty (database)', () => {
  let organization: { id: number; public_id: string };
  let account: Awaited<ReturnType<typeof insertInstagramAccount>>;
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
    contactId?: number;
  }): Promise<number> {
    const contact =
      columns.contactId === undefined
        ? await insertContact({ organizationId: organization.id, instagramAccountId: account.id })
        : { id: columns.contactId };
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

  it('never settles a retry in flight: a reply created long ago, re-sent just now (A4 IX3)', async () => {
    const conversationId = await insertConversation({});
    const retried = await insertMessage({
      conversationId,
      senderType: 'team_member',
      sendStatus: 'sending',
      createdAgo: '10 minutes',
    });
    // The retry's take moved `sent_at` to the retry time.
    await operatorQuery`
      UPDATE app.instagram_conversation_messages SET sent_at = now() - interval '30 seconds'
      WHERE id = ${retried.id}`;

    await runInstagramConversationUpkeepDuty({ context: context(), copyQueue, runInDatabaseSlot });

    const rows = await operatorQuery<Array<{ send_status: string }>>`
      SELECT send_status FROM app.instagram_conversation_messages WHERE id = ${retried.id}`;
    expect(rows[0]?.send_status).toBe('sending');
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
  describeWithHardeningFlags({
    title: 'the idle release wakes her held DMs (fix-instagram-automation-test-run IA2)',
    body: () => {
      const laneService = new InstagramSendLaneService(
        new InstagramSendLaneRepository(),
        new InstagramSendStopRepository(),
      );

      afterAll(async () => {
        await closeInstagramSendFastQueue();
        await closeInstagramSendSlowQueue();
      });

      /** Her waiting fast DM of a run; its ticket. */
      async function heldFastMessage(contactId: number) {
        const automation = await insertAutomation({
          organizationId: organization.id,
          channelAccountId: account.channel_account_id,
          status: 'live',
        });
        const message = await insertInstagramOutgoingMessage({
          run: await insertAutomationRun({
            organizationId: organization.id,
            automationId: automation.id,
            contactId,
            isOpenKeyLeftOut: true,
          }),
          channelAccountId: account.channel_account_id,
          lane: 'fast',
          channel: 'direct',
          status: 'waiting',
          reason: null,
        });
        return {
          organizationPublicId: organization.public_id,
          channelAccountPublicId: account.public_id,
          instagramMessagePublicId: message.public_id,
          automationRunStartedAt: message.automation_run_started_at.toISOString(),
          tries: 0,
        };
      }

      it('promotes her `conversation_taken` fast ticket and tickets the idle slow lane right after the release', async () => {
        await insertLanes({
          organizationId: organization.id,
          channelAccountId: account.channel_account_id,
        });
        const contact = await insertContact({
          organizationId: organization.id,
          instagramAccountId: account.id,
        });
        const idle = await insertConversation({
          takenBy: 'instagram_app',
          takenAgo: '25 hours',
          contactId: contact.id,
        });
        const ticket = await heldFastMessage(contact.id);
        await enqueueInstagramSendFastMessage({ ...ticket, delayMilliseconds: 5 * 60_000 });
        const fastQueue = new Queue(INSTAGRAM_SEND_FAST_QUEUE_NAME, {
          connection: getBullMQConnectionOptions(),
          prefix: getBullMQKeyPrefix(),
        });
        const slowQueue = new Queue(INSTAGRAM_SEND_SLOW_QUEUE_NAME, {
          connection: getBullMQConnectionOptions(),
          prefix: getBullMQKeyPrefix(),
        });
        const fastJobId = instagramSendFastMessageJobId(ticket);
        const slowJobId = instagramSendLaneTurnJobId({
          lane: 'slow',
          channelAccountPublicId: account.public_id,
          turnNumber: 1,
        });
        try {
          expect(await (await fastQueue.getJob(fastJobId))?.getState()).toBe('delayed');

          await runInstagramConversationUpkeepDuty({
            context: context(),
            copyQueue,
            heldMessageWaker: laneService,
            runInDatabaseSlot,
          });

          expect((await conversation(idle))?.taken_by).toBeNull();
          expect(await (await fastQueue.getJob(fastJobId))?.getState()).toBe('waiting');
          expect(
            (await readLaneRows(account.channel_account_id)).find((lane) => lane.lane === 'slow'),
          ).toMatchObject({ state: 'ready', turn_number: '1' });
          expect(await slowQueue.getJob(slowJobId)).toBeDefined();
        } finally {
          // Only this test's own jobs: other suites can leave jobs on the shared test queues.
          await (await fastQueue.getJob(fastJobId))?.remove();
          for (const lane of ['slow', 'reply', 'broadcast'] as const) {
            const jobId = instagramSendLaneTurnJobId({
              lane,
              channelAccountPublicId: account.public_id,
              turnNumber: 1,
            });
            await (await slowQueue.getJob(jobId))?.remove();
          }
          await fastQueue.close();
          await slowQueue.close();
        }
      });

      it('wakes only a released conversation, with its keys in its organization; a failing wake fails nothing', async () => {
        const contact = await insertContact({
          organizationId: organization.id,
          instagramAccountId: account.id,
        });
        const idle = await insertConversation({
          takenBy: 'instagram_app',
          takenAgo: '25 hours',
          contactId: contact.id,
        });
        await insertConversation({ takenBy: 'instagram_app', takenAgo: '2 hours' });
        const woken: unknown[] = [];
        let isInSlot = false;
        const wokenInSlot: boolean[] = [];
        const trackedSlot = async <T>(callback: () => Promise<T>): Promise<T> => {
          isInSlot = true;
          try {
            return await callback();
          } finally {
            isInSlot = false;
          }
        };

        await runInstagramConversationUpkeepDuty({
          context: context(),
          copyQueue,
          heldMessageWaker: {
            wakeContactHeldMessages: async (input) => {
              wokenInSlot.push(isInSlot);
              woken.push(input);
            },
          },
          runInDatabaseSlot: trackedSlot,
        });

        // The release unit's own job scope, and the slot handed on for the wake's database units;
        // the wake itself (its queue calls) runs outside the slot (Close review).
        expect(woken).toEqual([
          {
            scope: expect.objectContaining({
              organizationPublicId: organization.public_id,
              source: 'job',
            }),
            organizationId: organization.id,
            channelAccountId: account.channel_account_id,
            channelAccountPublicId: account.public_id,
            contactId: contact.id,
            runInDatabaseSlot: trackedSlot,
          },
        ]);
        expect(wokenInSlot).toEqual([false]);
        expect((await conversation(idle))?.taken_by).toBeNull();

        const again = await insertConversation({ takenBy: 'instagram_app', takenAgo: '26 hours' });
        await expect(
          runInstagramConversationUpkeepDuty({
            context: context(),
            copyQueue,
            heldMessageWaker: {
              wakeContactHeldMessages: async () => {
                throw new Error('redis down');
              },
            },
            runInDatabaseSlot,
          }),
        ).resolves.toMatchObject({ backlog: 0 });
        expect((await conversation(again))?.taken_by).toBeNull();
      });
    },
  });
});

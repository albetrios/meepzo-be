import { beforeEach, describe, expect, it, vi } from 'vitest';
import { describeWithHardeningFlags } from '@/tests/helpers/hardening-flags.helper.js';
import { and, eq } from 'drizzle-orm';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { env } from '@/shared/config/env.config.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import { broadcast_recipients } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.schema.js';
import { BroadcastRecipientService } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.service.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import { addAnalyticsDayCounts } from '@/domains/app/sub-domains/instagram-analytics/instagram-analytics.service.js';
import {
  InstagramConversationMessageService,
  type InstagramConversationMessageServiceDependencies,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.service.js';
import { insertLanes } from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import {
  insertInstagramOutgoingMessage,
  type InstagramOutgoingMessageFixtureRow,
  readInstagramOutgoingMessages,
} from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import { instagram_send_attempts } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-send-attempt.schema.js';
import { InstagramOutgoingMessageService } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.service.js';
import { fingerprintInstagramPayload } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.util.js';
import type { InstagramOutgoingMessageRunResultPort } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.types.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const TEXT = 'Hi Riya, drop 1';

/** Waits until another connection's statement waits on a row lock of the outgoing messages. */
async function waitForBlockedMessageWrite(): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const [row] = await operatorQuery<Array<{ waiting: number }>>`
      SELECT count(*)::int AS waiting FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'
        AND query LIKE '%instagram_outgoing_messages%'`;
    if (Number(row?.waiting ?? 0) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('the id write never waited on the tap');
}

/**
 * A DM proved sent late (fix-instagram-automation-test-run SN4, SNC4 — ROUTE row R6, AC-8): an
 * `unknown` message moved to `sent` by Meta's echo (the fence-off time match, or the fence-on
 * fingerprint match whose `writeProviderMessageId` moves it), by Meta's id written late
 * (`recordProviderMessageId`) or by her tap reaches its broadcast recipient (the broadcast's `sent`,
 * message 2 saved), its run, her inbox thread and the analytics `dms_sent` — once: a second proof
 * changes nothing. Every case with the hardening flags at their schema default (off) and on. Real
 * services in the organization's job scope (`test:rls-role` safe).
 */
describe('InstagramOutgoingMessageService proved sent late (database)', () => {
  let organization: { id: number; public_id: string };
  let account: Awaited<ReturnType<typeof insertInstagramAccount>>;
  let contact: Awaited<ReturnType<typeof insertContact>>;
  let recordRunMessageResult: ReturnType<typeof vi.fn<InstagramOutgoingMessageRunResultPort>>;
  let messageService: InstagramOutgoingMessageService;
  let recipients: BroadcastRecipientService;

  const scope = () => PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id });
  const keyOf = (message: InstagramOutgoingMessageFixtureRow) => ({
    organizationId: organization.id,
    publicId: message.public_id,
    automationRunStartedAt: message.automation_run_started_at,
  });

  /** A `sending` broadcast to tag `lead` with two text messages, message 2 at once. */
  async function insertBroadcast() {
    const [row] = await getOperatorDatabase()
      .insert(broadcasts)
      .values({
        public_id: generatePublicId('broadcast'),
        organization_id: organization.id,
        channel_account_id: account.channel_account_id,
        name: 'Drop',
        status: 'sending',
        mode: 'now',
        conditions: { op: 'and', items: [{ field: 'tags', match: 'any', values: ['lead'] }] },
        messages: [1, 2].map((number) => ({
          kind: 'quick_replies' as const,
          wait_minutes: 0,
          text: `Hi {name}, drop ${number}`,
          replies: ['Yes'],
        })),
        started_at: new Date(),
      })
      .returning();
    return row!;
  }

  /** The real audience piece, then her message 1 and her recipient left `unknown` by its send. */
  async function unknownBroadcastMessage() {
    const broadcast = await insertBroadcast();
    await withAppDatabaseContext({
      scope: scope(),
      callback: (databaseHandle) =>
        recipients.buildAudiencePiece({
          databaseHandle,
          broadcastPublicId: broadcast.public_id,
          afterContactPublicId: null,
        }),
    });
    await operatorQuery`
      UPDATE app.instagram_outgoing_messages SET status = 'unknown', reason = 'worker_lost'
      WHERE organization_id = ${organization.id} AND broadcast_id = ${broadcast.id}`;
    await operatorQuery`
      UPDATE app.broadcast_recipients SET status = 'unknown'
      WHERE organization_id = ${organization.id} AND broadcast_id = ${broadcast.id}`;
    const [message] = await readInstagramOutgoingMessages(organization.id);
    return { broadcast, message: message! };
  }

  /** An automation's DM to her left `unknown` by its send. */
  async function unknownAutomationMessage() {
    const automation = await insertAutomation({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      status: 'live',
    });
    const run = await insertAutomationRun({
      organizationId: organization.id,
      automationId: automation.id,
      contactId: contact.id,
    });
    return insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      status: 'unknown',
      reason: 'worker_lost',
    });
  }

  /** The call of the message's send: begun, no Meta id saved, its payload's fingerprint. */
  async function insertCall(message: InstagramOutgoingMessageFixtureRow) {
    const [row] = await getOperatorDatabase()
      .insert(instagram_send_attempts)
      .values({
        organization_id: organization.id,
        channel_account_id: account.channel_account_id,
        instagram_message_id: message.id,
        automation_id: message.automation_id,
        contact_id: contact.id,
        lane: message.lane,
        count_group: message.lane === 'broadcast' ? 'broadcast' : 'fast',
        started_at: new Date(Date.now() - 30_000),
        call_started_at: new Date(Date.now() - 30_000),
        payload_fingerprint: fingerprintInstagramPayload({
          recipientInstagramUserId: contact.instagram_user_id!,
          text: TEXT,
          attachmentType: null,
        }),
      })
      .returning();
    return row!;
  }

  function echo(providerMessageId: string, echoOccurredAt?: Date) {
    return messageService.matchEchoedMessage({
      scope: scope(),
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      contactInstagramUserId: contact.instagram_user_id!,
      instagramMessageId: providerMessageId,
      withinMinutes: 10,
      echoText: TEXT,
      echoAttachmentType: null,
      ...(echoOccurredAt === undefined ? {} : { echoOccurredAt }),
    });
  }

  function tap(messagePublicId: string) {
    return withAppDatabaseContext({
      scope: scope(),
      callback: (databaseHandle) =>
        messageService.markTappedMessageSent({
          scope: scope(),
          databaseHandle,
          organizationId: organization.id,
          messagePublicId,
        }),
    });
  }

  async function readRecipient(broadcastId: number) {
    const [row] = await getOperatorDatabase()
      .select()
      .from(broadcast_recipients)
      .where(
        and(
          eq(broadcast_recipients.organization_id, organization.id),
          eq(broadcast_recipients.broadcast_id, broadcastId),
        ),
      );
    return row!;
  }

  async function sentNumber(broadcastId: number): Promise<number> {
    const [row] = await getOperatorDatabase()
      .select({ sent: broadcasts.sent })
      .from(broadcasts)
      .where(eq(broadcasts.id, broadcastId));
    return row!.sent;
  }

  /** Her inbox thread's messages from us. */
  async function threadMessages() {
    return operatorQuery<
      Array<{ sender_type: string; instagram_outgoing_message_id: string; text: string | null }>
    >`
      SELECT sender_type, instagram_outgoing_message_id::text, text
      FROM app.instagram_conversation_messages
      WHERE organization_id = ${organization.id} AND sender_type <> 'contact'
      ORDER BY id`;
  }

  async function dmsSent(): Promise<number> {
    const [row] = await operatorQuery<Array<{ total: number }>>`
      SELECT COALESCE(sum(dms_sent), 0)::int AS total FROM app.instagram_analytics_day_counts
      WHERE organization_id = ${organization.id}`;
    return row?.total ?? 0;
  }

  beforeEach(async () => {
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    await insertLanes({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
    });
    contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      full_name: 'Riya',
      tags: ['lead'],
      last_direct_message_received_at: new Date(),
    });
    recordRunMessageResult = vi.fn<InstagramOutgoingMessageRunResultPort>(async () => undefined);
    const conversations = new InstagramConversationMessageService({
      dayCounts: addAnalyticsDayCounts,
    } as unknown as InstagramConversationMessageServiceDependencies);
    messageService = new InstagramOutgoingMessageService({
      recordRunMessageResult,
      recordBroadcastMessageResult: (input) => recipients.recordMessageResult(input),
      recordConversationMessage: (input) => conversations.recordSentMessage(input),
    });
    recipients = new BroadcastRecipientService({ sendingPorts: { instagram: messageService } });
  });

  describeWithHardeningFlags({
    title: 'proved sent late',
    body: () => {
      it('a broadcast message 1 proved sent by her echo adds 1 to the broadcast’s sent, saves message 2, reaches the thread and dms_sent; a second proof changes nothing', async () => {
        const { broadcast, message } = await unknownBroadcastMessage();
        await insertCall(message);

        expect(await echo('mid.broadcast-echo')).toBe('confirmed');

        const messages = await readInstagramOutgoingMessages(organization.id);
        expect(messages).toHaveLength(2);
        expect(messages[0]).toMatchObject({
          status: 'sent',
          reason: null,
          instagram_message_id: 'mid.broadcast-echo',
        });
        expect(messages[1]).toMatchObject({
          broadcast_id: broadcast.id,
          message_number: 2,
          status: 'waiting',
        });
        expect(await readRecipient(broadcast.id)).toMatchObject({ status: 'sent', reason: null });
        expect((await readRecipient(broadcast.id)).sent_at).not.toBeNull();
        expect(await sentNumber(broadcast.id)).toBe(1);
        expect(await threadMessages()).toEqual([
          {
            sender_type: 'broadcast',
            instagram_outgoing_message_id: String(message.id),
            // No text is stored for a message proved sent late.
            text: null,
          },
        ]);
        expect(await dmsSent()).toBe(1);
        expect(recordRunMessageResult).not.toHaveBeenCalled();

        // A second proof — the same echo again, then her tap — changes nothing.
        await echo('mid.broadcast-echo');
        expect(await tap(message.public_id)).toBe(false);
        expect(await readInstagramOutgoingMessages(organization.id)).toHaveLength(2);
        expect(await sentNumber(broadcast.id)).toBe(1);
        expect(await threadMessages()).toHaveLength(1);
        expect(await dmsSent()).toBe(1);
      });

      it('an automation DM proved sent by Meta’s id written late reaches its run, the thread and dms_sent once (writeProviderMessageId)', async () => {
        const message = await unknownAutomationMessage();
        const call = await insertCall(message);
        const recordId = () =>
          messageService.recordProviderMessageId({
            scope: scope(),
            key: keyOf(message),
            attempt: { organizationId: organization.id, id: call.id, startedAt: call.started_at },
            channelAccountId: account.channel_account_id,
            providerMessageId: 'mid.late-id',
          });

        expect(await recordId()).toBe('written');

        expect((await readInstagramOutgoingMessages(organization.id))[0]).toMatchObject({
          status: 'sent',
          instagram_message_id: 'mid.late-id',
        });
        expect(recordRunMessageResult).toHaveBeenCalledTimes(1);
        expect(recordRunMessageResult.mock.calls[0]?.[0]).toMatchObject({
          messagePublicId: message.public_id,
          result: 'sent',
        });
        expect(await threadMessages()).toEqual([
          {
            sender_type: 'automation',
            instagram_outgoing_message_id: String(message.id),
            text: null,
          },
        ]);
        expect(await dmsSent()).toBe(1);

        expect(await recordId()).toBe('kept');
        expect(await echo('mid.late-id')).not.toBe('duplicate');
        expect(recordRunMessageResult).toHaveBeenCalledTimes(1);
        expect(await threadMessages()).toHaveLength(1);
        expect(await dmsSent()).toBe(1);
      });

      it('her tap proving it while Meta’s id is written late reports it once (the id write waits on the tap’s lock — Close review)', async () => {
        const message = await unknownAutomationMessage();
        const call = await insertCall(message);
        let releaseTap: () => void = () => undefined;
        const tapMayCommit = new Promise<void>((resolve) => {
          releaseTap = resolve;
        });
        let isTapped: (moved: boolean) => void = () => undefined;
        const tapMoved = new Promise<boolean>((resolve) => {
          isTapped = resolve;
        });
        // Her tap's unit moves the row `unknown` → `sent` (no Meta id) and holds its commit.
        const tapUnit = withAppDatabaseContext({
          scope: scope(),
          callback: async (databaseHandle) => {
            const moved = await messageService.markTappedMessageSent({
              scope: scope(),
              databaseHandle,
              organizationId: organization.id,
              messagePublicId: message.public_id,
            });
            isTapped(moved);
            await tapMayCommit;
            return moved;
          },
        });
        expect(await tapMoved).toBe(true);

        // Meta's id arrives meanwhile: its unit waits on the tap's row lock …
        const idWrite = messageService.recordProviderMessageId({
          scope: scope(),
          key: keyOf(message),
          attempt: { organizationId: organization.id, id: call.id, startedAt: call.started_at },
          channelAccountId: account.channel_account_id,
          providerMessageId: 'mid.after-tap',
        });
        await waitForBlockedMessageWrite();
        // … and goes on once the tap commits.
        releaseTap();

        expect(await tapUnit).toBe(true);
        expect(await idWrite).toBe('written');
        expect((await readInstagramOutgoingMessages(organization.id))[0]).toMatchObject({
          status: 'sent',
          instagram_message_id: 'mid.after-tap',
        });
        // One report — the tap's: one thread copy, one `dms_sent`, the run told once (by the tap,
        // fix-late-send-proof B2), not again by the id.
        expect(await threadMessages()).toHaveLength(1);
        expect(await dmsSent()).toBe(1);
        expect(recordRunMessageResult).toHaveBeenCalledTimes(1);
      });

      it('an automation DM proved sent by her tap reaches its run, the thread and dms_sent; a second tap changes nothing (fix-late-send-proof B2, AC-2)', async () => {
        const message = await unknownAutomationMessage();

        expect(await tap(message.public_id)).toBe(true);

        expect((await readInstagramOutgoingMessages(organization.id))[0]?.status).toBe('sent');
        // The run hears `sent` before the engine takes the same tap — so the tap answers a sent
        // message instead of sending the `unknown` step once more (D17).
        expect(recordRunMessageResult).toHaveBeenCalledTimes(1);
        expect(recordRunMessageResult.mock.calls[0]?.[0]).toMatchObject({
          messagePublicId: message.public_id,
          result: 'sent',
        });
        expect(await threadMessages()).toEqual([
          {
            sender_type: 'automation',
            instagram_outgoing_message_id: String(message.id),
            text: null,
          },
        ]);
        expect(await dmsSent()).toBe(1);

        expect(await tap(message.public_id)).toBe(false);
        expect(recordRunMessageResult).toHaveBeenCalledTimes(1);
        expect(await threadMessages()).toHaveLength(1);
        expect(await dmsSent()).toBe(1);
      });

      it('her tap proving it before its echo: the echo adds Meta’s id and is ours — one thread copy, reported once (Close verify)', async () => {
        const message = await unknownAutomationMessage();
        await insertCall(message);

        expect(await tap(message.public_id)).toBe(true);
        // Not `none`: the intake would store it as a hand-typed message and start her quiet time.
        expect(await echo('mid.after-tap')).toBe('confirmed');

        expect((await readInstagramOutgoingMessages(organization.id))[0]).toMatchObject({
          status: 'sent',
          instagram_message_id: 'mid.after-tap',
        });
        // Told once, by the tap; the echo only adds Meta's id.
        expect(recordRunMessageResult).toHaveBeenCalledTimes(1);
        expect(await threadMessages()).toHaveLength(1);
        expect(await dmsSent()).toBe(1);
      });

      it('an echo processed 23 minutes late is matched by its own time, not the processing time (fix-late-send-proof B3, AC-3)', async () => {
        const message = await unknownAutomationMessage();
        const sentAt = new Date(Date.now() - 23 * 60_000);
        // Its send began 23 minutes ago and timed out `unknown` 10 seconds later.
        await operatorQuery`
          UPDATE app.instagram_outgoing_messages
          SET created_at = ${new Date(sentAt.getTime() - 1_000)},
            updated_at = ${new Date(sentAt.getTime() + 10_000)}
          WHERE organization_id = ${organization.id} AND id = ${message.id}`;
        const call = await insertCall(message);
        await operatorQuery`
          UPDATE app.instagram_send_attempts SET started_at = ${sentAt}, call_started_at = ${sentAt}
          WHERE organization_id = ${organization.id} AND id = ${call.id}`;

        // An echo whose own time is now (23 minutes after the send) is outside the window.
        expect(await echo('mid.not-ours')).toBe('none');
        // Meta's echo came 4 seconds after the send; a webhook backlog brings it only now.
        expect(await echo('mid.late-echo', new Date(sentAt.getTime() + 4_000))).toBe('confirmed');

        expect((await readInstagramOutgoingMessages(organization.id))[0]).toMatchObject({
          status: 'sent',
          instagram_message_id: 'mid.late-echo',
        });
        expect(recordRunMessageResult).toHaveBeenCalledTimes(1);
        expect(await threadMessages()).toHaveLength(1);
      });

      it('the late echo of a question her next message re-opened to `waiting` is ours, never `none`: it settles `sent`, the re-ask is not sent (fix-unknown-question-reask B5, AC-3)', async () => {
        const automation = await insertAutomation({
          organizationId: organization.id,
          channelAccountId: account.channel_account_id,
          status: 'live',
        });
        const run = await insertAutomationRun({
          organizationId: organization.id,
          automationId: automation.id,
          contactId: contact.id,
        });
        // TB-39: the phone question timed out `unknown`; her answer came before its echo, and the
        // run's D17 re-ask put the row back to `waiting` (asks 1, no Meta id).
        const message = await insertInstagramOutgoingMessage({
          run,
          channelAccountId: account.channel_account_id,
          message_type: 'phone_question',
          message_number: null,
          status: 'waiting',
          reason: null,
          asks: 1,
        });
        await insertCall(message);

        const matched = await echo('mid.question-echo');

        if (env.SEND_FENCE_ENABLED) {
          // Fence on: the fingerprint finds the earlier call — held, then net 3 settles the re-ask.
          expect(matched).toBe('held');
          expect(await messageService.settleProvenResend({ scope: scope(), message })).toBe(true);
        } else {
          expect(matched).toBe('confirmed');
          // Told once, as any late proof: the run hears `sent` for the question.
          expect(recordRunMessageResult).toHaveBeenCalledTimes(1);
          expect(recordRunMessageResult.mock.calls[0]?.[0]).toMatchObject({
            messagePublicId: message.public_id,
            step: 'phone',
            result: 'sent',
          });
          expect(await threadMessages()).toEqual([
            {
              sender_type: 'automation',
              instagram_outgoing_message_id: String(message.id),
              text: null,
            },
          ]);
        }
        expect((await readInstagramOutgoingMessages(organization.id))[0]).toMatchObject({
          status: 'sent',
          instagram_message_id: 'mid.question-echo',
          not_before: null,
        });
      });

      it('an echo with only a never-sent `waiting` row of hers (asks 0) is still the owner’s (`none`)', async () => {
        const automation = await insertAutomation({
          organizationId: organization.id,
          channelAccountId: account.channel_account_id,
          status: 'live',
        });
        const run = await insertAutomationRun({
          organizationId: organization.id,
          automationId: automation.id,
          contactId: contact.id,
        });
        await insertInstagramOutgoingMessage({
          run,
          channelAccountId: account.channel_account_id,
          status: 'waiting',
          reason: null,
        });

        expect(await echo('mid.owner-typed')).toBe('none');
        expect((await readInstagramOutgoingMessages(organization.id))[0]?.status).toBe('waiting');
        expect(recordRunMessageResult).not.toHaveBeenCalled();
      });

      it('a re-opened `waiting` row among two candidates is never `none` — nothing settled, nothing taken over (fence off)', async () => {
        if (env.SEND_FENCE_ENABLED) return;
        const first = await unknownAutomationMessage();
        await operatorQuery`
          UPDATE app.instagram_outgoing_messages SET status = 'waiting', reason = NULL, asks = 1
          WHERE organization_id = ${organization.id} AND id = ${first.id}`;
        await unknownAutomationMessage();

        expect(await echo('mid.unclear')).toBe('in_flight');
        const messages = await readInstagramOutgoingMessages(organization.id);
        expect(messages.map((row) => row.status)).toEqual(['waiting', 'unknown']);
        expect(recordRunMessageResult).not.toHaveBeenCalled();
      });

      it('a stuck send the repair settles sent by Meta’s id, with no text, still reaches the thread and dms_sent', async () => {
        const automation = await insertAutomation({
          organizationId: organization.id,
          channelAccountId: account.channel_account_id,
          status: 'live',
        });
        const run = await insertAutomationRun({
          organizationId: organization.id,
          automationId: automation.id,
          contactId: contact.id,
        });
        const message = await insertInstagramOutgoingMessage({
          run,
          channelAccountId: account.channel_account_id,
          status: 'sending',
          reason: null,
          sending_at: new Date(Date.now() - 180_000),
        });

        const saved = await messageService.saveSendResult({
          scope: scope(),
          key: keyOf(message),
          attempt: null,
          status: 'sent',
          reason: null,
          instagramMessageId: 'mid.repair',
          errorCode: null,
          errorSubcode: null,
          resultGroup: 'sent',
          httpStatus: null,
          durationMilliseconds: null,
        });

        expect(saved?.status).toBe('sent');
        expect(await threadMessages()).toEqual([
          {
            sender_type: 'automation',
            instagram_outgoing_message_id: String(message.id),
            text: null,
          },
        ]);
        expect(await dmsSent()).toBe(1);
      });
    },
  });
});

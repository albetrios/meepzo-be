import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  describeWithHardeningFlags,
  setHardeningFlags,
} from '@/tests/helpers/hardening-flags.helper.js';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import type { AutomationRunChannelAccount } from '@/domains/app/sub-domains/channel-account/channel-account.types.js';
import { ContactRepository } from '@/domains/app/sub-domains/contact/contact.repository.js';
import { ContactService } from '@/domains/app/sub-domains/contact/contact.service.js';
import { AutomationCountRepository } from '@/domains/app/sub-domains/automation/automation-count.repository.js';
import { AutomationCountService } from '@/domains/app/sub-domains/automation/automation-count.service.js';
import { AutomationReplyStateRepository } from '@/domains/app/sub-domains/automation/automation-reply-state.repository.js';
import { AutomationReplyStateService } from '@/domains/app/sub-domains/automation/automation-reply-state.service.js';
import { AutomationRunService } from '@/domains/app/sub-domains/automation/automation-run/automation-run.service.js';
import { InstagramOutgoingMessageService } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.service.js';
import { InstagramSendingRepairService } from '@/domains/app/sub-domains/instagram-sending/instagram-sending-repair.service.js';
import { InstagramSendLaneRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.repository.js';
import { InstagramSendLaneService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.service.js';
import { InstagramSendStopRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-stop.repository.js';
import type { enqueueInstagramSendLaneTurn } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-send-slow.queue.js';
import { instagramSendFastMessageJobId } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-send-fast.queue.js';
import {
  INSTAGRAM_SEND_CORE_SETTINGS,
  type InstagramSendLane,
} from '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js';
import type { InstagramOutgoingMessageChannel } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.constants.js';
import {
  insertLanes,
  readLaneRows,
} from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import {
  type ContactFixtureRow,
  insertContact,
  insertInstagramAccount,
  readContactRow,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import {
  insertAutomationRun,
  nextInstagramObjectId,
  readRunRow,
} from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  insertInstagramOutgoingMessage,
  readInstagramOutgoingMessages,
  readInstagramSendAttempts,
} from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import { automation_run_open_keys } from '@/domains/app/sub-domains/automation/automation-run/automation-run-open-key.schema.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { entitlementServiceOf } from '@/domains/app/__tests__/factories/entitlement.factory.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Instagram's messages against the database (feat-instagram-dm-sending routes-final § 6.B — SNC13,
 * SNC14; AC-7.2–AC-7.9, AC-7.13): the run engine saving through the real `ChannelSendingPort`, the
 * lane rule (a private reply vs a DM — P133), every status move (claim, result save, cancel, skip,
 * lane move), an `unknown` never sent again by itself, the own-echo lookup, and the failed-message
 * summary and retry with each reason it cannot go. Every unit runs in the organization's own job
 * scope (`pnpm test:rls-role` safe).
 */

const HOUR = 60 * 60 * 1000;

describe('InstagramOutgoingMessageService (database)', () => {
  let organization: { id: number; public_id: string };
  let account: { id: number; public_id: string; channel_account_id: number };
  let contact: ContactFixtureRow;
  let engine: AutomationRunService;
  let messages: InstagramOutgoingMessageService;
  /** The lanes' idle-lane wake the service calls after a slow / reply save (SN1); unset = not wired. */
  let markIdleLaneDue: InstagramSendLaneService['markIdleLaneDue'] | undefined;

  const scope = () => PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id });

  beforeEach(async () => {
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      username: 'riya.k',
    });
    markIdleLaneDue = undefined;
    messages = new InstagramOutgoingMessageService({
      recordRunMessageResult: (input) => engine.recordMessageResult(input),
      recordBroadcastMessageResult: async () => undefined,
      markIdleLaneDue: async (input) => markIdleLaneDue?.(input),
    });
    const runAccount = (): AutomationRunChannelAccount => ({
      organizationId: organization.id,
      id: account.channel_account_id,
      public_id: account.public_id,
      channel: 'instagram',
      connection_status: 'connected',
      is_automation_enabled: true,
      time_zone: 'UTC',
      is_comment_reply_trigger_enabled: true,
      is_once_per_person_per_post_enabled: true,
    });
    engine = new AutomationRunService({
      channelAccountService: {
        readAutomationRunAccount: async ({ channelAccountPublicId }) =>
          channelAccountPublicId === account.public_id ? runAccount() : null,
      },
      contactService: new ContactService(
        new ContactRepository(),
        {} as OrganizationService,
        [],
        async () => null,
      ),
      entitlementService: entitlementServiceOf({ features: null }),
      countService: new AutomationCountService(new AutomationCountRepository()),
      replyStateService: new AutomationReplyStateService(new AutomationReplyStateRepository()),
      sendingPorts: { instagram: messages },
      drawInteger: () => 0,
    });
  });

  async function commentOn(who: ContactFixtureRow) {
    const commentId = nextInstagramObjectId();
    const fresh = await readContactRow(who.id);
    await engine.startCommentRun({
      scope: scope(),
      channelAccountPublicId: account.public_id,
      contact: fresh!,
      event: {
        eventKey: `comment:${commentId}`,
        eventId: commentId,
        occurredAt: new Date(),
        isLastAttempt: false,
      },
      kind: 'comment',
      commentId,
      mediaId: '17900000000000001',
      parentCommentId: null,
      text: 'guide please',
      commenterUsername: who.username ?? 'someone',
    });
  }

  async function liveCommentAutomation() {
    return insertAutomation({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      status: 'live',
      keywords: ['guide'],
      steps: {
        hello: {
          on: true,
          versions: [{ text: 'Hi!', buttons: [{ title: 'Go', action: 'next' }] }],
        },
        messages: [{ kind: 'text', wait_minutes: 0, text: 'Here it is' }],
      },
    });
  }

  function keyOf(row: { public_id: string; automation_run_started_at: Date }) {
    return {
      organizationId: organization.id,
      publicId: row.public_id,
      automationRunStartedAt: row.automation_run_started_at,
    };
  }

  describe('the lane rule (SN22, P133)', () => {
    it("saves a comment's opening DM with her chat closed as a waiting private reply in the slow lane", async () => {
      await liveCommentAutomation();
      await commentOn(contact);
      const [row] = await readInstagramOutgoingMessages(organization.id);
      expect(row).toMatchObject({
        message_type: 'opening_message',
        lane: 'slow',
        channel: 'private_reply',
        status: 'waiting',
        is_counted_as_direct_message: true,
        version_number: 1,
      });
      expect(row!.public_id).toMatch(/^igm_[a-z0-9]{21}$/);
      expect(row!.not_before).not.toBeNull();
    });

    it('saves it as a plain DM in the fast lane while her chat is open', async () => {
      await liveCommentAutomation();
      const chatting = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        username: 'open.chat',
        last_direct_message_received_at: new Date(Date.now() - HOUR),
      });
      await commentOn(chatting);
      const [row] = await readInstagramOutgoingMessages(organization.id);
      expect(row).toMatchObject({ lane: 'fast', channel: 'direct', status: 'waiting' });
    });

    it('answers skipped window_closed for a DM step whose chat is closed, writing nothing', async () => {
      const automation = await liveCommentAutomation();
      const run = await insertAutomationRun({
        organizationId: organization.id,
        automationId: automation.id,
        contactId: contact.id,
      });
      const result = await withAppDatabaseContext({
        scope: scope(),
        callback: (databaseHandle) =>
          messages.saveWaitingMessage({
            databaseHandle,
            organizationId: organization.id,
            channelAccountId: account.channel_account_id,
            contactId: contact.id,
            source: {
              automationId: automation.id,
              automationRunId: run.id,
              automationRunStartedAt: run.started_at,
            },
            step: 'messages',
            messageNumber: 1,
            versionNumber: null,
            wordingNumber: null,
            messageKind: 'text',
            content: { stepPath: 'steps.messages.0', uploadPublicIds: [] },
            notBefore: null,
            triggerOccurredAt: run.trigger_occurred_at,
            answersEventId: null,
          }),
      });
      expect(result).toEqual({ messagePublicId: null, status: 'skipped', reason: 'window_closed' });
      expect(await readInstagramOutgoingMessages(organization.id)).toEqual([]);
    });
  });

  describe("a fast message's wait and its ticket after commit (plan §30.2 step 13, §30.12; ROUTE row R44)", () => {
    type Ticket = {
      instagramMessagePublicId: string;
      tries: number;
      delayMilliseconds?: number | undefined;
    };

    async function saveFast({
      tickets,
      answerDelay,
      isExtraDelayAllowed,
      waitMilliseconds,
      isWithoutScope = false,
      isRolledBack = false,
    }: {
      tickets: Ticket[];
      answerDelay?: 'answer' | 'next' | 'none';
      isExtraDelayAllowed?: boolean;
      waitMilliseconds?: number;
      isWithoutScope?: boolean;
      isRolledBack?: boolean;
    }) {
      const fastMessages = new InstagramOutgoingMessageService({
        recordRunMessageResult: async () => undefined,
        recordBroadcastMessageResult: async () => undefined,
        enqueueFastMessage: async (ticket) => {
          tickets.push(ticket);
        },
      });
      const chatting = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        username: `chat.${String(tickets.length)}.${String(Date.now())}`,
        last_direct_message_received_at: new Date(),
      });
      const automation = await liveCommentAutomation();
      const run = await insertAutomationRun({
        organizationId: organization.id,
        automationId: automation.id,
        contactId: chatting.id,
      });
      const savedAt = Date.now();
      const ticketsBefore = tickets.length;
      const save = withAppDatabaseContext({
        scope: scope(),
        callback: async (databaseHandle) => {
          const result = await fastMessages.saveWaitingMessage({
            databaseHandle,
            organizationId: organization.id,
            channelAccountId: account.channel_account_id,
            contactId: chatting.id,
            source: {
              automationId: automation.id,
              automationRunId: run.id,
              automationRunStartedAt: run.started_at,
            },
            step: 'messages',
            messageNumber: 1,
            versionNumber: null,
            wordingNumber: null,
            messageKind: 'text',
            content: { stepPath: 'steps.messages.0', uploadPublicIds: [] },
            notBefore: null,
            triggerOccurredAt: run.trigger_occurred_at,
            answersEventId: null,
            ...(isWithoutScope ? {} : { scope: scope() }),
            answerDelay,
            isExtraDelayAllowed,
            waitMilliseconds,
          });
          // No ticket inside the unit: the row is not committed yet.
          expect(tickets).toHaveLength(ticketsBefore);
          if (isRolledBack) throw new Error('rolled back');
          return result;
        },
      });
      if (isRolledBack) {
        await expect(save).rejects.toThrow('rolled back');
        return null;
      }
      const result = await save;
      const row = (await readInstagramOutgoingMessages(organization.id)).find(
        (candidate) => candidate.public_id === result.messagePublicId,
      )!;
      return { row, delay: row.not_before!.getTime() - savedAt };
    }

    it('waits a random 500–2,000 ms and adds its ticket `fast-<igm_…>-0` after the commit (AC-17.5)', async () => {
      const tickets: Ticket[] = [];
      const saved = await saveFast({ tickets });
      expect(saved!.delay).toBeGreaterThanOrEqual(480);
      expect(saved!.delay).toBeLessThanOrEqual(2_100);
      expect(tickets).toEqual([
        expect.objectContaining({ instagramMessagePublicId: saved!.row.public_id, tries: 0 }),
      ]);
      expect(tickets[0]!.delayMilliseconds).toBeLessThanOrEqual(2_000);
    });

    it('goes at once after a follow check (`none`), and adds no ticket without the job scope or after a rollback', async () => {
      const tickets: Ticket[] = [];
      const saved = await saveFast({ tickets, answerDelay: 'none' });
      expect(saved!.delay).toBeLessThanOrEqual(50);
      expect(tickets).toHaveLength(1);
      await saveFast({ tickets, isWithoutScope: true });
      await saveFast({ tickets, isRolledBack: true });
      expect(tickets).toHaveLength(1);
    });

    it("adds the account's extra delay to her first answer only on a plan with it, cut at 25 s (PRO, plan §30.12)", async () => {
      const setDelay = (min: number, max: number) => operatorQuery`
        INSERT INTO app.instagram_account_settings
          (organization_id, channel_account_id, extra_delay_seconds_min, extra_delay_seconds_max)
        VALUES (${organization.id}, ${account.channel_account_id}, ${min}, ${max})
        ON CONFLICT (organization_id, channel_account_id) DO UPDATE
          SET extra_delay_seconds_min = ${min}, extra_delay_seconds_max = ${max}`;
      await setDelay(3, 8);
      const tickets: Ticket[] = [];
      const answer = await saveFast({ tickets, answerDelay: 'answer', isExtraDelayAllowed: true });
      expect(answer!.delay).toBeGreaterThanOrEqual(3_480);
      expect(answer!.delay).toBeLessThanOrEqual(10_100);
      const withoutPlan = await saveFast({
        tickets,
        answerDelay: 'answer',
        isExtraDelayAllowed: false,
      });
      expect(withoutPlan!.delay).toBeLessThanOrEqual(2_100);
      const later = await saveFast({ tickets, answerDelay: 'next', isExtraDelayAllowed: true });
      expect(later!.delay).toBeLessThanOrEqual(2_100);
      await setDelay(20, 20);
      const capped = await saveFast({ tickets, answerDelay: 'answer', isExtraDelayAllowed: true });
      expect(capped!.delay).toBeGreaterThanOrEqual(20_480);
      expect(capped!.delay).toBeLessThanOrEqual(25_100);
    });

    it("holds a hello's own wait on top of the answer delay and the account's extra delay (feat-automation-messages AM6, M-D10, A-5)", async () => {
      await operatorQuery`
        INSERT INTO app.instagram_account_settings
          (organization_id, channel_account_id, extra_delay_seconds_min, extra_delay_seconds_max)
        VALUES (${organization.id}, ${account.channel_account_id}, 3, 8)
        ON CONFLICT (organization_id, channel_account_id) DO UPDATE
          SET extra_delay_seconds_min = 3, extra_delay_seconds_max = 8`;
      const tickets: Ticket[] = [];
      const slow = await saveFast({
        tickets,
        answerDelay: 'answer',
        isExtraDelayAllowed: true,
        waitMilliseconds: 300_000,
      });
      expect(slow!.delay).toBeGreaterThanOrEqual(303_480);
      expect(slow!.delay).toBeLessThanOrEqual(310_100);
      expect(tickets.at(-1)!.delayMilliseconds).toBeGreaterThanOrEqual(303_000);
      const atOnce = await saveFast({ tickets, answerDelay: 'next', waitMilliseconds: 0 });
      expect(atOnce!.delay).toBeLessThanOrEqual(2_100);
    });
  });

  describe("a reopened fast message's ticket id and its stuck re-send, whatever the hardening flags (fix-instagram-automation-test-run SN2, AC-2; fix-reopen-stale-meta-id AC-2)", () => {
    let restoreFlags: () => void = () => undefined;

    afterEach(() => {
      restoreFlags();
    });

    /**
     * A `sent` / `unknown` fast message of a chatting contact, saved again at its run place: the
     * reopen under test. Answers the service (its after-commit tickets collected) and the first row.
     */
    async function reopenFastMessage({
      status,
      isOn,
    }: {
      status: 'sent' | 'unknown';
      isOn: boolean;
    }) {
      restoreFlags = setHardeningFlags({ isOn });
      await insertLanes({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
      });
      const tickets: Array<Parameters<typeof instagramSendFastMessageJobId>[0]> = [];
      const fastMessages = new InstagramOutgoingMessageService({
        recordRunMessageResult: async () => undefined,
        recordBroadcastMessageResult: async () => undefined,
        enqueueFastMessage: async (ticket) => {
          tickets.push(ticket);
        },
      });
      const chatting = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        username: 'chat.reopen',
        last_direct_message_received_at: new Date(),
      });
      const automation = await liveCommentAutomation();
      const run = await insertAutomationRun({
        organizationId: organization.id,
        automationId: automation.id,
        contactId: chatting.id,
      });
      const first = await insertInstagramOutgoingMessage({
        run,
        channelAccountId: account.channel_account_id,
        status,
        reason: status === 'sent' ? null : 'no_answer',
        sent_at: status === 'sent' ? new Date() : null,
        instagram_message_id: status === 'sent' ? 'mid.first' : null,
      });
      const saved = await withAppDatabaseContext({
        scope: scope(),
        callback: (databaseHandle) =>
          fastMessages.saveWaitingMessage({
            databaseHandle,
            organizationId: organization.id,
            channelAccountId: account.channel_account_id,
            contactId: chatting.id,
            source: {
              automationId: automation.id,
              automationRunId: run.id,
              automationRunStartedAt: run.started_at,
            },
            step: 'messages',
            messageNumber: 1,
            versionNumber: null,
            wordingNumber: null,
            messageKind: 'text',
            content: { stepPath: 'steps.messages.0', uploadPublicIds: [] },
            notBefore: null,
            triggerOccurredAt: run.trigger_occurred_at,
            answersEventId: null,
            scope: scope(),
            answerDelay: 'none',
          }),
      });
      expect(saved).toEqual({ messagePublicId: first.public_id, status: 'waiting' });
      return { fastMessages, tickets, first };
    }

    function repairFor(messageService: InstagramOutgoingMessageService) {
      const repairTickets: Array<Parameters<typeof instagramSendFastMessageJobId>[0]> = [];
      const repair = new InstagramSendingRepairService({
        jobScopeFor: (organizationPublicId) => PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
        messageService,
        gateService: { readGateOneCount: async () => 0 },
        addLaneTurns: async (laneTickets) => ({ added: laneTickets.length }),
        addFastMessages: async (fastTickets) => {
          repairTickets.push(...fastTickets);
          return { added: fastTickets.length };
        },
        runInDatabaseSlot: (callback) => callback(),
      });
      return { repair, repairTickets };
    }

    it.each([
      { status: 'sent' as const, isOn: false },
      { status: 'sent' as const, isOn: true },
      { status: 'unknown' as const, isOn: false },
      { status: 'unknown' as const, isOn: true },
    ])(
      'a $status row saved again gets `fast-<igm_…>-r1-0` after the commit, the repair the same id (hardening flags on: $isOn)',
      async ({ status, isOn }) => {
        const { fastMessages, tickets, first } = await reopenFastMessage({ status, isOn });
        const [row] = await readInstagramOutgoingMessages(organization.id);
        // Clearing Meta's old id stays the fenced send's (SNM2): with the flag off the echo lookups
        // still know it, and the stuck-send repair never takes it as proof (fix-reopen-stale-meta-id P-D9).
        expect(row).toMatchObject({
          status: 'waiting',
          tries: 0,
          asks: 1,
          instagram_message_id: status === 'sent' && !isOn ? 'mid.first' : null,
        });
        expect(tickets).toHaveLength(1);
        const afterCommitId = instagramSendFastMessageJobId(tickets[0]!);
        expect(afterCommitId).toBe(`fast-${first.public_id}-r1-0`);

        // The ticket lost: the repair's late-message duty re-adds it under the same id.
        await operatorQuery`
          UPDATE app.instagram_outgoing_messages SET not_before = now() - interval '5 minutes'
          WHERE organization_id = ${organization.id} AND id = ${first.id}`;
        const { repair, repairTickets } = repairFor(fastMessages);
        await repair.repairLostTurns({ now: new Date(), isBudgetSpent: () => false });
        expect(repairTickets.map((ticket) => instagramSendFastMessageJobId(ticket))).toEqual([
          afterCommitId,
        ]);
      },
    );

    it.each([{ isOn: false }, { isOn: true }])(
      'a reopened sent message whose re-send is stuck past the lease is never settled sent with the old Meta id (fix-reopen-stale-meta-id AC-2; hardening flags on: $isOn)',
      async ({ isOn }) => {
        const { fastMessages, first } = await reopenFastMessage({ status: 'sent', isOn });
        const [reopened] = await readInstagramOutgoingMessages(organization.id);
        const claimed = await fastMessages.claimMessage({
          scope: scope(),
          key: keyOf(first),
          lane: reopened!.lane as InstagramSendLane,
          channel: reopened!.channel as InstagramOutgoingMessageChannel | null,
          countGroup: 'fast',
        });
        expect(claimed).not.toBeNull();

        // The worker dies before the result save: the repair runs once the claim's lease has passed.
        const { repair } = repairFor(fastMessages);
        const afterLease = new Date(
          Date.now() + (INSTAGRAM_SEND_CORE_SETTINGS.leaseSeconds + 60) * 1000,
        );
        await repair.settleStuckSends({ now: afterLease, isBudgetSpent: () => false });

        const [settled] = await readInstagramOutgoingMessages(organization.id);
        // Flag off: the call may have begun and its answer was lost → unknown, never sent again by
        // itself (D17). Flag on: the claim's attempt shows no call began → waiting again (SNM6).
        // Either way never `sent` with the earlier send's id.
        expect(settled).toMatchObject({
          instagram_message_id: null,
          ...(isOn
            ? { status: 'waiting', reason: null }
            : { status: 'unknown', reason: 'worker_lost' }),
        });
      },
    );
  });

  describeWithHardeningFlags({
    title:
      'a slow / reply save wakes its idle lane after the commit (fix-instagram-automation-test-run SN1, AC-1)',
    body: () => {
      const lanes = new InstagramSendLaneService(
        new InstagramSendLaneRepository(),
        new InstagramSendStopRepository(),
      );

      async function laneOf(lane: string) {
        return (await readLaneRows(account.channel_account_id)).find((row) => row.lane === lane)!;
      }

      it("a comment start's private reply and then its public reply get their lane's turn ticket at save, no repair", async () => {
        await insertLanes({
          organizationId: organization.id,
          channelAccountId: account.channel_account_id,
        });
        const laneTickets: Array<Parameters<typeof enqueueInstagramSendLaneTurn>[0]> = [];
        markIdleLaneDue = (input) =>
          lanes.markIdleLaneDue({
            ...input,
            enqueueLaneTurn: async (ticket) => {
              laneTickets.push(ticket);
            },
          });
        await insertAutomation({
          organizationId: organization.id,
          channelAccountId: account.channel_account_id,
          status: 'live',
          keywords: ['guide'],
          is_public_reply_enabled: true,
          public_reply_texts: ['Sent you a DM!'],
          steps: {
            hello: {
              on: true,
              versions: [{ text: 'Hi!', buttons: [{ title: 'Go', action: 'next' }] }],
            },
            messages: [{ kind: 'text', wait_minutes: 0, text: 'Here it is' }],
          },
        });

        await commentOn(contact);

        const [privateReply] = await readInstagramOutgoingMessages(organization.id);
        expect(privateReply).toMatchObject({ lane: 'slow', status: 'waiting' });
        const slow = await laneOf('slow');
        expect(slow).toMatchObject({ state: 'ready', turn_number: '1' });
        expect(
          Math.abs(slow.next_run_at!.getTime() - privateReply!.not_before!.getTime()),
        ).toBeLessThan(1_000);
        expect(laneTickets).toEqual([
          expect.objectContaining({
            organizationPublicId: organization.public_id,
            channelAccountPublicId: account.public_id,
            lane: 'slow',
            turnNumber: 1,
          }),
        ]);
        expect(laneTickets[0]!.delayMilliseconds).toBeLessThanOrEqual(
          Math.max(privateReply!.not_before!.getTime() - Date.now(), 0) + 1_000,
        );

        // The hello sent: the engine saves the public reply in the result's commit.
        const claimed = await messages.claimMessage({
          scope: scope(),
          key: keyOf(privateReply!),
          lane: 'slow',
          channel: 'private_reply',
          countGroup: 'open',
        });
        await messages.saveSendResult({
          scope: scope(),
          key: keyOf(privateReply!),
          attempt: { organizationId: organization.id, ...claimed!.attempt },
          status: 'sent',
          reason: null,
          instagramMessageId: 'aWdfZAG1mid101',
          errorCode: null,
          errorSubcode: null,
          resultGroup: 'sent',
          httpStatus: 200,
          durationMilliseconds: 300,
        });
        const publicReply = (await readInstagramOutgoingMessages(organization.id)).find(
          (row) => row.channel === 'comment_reply',
        );
        expect(publicReply).toMatchObject({ lane: 'reply', status: 'waiting' });
        expect(await laneOf('reply')).toMatchObject({ state: 'ready', turn_number: '1' });
        expect(laneTickets.map((ticket) => [ticket.lane, ticket.turnNumber])).toEqual([
          ['slow', 1],
          ['reply', 1],
        ]);
      });

      it('a sleeping lane is never woken earlier than its next run, nor a working one touched', async () => {
        await insertLanes({
          organizationId: organization.id,
          channelAccountId: account.channel_account_id,
        });
        await operatorQuery`
          UPDATE app.instagram_send_lanes SET state = 'sleeping', next_run_at = now() + interval '40 seconds',
            turn_number = 3, wait_reason = 'gap'
          WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
        const laneTickets: Array<Parameters<typeof enqueueInstagramSendLaneTurn>[0]> = [];
        markIdleLaneDue = (input) =>
          lanes.markIdleLaneDue({
            ...input,
            enqueueLaneTurn: async (ticket) => {
              laneTickets.push(ticket);
            },
          });
        await liveCommentAutomation();
        const sleepingBefore = await laneOf('slow');

        await commentOn(contact);

        expect(await laneOf('slow')).toEqual(sleepingBefore);
        await operatorQuery`
          UPDATE app.instagram_send_lanes
          SET state = 'working', working_turn = 3, lease_until = now() + interval '1 minute',
            next_run_at = NULL
          WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
        const workingBefore = await laneOf('slow');
        const other = await insertContact({
          organizationId: organization.id,
          instagramAccountId: account.id,
          username: 'second.commenter',
        });

        await commentOn(other);

        expect(await laneOf('slow')).toEqual(workingBefore);
        expect(laneTickets).toEqual([]);
        expect(
          (await readInstagramOutgoingMessages(organization.id)).filter(
            (row) => row.lane === 'slow' && row.status === 'waiting',
          ),
        ).toHaveLength(2);
      });
    },
  });

  describe('status moves (SN16, SNC13)', () => {
    it('claims a waiting row once, saves its result once and moves the run on (sent)', async () => {
      await liveCommentAutomation();
      await commentOn(contact);
      const [waiting] = await readInstagramOutgoingMessages(organization.id);
      const claimed = await messages.claimMessage({
        scope: scope(),
        key: keyOf(waiting!),
        lane: 'slow',
        channel: 'private_reply',
        countGroup: 'open',
      });
      expect(claimed?.message.status).toBe('sending');
      // A second claim of the same row misses: it is no longer waiting.
      expect(
        await messages.claimMessage({
          scope: scope(),
          key: keyOf(waiting!),
          lane: 'slow',
          channel: 'private_reply',
          countGroup: 'open',
        }),
      ).toBeNull();
      const saved = await messages.saveSendResult({
        scope: scope(),
        key: keyOf(waiting!),
        attempt: { organizationId: organization.id, ...claimed!.attempt },
        status: 'sent',
        reason: null,
        instagramMessageId: 'aWdfZAG1mid001',
        errorCode: null,
        errorSubcode: null,
        resultGroup: 'sent',
        httpStatus: 200,
        durationMilliseconds: 420,
      });
      expect(saved).toMatchObject({ status: 'sent', instagram_message_id: 'aWdfZAG1mid001' });
      expect(saved!.sent_at).not.toBeNull();
      expect(saved!.sending_at).toBeNull();
      const [attempt] = await readInstagramSendAttempts(organization.id);
      expect(attempt).toMatchObject({
        lane: 'slow',
        count_group: 'open',
        result_group: 'sent',
        http_status: 200,
        duration_milliseconds: 420,
        instagram_message_id: waiting!.id,
      });
      // The engine took the result in the same commit: her first DM is on the run.
      const run = await readRunRow(waiting!.automation_run_id!);
      expect(run?.direct_message_sent_at).not.toBeNull();
      // A repeat save of a settled message changes nothing.
      expect(
        await messages.saveSendResult({
          scope: scope(),
          key: keyOf(waiting!),
          attempt: null,
          status: 'failed',
          reason: 'bad_text',
          instagramMessageId: null,
          errorCode: 100,
          errorSubcode: null,
          resultGroup: 'bad_text',
          httpStatus: 400,
          durationMilliseconds: 10,
        }),
      ).toBeNull();
    });

    it('never sends an unknown again by itself; her next action reopens the same row once (D17, AC-7.13)', async () => {
      await liveCommentAutomation();
      await commentOn(contact);
      const [waiting] = await readInstagramOutgoingMessages(organization.id);
      const claimed = await messages.claimMessage({
        scope: scope(),
        key: keyOf(waiting!),
        lane: 'slow',
        channel: 'private_reply',
        countGroup: 'open',
      });
      await messages.saveSendResult({
        scope: scope(),
        key: keyOf(waiting!),
        attempt: { organizationId: organization.id, ...claimed!.attempt },
        status: 'unknown',
        reason: 'no_answer',
        instagramMessageId: null,
        errorCode: null,
        errorSubcode: null,
        resultGroup: 'no_answer',
        httpStatus: null,
        durationMilliseconds: 15_000,
      });
      // Nothing claims it again: it is not waiting.
      expect(
        await messages.claimMessage({
          scope: scope(),
          key: keyOf(waiting!),
          lane: 'slow',
          channel: 'private_reply',
          countGroup: 'open',
        }),
      ).toBeNull();
      let [row] = await readInstagramOutgoingMessages(organization.id);
      expect(row).toMatchObject({ status: 'unknown', reason: 'no_answer' });
      // The engine saves the step once more on her next message or tap: the same row waits again.
      const run = await readRunRow(waiting!.automation_run_id!);
      const again = await withAppDatabaseContext({
        scope: scope(),
        callback: (databaseHandle) =>
          messages.saveWaitingMessage({
            databaseHandle,
            organizationId: organization.id,
            channelAccountId: account.channel_account_id,
            contactId: contact.id,
            source: {
              automationId: run!.automation_id,
              automationRunId: run!.id,
              automationRunStartedAt: run!.started_at,
            },
            step: 'hello',
            messageNumber: null,
            versionNumber: 1,
            wordingNumber: null,
            messageKind: 'text',
            content: { stepPath: 'steps.hello.versions.0', uploadPublicIds: [] },
            notBefore: null,
            triggerOccurredAt: run!.trigger_occurred_at,
            answersEventId: run!.trigger_instagram_comment_id,
          }),
      });
      expect(again).toEqual({ messagePublicId: waiting!.public_id, status: 'waiting' });
      const rows = await readInstagramOutgoingMessages(organization.id);
      expect(rows).toHaveLength(1);
      [row] = rows;
      // Every reopen counts in `asks` (the fast ticket's id), whatever the flags
      // (fix-dm-engine-hardening SNM9, fix-instagram-automation-test-run SN2).
      expect(row).toMatchObject({ status: 'waiting', reason: null, asks: 1 });
    });

    it('cancels and skips waiting rows only, and moves a waiting row between lanes', async () => {
      const automation = await liveCommentAutomation();
      const run = await insertAutomationRun({
        organizationId: organization.id,
        automationId: automation.id,
        contactId: contact.id,
      });
      const waiting = await insertInstagramOutgoingMessage({
        run,
        channelAccountId: account.channel_account_id,
        message_type: 'opening_message',
        message_number: null,
        lane: 'slow',
        channel: 'private_reply',
        status: 'waiting',
        reason: null,
      });
      const sent = await insertInstagramOutgoingMessage({
        run,
        channelAccountId: account.channel_account_id,
        message_number: 1,
        status: 'sent',
        reason: null,
        sent_at: new Date(),
      });
      expect(
        await messages.moveMessageLane({
          scope: scope(),
          key: keyOf(waiting),
          lane: 'fast',
          channel: 'direct',
        }),
      ).toBe(true);
      expect(
        await messages.moveMessageLane({
          scope: scope(),
          key: keyOf(sent),
          lane: 'slow',
          channel: 'private_reply',
        }),
      ).toBe(false);
      const cancelled = await withAppDatabaseContext({
        scope: scope(),
        callback: (databaseHandle) =>
          messages.cancelWaitingMessages({
            databaseHandle,
            organizationId: organization.id,
            by: 'automation',
            id: automation.id,
            reason: 'automation_deleted',
          }),
      });
      expect(cancelled).toBe(1);
      const rows = await readInstagramOutgoingMessages(organization.id);
      expect(rows.map((row) => [row.status, row.reason, row.lane])).toEqual([
        ['cancelled', 'automation_deleted', 'fast'],
        ['sent', null, 'fast'],
      ]);
      // An unknown reason is a caller's bug.
      await expect(
        messages.skipWaitingMessages({
          organizationId: organization.id,
          by: 'contact',
          id: contact.id,
          reason: 'no_such_reason',
        }),
      ).rejects.toThrow(/unknown reason/);
    });

    it('finds our own sent messages by Meta id, per account (WHQ1, P62)', async () => {
      const automation = await liveCommentAutomation();
      const run = await insertAutomationRun({
        organizationId: organization.id,
        automationId: automation.id,
        contactId: contact.id,
      });
      await insertInstagramOutgoingMessage({
        run,
        channelAccountId: account.channel_account_id,
        status: 'sent',
        reason: null,
        sent_at: new Date(),
        instagram_message_id: 'mid.ours',
      });
      const found = await messages.findOwnSentMessageIds({
        scope: scope(),
        channelAccount: {
          organizationId: organization.id,
          channelAccountId: account.channel_account_id,
        },
        messageIds: ['mid.ours', 'mid.hers'],
      });
      expect([...found]).toEqual(['mid.ours']);
      const other = await insertInstagramAccount({ organizationId: organization.id });
      const elsewhere = await messages.findOwnSentMessageIds({
        scope: scope(),
        channelAccount: {
          organizationId: organization.id,
          channelAccountId: other.channel_account_id,
        },
        messageIds: ['mid.ours'],
      });
      expect([...elsewhere]).toEqual([]);
    });
  });

  describe('failed messages: summary and retry (SN18, AC-7.2–AC-7.9)', () => {
    it('counts each reason it cannot go, retries exactly the allowed ones once, and changes nothing on a count', async () => {
      const automation = await liveCommentAutomation();
      const open = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        username: 'open',
        last_direct_message_received_at: new Date(Date.now() - HOUR),
      });
      const optedOut = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        username: 'stopped',
        opted_out_at: new Date(),
        last_direct_message_received_at: new Date(Date.now() - HOUR),
      });
      const runOf = (who: ContactFixtureRow) =>
        insertAutomationRun({
          organizationId: organization.id,
          automationId: automation.id,
          contactId: who.id,
          isOpenKeyLeftOut: true,
          status: 'failed',
          failed_at: new Date(),
          waiting_for: null,
          waiting_since_at: null,
        });
      const openRun = await runOf(open);
      const closedRun = await runOf(contact);
      const optedOutRun = await runOf(optedOut);
      const channelAccountId = account.channel_account_id;
      // Retryable: a DM to her open chat, and a fresh opening private reply.
      await insertInstagramOutgoingMessage({ run: openRun, channelAccountId, message_number: 1 });
      await insertInstagramOutgoingMessage({
        run: closedRun,
        channelAccountId,
        message_type: 'opening_message',
        message_number: null,
        lane: 'slow',
        channel: 'private_reply',
        trigger_occurred_at: new Date(Date.now() - HOUR),
      });
      // Cannot: chat closed, too old, final for her (opted out; a person error), already retried.
      await insertInstagramOutgoingMessage({ run: closedRun, channelAccountId, message_number: 1 });
      const oldRun = await runOf(contact);
      await insertInstagramOutgoingMessage({
        run: oldRun,
        channelAccountId,
        message_type: 'opening_message',
        message_number: null,
        lane: 'slow',
        channel: 'private_reply',
        trigger_occurred_at: new Date(Date.now() - 8 * 24 * HOUR),
      });
      await insertInstagramOutgoingMessage({
        run: optedOutRun,
        channelAccountId,
        message_number: 1,
      });
      await insertInstagramOutgoingMessage({
        run: openRun,
        channelAccountId,
        message_number: 2,
        error_code: 100,
        error_subcode: 2_534_014,
      });
      await insertInstagramOutgoingMessage({
        run: openRun,
        channelAccountId,
        message_number: 3,
        owner_retry_at: new Date(Date.now() - HOUR),
      });
      // Never counted: an unknown and a skipped message.
      await insertInstagramOutgoingMessage({
        run: openRun,
        channelAccountId,
        message_number: 4,
        status: 'unknown',
        reason: 'no_answer',
      });
      await insertInstagramOutgoingMessage({
        run: openRun,
        channelAccountId,
        message_number: 5,
        status: 'skipped',
        reason: 'window_closed',
      });
      const target = {
        scope: scope(),
        organizationId: organization.id,
        by: 'automation' as const,
        id: automation.id,
        ownerPublicId: automation.public_id,
      };
      const summary = await messages.summarizeFailedMessages(target);
      expect(summary).toEqual({
        failedCount: 7,
        retryableCount: 2,
        notRetryable: {
          too_old: 1,
          chat_closed: 1,
          final_for_person: 2,
          text_refused: 0,
          broadcast: 0,
          already_retried: 1,
        },
        horizonDays: 30,
      });
      const before = await readInstagramOutgoingMessages(organization.id);
      expect(await messages.summarizeFailedMessages(target)).toEqual(summary);
      expect(await readInstagramOutgoingMessages(organization.id)).toEqual(before);

      const retry = await messages.retryFailedMessages(target);
      expect(retry).toMatchObject({ expectedRetryCount: 2, isQueued: false });
      const after = await readInstagramOutgoingMessages(organization.id);
      const retried = after.filter((row) => row.status === 'waiting');
      expect(retried).toHaveLength(2);
      expect(retried.every((row) => row.owner_retry_at !== null && row.reason === null)).toBe(true);
      // A second press retries nothing twice.
      expect((await messages.retryFailedMessages(target)).expectedRetryCount).toBe(0);
      // Route 63's last retry: two went back; five failed ones of the automation are still there.
      const lastRetry = await messages.findLastRetry({
        scope: scope(),
        organizationId: organization.id,
        channelAccountId,
      });
      expect(lastRetry).toMatchObject({ automation_id: automation.public_id, retried: 2 });
      expect(
        await messages.countWaitingByLane({
          scope: scope(),
          organizationId: organization.id,
          channelAccountId,
        }),
      ).toEqual({ fast: 1, slow: 1 });
    });

    it('retries nothing while the automation is stopped for a refused text, and a retried one that fails again stays failed (AC-7.7, AC-7.8)', async () => {
      const automation = await insertAutomation({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        keywords: ['guide'],
        stopped_reason: 'bad_text',
        stopped_at: new Date(),
      });
      const open = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        username: 'open',
        last_direct_message_received_at: new Date(Date.now() - HOUR),
      });
      const run = await insertAutomationRun({
        organizationId: organization.id,
        automationId: automation.id,
        contactId: open.id,
        isOpenKeyLeftOut: true,
        status: 'failed',
        failed_at: new Date(),
        waiting_for: null,
        waiting_since_at: null,
      });
      await insertInstagramOutgoingMessage({ run, channelAccountId: account.channel_account_id });
      const target = {
        scope: scope(),
        organizationId: organization.id,
        by: 'automation' as const,
        id: automation.id,
        ownerPublicId: automation.public_id,
      };
      expect((await messages.summarizeFailedMessages(target)).notRetryable.text_refused).toBe(1);
      expect((await messages.retryFailedMessages(target)).expectedRetryCount).toBe(0);
      expect((await readInstagramOutgoingMessages(organization.id))[0]?.status).toBe('failed');

      // Fixed text: it goes once; when it fails again it stays failed and is never retried again.
      const contactTarget = {
        ...target,
        by: 'contact' as const,
        id: open.id,
        ownerPublicId: open.public_id,
      };
      await insertInstagramOutgoingMessage({
        run,
        channelAccountId: account.channel_account_id,
        message_number: 2,
        owner_retry_at: new Date(),
      });
      expect(
        (await messages.summarizeFailedMessages(contactTarget)).notRetryable.already_retried,
      ).toBe(1);
    });

    it("reopens a retried message's failed run with its open key, and leaves one whose automation and person hold another open run (plan §33.10 rules 2 and 4, R46)", async () => {
      const retrying = new InstagramOutgoingMessageService({
        recordRunMessageResult: (input) => engine.recordMessageResult(input),
        recordBroadcastMessageResult: async () => undefined,
        reopenRetriedRuns: (input) => engine.reopenRetriedRuns(input),
      });
      const automation = await insertAutomation({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        keywords: ['guide'],
      });
      const failedRun = (who: ContactFixtureRow) =>
        insertAutomationRun({
          organizationId: organization.id,
          automationId: automation.id,
          contactId: who.id,
          status: 'failed',
          failed_at: new Date(),
          error_message: 'messages: failed:no_answer',
          waiting_for: null,
          waiting_since_at: null,
        });
      const open = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        username: 'open',
        last_direct_message_received_at: new Date(Date.now() - HOUR),
      });
      const busy = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        username: 'busy',
        last_direct_message_received_at: new Date(Date.now() - HOUR),
      });
      const reopened = await failedRun(open);
      await insertInstagramOutgoingMessage({
        run: reopened,
        channelAccountId: account.channel_account_id,
      });
      const blocked = await failedRun(busy);
      await insertInstagramOutgoingMessage({
        run: blocked,
        channelAccountId: account.channel_account_id,
      });
      // Her newer run of the same automation is open: it holds the automation-and-person key.
      const newer = await insertAutomationRun({
        organizationId: organization.id,
        automationId: automation.id,
        contactId: busy.id,
      });

      const retried = await retrying.retryAllowedFailedMessages({
        target: {
          scope: scope(),
          organizationId: organization.id,
          by: 'automation',
          id: automation.id,
          ownerPublicId: automation.public_id,
        },
      });

      expect(retried).toBe(1);
      const rows = await readInstagramOutgoingMessages(organization.id);
      expect(rows.find((row) => row.automation_run_id === reopened.id)).toMatchObject({
        status: 'waiting',
      });
      expect(rows.find((row) => row.automation_run_id === blocked.id)).toMatchObject({
        status: 'failed',
        owner_retry_at: null,
      });
      expect(await readRunRow(reopened.id)).toMatchObject({
        status: 'running',
        failed_at: null,
        error_message: null,
      });
      expect((await readRunRow(blocked.id))?.status).toBe('failed');
      const keys = await getOperatorDatabase()
        .select()
        .from(automation_run_open_keys)
        .where(
          and(
            eq(automation_run_open_keys.organization_id, organization.id),
            eq(automation_run_open_keys.automation_id, automation.id),
          ),
        );
      expect(
        keys.map((key) => [key.contact_id, key.automation_run_id]).sort((a, b) => a[0]! - b[0]!),
      ).toEqual(
        [
          [open.id, reopened.id],
          [busy.id, newer.id],
        ].sort((a, b) => a[0]! - b[0]!),
      );
    });
  });

  describe("a text's picture row (feat-automation-messages AS8, M-D20 — F2; A-9)", () => {
    const PICTURE = 'upl_pictureaaaaaaaaaaaaaa';

    /** A run of an automation whose message 1 is a text with two versions, each with a picture. */
    async function pictureRun() {
      const recordRunMessageResult = vi.fn(async () => undefined);
      const pictureMessages = new InstagramOutgoingMessageService({
        recordRunMessageResult,
        recordBroadcastMessageResult: async () => undefined,
      });
      const chatting = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        username: 'picture.chat',
        last_direct_message_received_at: new Date(),
      });
      const automation = await insertAutomation({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        keywords: ['guide'],
        steps: {
          messages: [
            {
              kind: 'text',
              wait_minutes: 0,
              versions: [
                { text: 'Look at A', image_upload_id: 'upl_pictureaaaaaaaaaaaab2' },
                { text: 'Look at B', image_upload_id: PICTURE },
              ],
            },
          ],
        },
      });
      const run = await insertAutomationRun({
        organizationId: organization.id,
        automationId: automation.id,
        contactId: chatting.id,
      });
      const notBefore = new Date(Date.now() + 60_000);
      const save = () =>
        withAppDatabaseContext({
          scope: scope(),
          callback: (databaseHandle) =>
            pictureMessages.saveWaitingMessage({
              databaseHandle,
              organizationId: organization.id,
              channelAccountId: account.channel_account_id,
              contactId: chatting.id,
              source: {
                automationId: automation.id,
                automationRunId: run.id,
                automationRunStartedAt: run.started_at,
              },
              step: 'messages',
              messageNumber: 1,
              versionNumber: 2,
              wordingNumber: null,
              messageKind: 'text',
              content: { stepPath: 'steps.messages.0', uploadPublicIds: [PICTURE] },
              notBefore,
              triggerOccurredAt: run.trigger_occurred_at,
              answersEventId: null,
            }),
        });
      return { pictureMessages, recordRunMessageResult, run, notBefore, save };
    }

    async function sendRow({
      service,
      row,
    }: {
      service: InstagramOutgoingMessageService;
      row: { public_id: string; automation_run_started_at: Date };
    }) {
      const claimed = await service.claimMessage({
        scope: scope(),
        key: keyOf(row),
        lane: 'fast',
        channel: 'direct',
        countGroup: 'fast',
      });
      return service.saveSendResult({
        scope: scope(),
        key: keyOf(row),
        attempt: { organizationId: organization.id, ...claimed!.attempt },
        status: 'sent',
        reason: null,
        instagramMessageId: `mid-${row.public_id}`,
        errorCode: null,
        errorSubcode: null,
        resultGroup: 'sent',
        httpStatus: 200,
        durationMilliseconds: 100,
      });
    }

    it('saves the picture as an `image` row just before the text, from the same version and time', async () => {
      const { save, notBefore, run } = await pictureRun();
      const result = await save();
      const rows = await readInstagramOutgoingMessages(organization.id);
      expect(rows.map((row) => row.message_kind)).toEqual(['image', 'text']);
      for (const row of rows) {
        expect(row).toMatchObject({
          automation_run_id: run.id,
          message_type: 'message',
          message_number: 1,
          version_number: 2,
          lane: 'fast',
          channel: 'direct',
          status: 'waiting',
        });
        expect(row.not_before?.getTime()).toBe(notBefore.getTime());
      }
      // The caller hears the text's row.
      expect(result).toEqual({ messagePublicId: rows[1]!.public_id, status: 'waiting' });
    });

    it('a save again while the text waits adds no second picture', async () => {
      const { save } = await pictureRun();
      await save();
      await save();
      const rows = await readInstagramOutgoingMessages(organization.id);
      expect(rows.map((row) => row.message_kind)).toEqual(['image', 'text']);
    });

    it("the picture's result moves nothing; the text's moves the run", async () => {
      const { save, pictureMessages, recordRunMessageResult } = await pictureRun();
      await save();
      const [picture, text] = await readInstagramOutgoingMessages(organization.id);
      expect(await sendRow({ service: pictureMessages, row: picture! })).toMatchObject({
        status: 'sent',
      });
      expect(recordRunMessageResult).not.toHaveBeenCalled();
      await sendRow({ service: pictureMessages, row: text! });
      expect(recordRunMessageResult).toHaveBeenCalledTimes(1);
      expect(recordRunMessageResult).toHaveBeenCalledWith(
        expect.objectContaining({ messagePublicId: text!.public_id, result: 'sent' }),
      );
    });
  });
});

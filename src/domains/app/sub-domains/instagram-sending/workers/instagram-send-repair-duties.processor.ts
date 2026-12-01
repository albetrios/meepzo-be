import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { UnrecoverableError } from 'bullmq';
import {
  type RepairDutyContext,
  type RepairDutyGate,
  type RepairDutyOutcome,
  type RepairDutyRound,
  runRepairDutyRound,
} from '@/infrastructure/queue/worker-runtime/repair-duty.util.js';
import {
  BROADCAST_END_DUTY_JOB_NAME,
  type BroadcastEndDutyServices,
  runBroadcastEndDuty,
} from '@/domains/app/sub-domains/broadcast/workers/broadcast-end.processor.js';
import {
  BROADCAST_START_DUTY_JOB_NAME,
  runBroadcastStartDuty,
} from '@/domains/app/sub-domains/broadcast/workers/broadcast-start.processor.js';
import type {
  BroadcastAudienceResumeQueuePort,
  BroadcastSendQueuePort,
} from '@/domains/app/sub-domains/broadcast/broadcast.types.js';
import {
  BROADCAST_AUDIENCE_RESUME_DUTY_JOB_NAME,
  runBroadcastAudienceResumeDuty,
} from '@/domains/app/sub-domains/broadcast/workers/broadcast-audience-resume.processor.js';
import { INSTAGRAM_SENDING_REPAIR_SETTINGS } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js';
import {
  type InstagramSendingRepairDependencies,
  InstagramSendingRepairService,
} from '@/domains/app/sub-domains/instagram-sending/instagram-sending-repair.service.js';
import type { InstagramSendGateService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-gate.service.js';
import type { InstagramOutgoingMessageService } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.service.js';
import { addMissingInstagramSendFastMessages } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-send-fast.queue.js';
import { addMissingInstagramSendLaneTurns } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-send-slow.queue.js';
import type { ChannelSendingPorts } from '@/domains/app/app.channel-ports.js';
import type { BroadcastRecipientService } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.service.js';
import type { AutomationRunService } from '@/domains/app/sub-domains/automation/automation-run/automation-run.service.js';
import {
  AUTOMATION_RUN_OPEN_KEY_REPAIR_JOB_NAME,
  runAutomationRunOpenKeyRepairDuty,
} from '@/domains/app/sub-domains/automation/automation-run/workers/automation-run-open-key-repair.processor.js';
import {
  AUTOMATION_RUN_WAIT_EXPIRY_DUTY_JOB_NAME,
  runAutomationRunWaitExpiryDuty,
} from '@/domains/app/sub-domains/automation/automation-run/workers/automation-run-wait-expiry.processor.js';
import {
  INSTAGRAM_CONVERSATION_UPKEEP_JOB_NAME,
  type InstagramConversationUpkeepCopyQueue,
  runInstagramConversationUpkeepDuty,
} from '@/domains/app/sub-domains/instagram-conversation/workers/instagram-conversation-upkeep.processor.js';
import type { InstagramConversationHeldMessageWaker } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.service.js';
import {
  CONTACT_TAG_EVENT_PICKUP_JOB_NAME,
  runContactTagEventPickupDuty,
} from '@/domains/app/sub-domains/contact/contact-tag-event/workers/contact-tag-event-pickup.processor.js';
import type { ContactTagEventIntakeQueue } from '@/domains/app/sub-domains/contact/contact-tag-event/contact-tag-event.types.js';
import {
  CONTACT_TAG_COUNT_FOLD_JOB_NAME,
  runContactTagCountFoldDuty,
} from '@/domains/app/sub-domains/contact/workers/contact-tag-count-fold.processor.js';
import {
  CONTACT_BULK_ACTION_RESUME_JOB_NAME,
  runContactBulkActionResumeDuty,
} from '@/domains/app/sub-domains/contact/workers/contact-bulk-action-resume.processor.js';
import type { ContactBulkActionQueue } from '@/domains/app/sub-domains/contact/contact.types.js';
import {
  INSTAGRAM_MISSED_COMMENT_SWEEP_DUTY_JOB_NAME,
  runInstagramMissedCommentSweepDuty,
} from '@/domains/app/sub-domains/instagram-webhook/workers/instagram-missed-comment-check.processor.js';
import { INSTAGRAM_MENTION_TEXT_REREAD_DUTY_JOB_NAME } from '@/domains/app/sub-domains/instagram-account/instagram-mention/workers/instagram-mention-text-reread.constants.js';
import { runInstagramMentionTextRereadDuty } from '@/domains/app/sub-domains/instagram-account/instagram-mention/workers/instagram-mention-text-reread.processor.js';
import { INSTAGRAM_COMMENT_REPLY_SETTLE_DUTY_JOB_NAME } from '@/domains/app/sub-domains/instagram-account/instagram-comment/workers/instagram-comment-reply-settle.constants.js';
import { runInstagramCommentReplySettleDuty } from '@/domains/app/sub-domains/instagram-account/instagram-comment/workers/instagram-comment-reply-settle.processor.js';

/**
 * ROUTE row R47's repair duties on the sending repair queue `instagram-sending-repair`
 * (feat-instagram-dm-sending § 6 SN6, SNC5; P94), each its own repeat job, by job name: WC-13 lost
 * turns, WC-14 stuck sends, WC-15 the 7-day expiry, WC-17 closed windows, WC-18 the reply trim,
 * WC-19 the paused cancel, WC-20 the send counts, 7's broadcast start and end (WC-28, WC-29), the
 * tag events' pick-up (WC-27) and the open-run key repair (WC-67); the team inbox's upkeep
 * (feat-instagram-inbox WC-6, WC-10–WC-12); fix-dm-engine-hardening R5's tag-count fold, R11's
 * bulk-action resume (WC-12), R12's audience resume (WC-11), R13's 7-day run expiry (WC-13, moved
 * here from its hourly queue), R14's due-date missed-comment sweep (WC-14, moved here from the
 * intake queue's 30-minute job), change-instagram-ux-polish R3's mention text repair (WC-4) and R4's
 * reply settle (WC-5).
 *
 * @remarks
 * Notes: each is its own scheduler in `scheduler.ts` (`instagram-<job name>`), every minute at its
 * own second — the order here sets it ({@link instagramSendRepairDutyCron}); the repair worker
 * routes them through `runInstagramSendingRepairDuty` beside R52's duties and R48's watches.
 */
export const INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES = {
  LOST_TURNS: 'repair-lost-turns',
  STUCK_SENDS: 'repair-stuck-sends',
  EXPIRY: 'repair-expiry',
  CLOSED_WINDOWS: 'repair-closed-windows',
  REPLY_TRIM: 'repair-reply-trim',
  PAUSED_CANCEL: 'repair-paused-cancel',
  COUNTS: 'repair-counts',
  BROADCAST_START: BROADCAST_START_DUTY_JOB_NAME,
  BROADCAST_END: BROADCAST_END_DUTY_JOB_NAME,
  TAG_EVENT_PICKUP: CONTACT_TAG_EVENT_PICKUP_JOB_NAME,
  TAG_COUNT_FOLD: CONTACT_TAG_COUNT_FOLD_JOB_NAME,
  OPEN_RUN_KEYS: AUTOMATION_RUN_OPEN_KEY_REPAIR_JOB_NAME,
  BULK_ACTION_RESUME: CONTACT_BULK_ACTION_RESUME_JOB_NAME,
  BROADCAST_AUDIENCE_RESUME: BROADCAST_AUDIENCE_RESUME_DUTY_JOB_NAME,
  RUN_WAIT_EXPIRY: AUTOMATION_RUN_WAIT_EXPIRY_DUTY_JOB_NAME,
  MISSED_COMMENT_SWEEP: INSTAGRAM_MISSED_COMMENT_SWEEP_DUTY_JOB_NAME,
  /** The mention text repair (change-instagram-ux-polish WC-4 — ROUTE row R3). */
  MENTION_TEXT_REREAD: INSTAGRAM_MENTION_TEXT_REREAD_DUTY_JOB_NAME,
  /** The unconfirmed public reply's settle (change-instagram-ux-polish WC-5 — ROUTE row R4). */
  COMMENT_REPLY_SETTLE: INSTAGRAM_COMMENT_REPLY_SETTLE_DUTY_JOB_NAME,
  /** The team inbox's upkeep (feat-instagram-inbox WC-6, WC-10–WC-12 — ROUTE row R11). */
  INBOX_UPKEEP: INSTAGRAM_CONVERSATION_UPKEEP_JOB_NAME,
} as const;

/**
 * The duties that work no send ticket (the tag pick-up, the tag-count fold, the open-run keys, the
 * bulk-action resume, the 7-day run expiry, the missed-comment sweep — whose looks ask the gate
 * themselves — the mention text repair and the reply settle — off themselves unless
 * `SENDING_ENABLED` — and the inbox upkeep): their round skips the sending gate.
 *
 * @remarks
 * Notes: every other duty asks `mayTakeTickets` first (R37).
 */
const UNGATED_DUTY_NAMES: ReadonlySet<string> = new Set([
  INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.TAG_EVENT_PICKUP,
  INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.TAG_COUNT_FOLD,
  INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.OPEN_RUN_KEYS,
  INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.INBOX_UPKEEP,
  INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.BULK_ACTION_RESUME,
  INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.RUN_WAIT_EXPIRY,
  INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.MISSED_COMMENT_SWEEP,
  INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.MENTION_TEXT_REREAD,
  INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.COMMENT_REPLY_SETTLE,
]);

/**
 * Every job name of {@link INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES}.
 *
 * @remarks
 * Notes: the repair duty runner routes a job by it before R52's duties.
 */
export const INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAME_SET: ReadonlySet<string> = new Set(
  Object.values(INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES),
);

/**
 * The seconds between two neighbouring duties' starts inside the minute (fix-instagram-pipeline-tuning
 * T2, P-D6, WC-1).
 *
 * @remarks
 * Notes: 19 duties × 3 s spread the starts over seconds 0–54, so they stop asking for the
 * `instagram-database` limiter's slots at the same moment; room for 20 duties before the minute
 * runs out ({@link instagramSendRepairDutyCron} refuses an offset past second 59).
 */
export const INSTAGRAM_SEND_REPAIR_DUTY_OFFSET_SECONDS = 3;

/**
 * The cron of the duty at `dutyIndex` in {@link INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES} order: once a
 * minute (SN6), at its own second — the index × {@link INSTAGRAM_SEND_REPAIR_DUTY_OFFSET_SECONDS}
 * (fix-instagram-pipeline-tuning T2, P-D6, WC-1).
 *
 * @remarks
 * - **Algorithm:** a six-field cron `<offset> * * * * *` (seconds first — BullMQ 6's `cron-parser`
 *   reads the leading seconds field), so the same duty always starts at the same second and still
 *   runs once a minute.
 * - **Failure modes:** throws on a negative or fractional index, or an offset past second 59 — a
 *   registry bug the scheduler unit test catches before it ships.
 * - **Side effects:** none.
 */
export function instagramSendRepairDutyCron(dutyIndex: number): string {
  const offsetSeconds = dutyIndex * INSTAGRAM_SEND_REPAIR_DUTY_OFFSET_SECONDS;
  if (!Number.isInteger(dutyIndex) || dutyIndex < 0 || offsetSeconds > 59) {
    throw new Error(`repair duty ${dutyIndex} has no start second inside the minute`);
  }
  return `${offsetSeconds} * * * * *`;
}

/**
 * What R47's duties are built from (the worker composition root).
 *
 * @remarks
 * Notes: `broadcastSendQueue` is R46's port — absent, the start duty starts nothing;
 * `runInDatabaseSlot` is the repair worker's slot of the `instagram-database` limiter (SN24).
 */
export interface InstagramSendRepairDutyServices {
  sendingGate: RepairDutyGate;
  repairService: InstagramSendingRepairService;
  broadcastSendQueue?: BroadcastSendQueuePort | undefined;
  /** R12's audience resume port (`app.tasks.ts`) — absent, the audience resume resumes nothing. */
  broadcastAudienceResumeQueue?: BroadcastAudienceResumeQueuePort | undefined;
  broadcastEnd: BroadcastEndDutyServices;
  tagIntakeQueue: ContactTagEventIntakeQueue;
  /** The run engine's key repair and the 7-day expiry (fix-dm-engine-hardening R13). */
  openKeyRunService: Pick<AutomationRunService, 'repairOpenRunKeys' | 'expireWaitingRuns'>;
  /** R46's bulk-action port (`app.tasks.ts`) — the resume duty's re-add (fix-dm-engine-hardening R11). */
  bulkActionQueue: Pick<ContactBulkActionQueue, 'resumeContactBulkAction'>;
  /** The inbox upkeep's re-add of a late file copy (WC-6, R11). */
  inboxCopyQueue: InstagramConversationUpkeepCopyQueue;
  /**
   * The idle release's wake of her held messages — the send lane service
   * (fix-instagram-automation-test-run IA2); absent, the release wakes nothing at once.
   */
  heldMessageWaker?: InstagramConversationHeldMessageWaker | undefined;
  runInDatabaseSlot<T>(callback: () => Promise<T>): Promise<T>;
}

/** The duty's work for its round, by job name. */
function dutyWork({
  duty,
  services,
}: {
  duty: string;
  services: InstagramSendRepairDutyServices;
}): ((context: RepairDutyContext) => Promise<RepairDutyOutcome>) | null {
  const repair = services.repairService;
  switch (duty) {
    case INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.LOST_TURNS:
      return (context) => repair.repairLostTurns(context);
    case INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.STUCK_SENDS:
      return (context) => repair.settleStuckSends(context);
    case INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.EXPIRY:
      return (context) => repair.expireWaitingMessages(context);
    case INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.CLOSED_WINDOWS:
      return (context) => repair.skipClosedWindows(context);
    case INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.REPLY_TRIM:
      return (context) => repair.trimReplyBacklog(context);
    case INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.PAUSED_CANCEL:
      return (context) => repair.cancelPausedAutomationMessages(context);
    case INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.COUNTS:
      return (context) =>
        repair.keepSendCounts({
          ...context,
          isDailyCheck:
            context.now.getUTCHours() ===
              INSTAGRAM_SENDING_REPAIR_SETTINGS.dailyMonthCheckHourUtc &&
            context.now.getUTCMinutes() === 0,
        });
    case INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.BROADCAST_START:
      return (context) =>
        runBroadcastStartDuty({
          context,
          sendQueue: services.broadcastSendQueue,
          runInDatabaseSlot: services.broadcastEnd.runInDatabaseSlot,
        });
    case INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.BROADCAST_AUDIENCE_RESUME:
      return (context) =>
        runBroadcastAudienceResumeDuty({
          context,
          resumeQueue: services.broadcastAudienceResumeQueue,
          runInDatabaseSlot: services.runInDatabaseSlot,
        });
    case INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.BROADCAST_END:
      return (context) => runBroadcastEndDuty({ context, services: services.broadcastEnd });
    case INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.TAG_EVENT_PICKUP:
      return (context) =>
        runContactTagEventPickupDuty({
          context,
          intakeQueue: services.tagIntakeQueue,
          runInDatabaseSlot: services.runInDatabaseSlot,
        });
    case INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.INBOX_UPKEEP:
      return (context) =>
        runInstagramConversationUpkeepDuty({
          context,
          copyQueue: services.inboxCopyQueue,
          heldMessageWaker: services.heldMessageWaker,
          runInDatabaseSlot: services.runInDatabaseSlot,
        });
    case INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.TAG_COUNT_FOLD:
      return (context) =>
        runContactTagCountFoldDuty({ context, runInDatabaseSlot: services.runInDatabaseSlot });
    case INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.OPEN_RUN_KEYS:
      return (context) =>
        runAutomationRunOpenKeyRepairDuty({
          context,
          runService: services.openKeyRunService,
          runInDatabaseSlot: services.runInDatabaseSlot,
        });
    case INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.RUN_WAIT_EXPIRY:
      return (context) =>
        runAutomationRunWaitExpiryDuty({
          context,
          runService: services.openKeyRunService,
          runInDatabaseSlot: services.runInDatabaseSlot,
        });
    case INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.MISSED_COMMENT_SWEEP:
      return (context) =>
        runInstagramMissedCommentSweepDuty({
          context,
          runInDatabaseSlot: services.runInDatabaseSlot,
        });
    case INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.MENTION_TEXT_REREAD:
      return (context) =>
        runInstagramMentionTextRereadDuty({
          context,
          runInDatabaseSlot: services.runInDatabaseSlot,
        });
    case INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.COMMENT_REPLY_SETTLE:
      return (context) =>
        runInstagramCommentReplySettleDuty({
          context,
          runInDatabaseSlot: services.runInDatabaseSlot,
        });
    case INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.BULK_ACTION_RESUME:
      return (context) =>
        runContactBulkActionResumeDuty({
          context,
          queue: services.bulkActionQueue,
          runInDatabaseSlot: services.runInDatabaseSlot,
        });
    default:
      return null;
  }
}

/**
 * Runs one round of one of R47's repair duties (feat-instagram-dm-sending § 6 SN6, SNC5; P94; R37's
 * gate): the duty named by the job, after `mayTakeTickets` (not for the tag pick-up and the
 * open-run keys, which work no ticket), until its 40 s budget is spent.
 *
 * @remarks
 * - **Algorithm:** the duty's work by `duty` (the job name), then `runRepairDutyRound` — the gate,
 *   the budget, the round time and backlog metrics; every database unit in a limiter slot.
 * - **Failure modes:** a job name no duty owns is our fault → `UnrecoverableError` (dead letter at
 *   once); the duty's errors propagate (the next minute's run starts afresh).
 * - **Side effects:** the duty's.
 * - **Notes:** the jobs carry no payload (cross-organization reads by ids, SN6); routed here by
 *   `runInstagramSendingRepairDuty` on the repair queue.
 */
export async function runInstagramSendRepairDuty({
  duty,
  services,
}: {
  duty: string;
  services: InstagramSendRepairDutyServices;
}): Promise<RepairDutyRound> {
  const work = dutyWork({ duty, services });
  if (work === null) {
    throw new UnrecoverableError(`instagram send repair duty ${duty} is not known`);
  }
  return runRepairDutyRound({
    duty,
    run: work,
    gate: UNGATED_DUTY_NAMES.has(duty) ? null : services.sendingGate,
  });
}

/**
 * Builds the services of R47's duties from the worker composition root (`appDomain`): the repair
 * service over the message service, gate 1's count read, the queues' "add missing" producers, the
 * tag intake's queue, the run service's key repair and the repair worker's database slot (SN24).
 *
 * @remarks
 * Algorithm: wiring only. Failure modes: none. Side effects: none. Notes: `broadcastSendQueue` is
 * R46's `BroadcastSendQueuePort` (`app.tasks.ts`); without it the start duty starts nothing.
 */
export function createInstagramSendRepairDutyServices({
  sendingGate,
  messageService,
  gateService,
  recipientService,
  sendingPorts,
  broadcastSendQueue,
  broadcastAudienceResumeQueue,
  tagIntakeQueue,
  openKeyRunService,
  bulkActionQueue,
  inboxCopyQueue,
  heldMessageWaker,
  runInDatabaseSlot,
  readMonthPeriod,
}: {
  sendingGate: RepairDutyGate;
  messageService: Pick<
    InstagramOutgoingMessageService,
    'saveSendResult' | 'settleWaitingMessages' | 'settleHeldEcho'
  >;
  /** The container's gate service (gate 1's count read, WC-20). */
  gateService: Pick<InstagramSendGateService, 'readGateOneCount'>;
  recipientService: Pick<BroadcastRecipientService, 'skipBroadcastWaitingRecipients'>;
  sendingPorts: ChannelSendingPorts;
  broadcastSendQueue?: BroadcastSendQueuePort | undefined;
  /** R12's audience resume port (`app.tasks.ts`). */
  broadcastAudienceResumeQueue?: BroadcastAudienceResumeQueuePort | undefined;
  tagIntakeQueue: ContactTagEventIntakeQueue;
  /** The run engine's key repair and the 7-day expiry (fix-dm-engine-hardening R13). */
  openKeyRunService: Pick<AutomationRunService, 'repairOpenRunKeys' | 'expireWaitingRuns'>;
  /** R46's bulk-action port — the bulk-action resume (fix-dm-engine-hardening R11). */
  bulkActionQueue: Pick<ContactBulkActionQueue, 'resumeContactBulkAction'>;
  inboxCopyQueue: InstagramConversationUpkeepCopyQueue;
  /** The send lane service — the idle release's held-message wake (IA2). */
  heldMessageWaker?: InstagramConversationHeldMessageWaker | undefined;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
  /** The quota period now (`MessageMonthCountService.readMonthPeriod`, fix-dm-engine-hardening SNM6). */
  readMonthPeriod?: InstagramSendingRepairDependencies['readMonthPeriod'];
}): InstagramSendRepairDutyServices {
  return {
    sendingGate,
    repairService: new InstagramSendingRepairService({
      messageService,
      gateService,
      addLaneTurns: addMissingInstagramSendLaneTurns,
      addFastMessages: addMissingInstagramSendFastMessages,
      runInDatabaseSlot,
      jobScopeFor: (organizationPublicId) => PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
      readMonthPeriod,
    }),
    broadcastSendQueue,
    broadcastAudienceResumeQueue,
    broadcastEnd: { recipientService, sendingPorts, runInDatabaseSlot },
    tagIntakeQueue,
    openKeyRunService,
    bulkActionQueue,
    inboxCopyQueue,
    heldMessageWaker,
    runInDatabaseSlot,
  };
}

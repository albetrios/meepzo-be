import {
  type OrganizationPrincipalDatabaseScope,
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { withSavepoint } from '@/infrastructure/database/transaction.js';
import {
  type WorkerDatabaseSlotLimiter,
  WorkerDatabaseSlotUnavailableError,
  toDatabaseSlotRunner,
} from '@/infrastructure/queue/worker-runtime/worker-database-slot-limiter.js';
import {
  INSTAGRAM_WEBHOOK_EVENTS_PER_JOB,
  INSTAGRAM_WEBHOOK_EVENT_MAX_PROCESSING_ATTEMPTS,
  INSTAGRAM_WEBHOOK_EVENT_STUCK_AFTER_MINUTES,
} from '@/shared/constants/instagram.constants.js';
import {
  getPostgresErrorCode,
  isDatabaseUnavailableError,
  isPostgresLockConflict,
  isPostgresLockTimeout,
} from '@/shared/utils/infrastructure/postgres-error.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { env } from '@/shared/config/env.config.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import type { InstagramAccountService } from '@/domains/app/sub-domains/instagram-account/instagram-account.service.js';
import type { InstagramCommentRecorder } from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.types.js';
import type { ChannelAccountService } from '@/domains/app/sub-domains/channel-account/channel-account.service.js';
import type { BroadcastRecipientService } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.service.js';
import type { InstagramWebhookProcessingAccount } from '@/domains/app/sub-domains/instagram-account/instagram-account.types.js';
import type { InstagramAccountSettingsService } from '@/domains/app/sub-domains/instagram-account/instagram-account-settings/instagram-account-settings.service.js';
import type { InstagramMediaService } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.service.js';
import type { InstagramMediaRow } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.repository.js';
import {
  type InstagramMediaGraphItem,
  type InstagramMentionGraphText,
  type MetaGraphUsageRecorder,
  readInstagramMediaItem,
  readInstagramMentionedComment,
  readInstagramMentionedMedia,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import type { InstagramMentionService } from '@/domains/app/sub-domains/instagram-account/instagram-mention/instagram-mention.service.js';
import type { InstagramStoryInsightService } from '@/domains/app/sub-domains/instagram-account/instagram-insight/instagram-story-insight/instagram-story-insight.service.js';
import {
  type InstagramWebhookMention,
  readInstagramWebhookMention,
  readInstagramWebhookStoryInsight,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event-classifier.util.js';
import { MetaGraphApiError } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import { isMetaTokenRefused } from '@/domains/app/sub-domains/channel-connection/channel-connection-error.util.js';
import type { InstagramSendAccessService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-access.service.js';
import type { ContactService } from '@/domains/app/sub-domains/contact/contact.service.js';
import type { AutomationService } from '@/domains/app/sub-domains/automation/automation.service.js';
import type { AutomationRunService } from '@/domains/app/sub-domains/automation/automation-run/automation-run.service.js';
import type {
  AutomationRunEvent,
  AutomationRunHandlingOutcome,
  AutomationRunHandlingResult,
  AutomationRunTriggerInput,
} from '@/domains/app/sub-domains/automation/automation-run/automation-run.types.js';
import type { InstagramOutgoingMessageService } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.service.js';
import { STOP_WORDS } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js';
import {
  INSTAGRAM_SWITCH_OFF_TAKEN_IN_EVENT_KINDS,
  type InstagramWebhookEventIntakeGroup,
  type InstagramWebhookEventKind,
  type InstagramWebhookEventSkipReason,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.constants.js';
import type {
  InstagramWebhookEventClaimKey,
  InstagramWebhookEventRow,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.repository.js';
import {
  type InstagramWebhookEventService,
  instagramWebhookEventClaimOrder,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.service.js';
import {
  type InstagramWebhookEventDispatch,
  readInstagramWebhookEventDispatch,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event-dispatch.util.js';
import {
  readInstagramWebhookConversationMessage,
  readInstagramWebhookConversationMessageChange,
  INSTAGRAM_WEBHOOK_MESSAGE_CHANGE_EVENT_KINDS,
  readInstagramWebhookEchoText,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-conversation-message.util.js';
import type {
  InboundConversationMessageFileCopy,
  InstagramConversationMessageRecorder,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.types.js';
import {
  INSTAGRAM_COMMENT_INTAKE_JOBS_PER_ACCOUNT,
  INSTAGRAM_ECHO_MATCH_MINUTES,
  INSTAGRAM_INBOUND_FLOOD_PER_MINUTE,
  INSTAGRAM_INTAKE_ACCOUNT_SOFT_LIMIT,
  INSTAGRAM_INTAKE_LOCK_RETRIES,
  INSTAGRAM_INTAKE_LOW_PRIORITY,
  INSTAGRAM_INTAKE_PRIORITY,
  INSTAGRAM_LATE_COMMENT_MINUTES,
  INSTAGRAM_MISSED_COMMENT_ROUND_MINUTES,
  INSTAGRAM_OWNER_CHAT_QUIET_HOURS,
  INSTAGRAM_WEBHOOK_EVENT_RETRY_AFTER_MINUTES,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook.constants.js';
import {
  type InstagramWebhookIntakeEnqueue,
  InstagramWebhookEventPermanentError,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook.types.js';
import { enqueueInstagramWebhookIntake } from '@/domains/app/sub-domains/instagram-webhook/queues/instagram-webhook.queue.js';

/** One minute, in milliseconds (the flood window, WH16). */
const ONE_MINUTE_MILLISECONDS = 60_000;

/**
 * The kinds that are her reply to a broadcast (BC17 — her first message after it): her chat
 * messages. A tap on a broadcast's button counts in its `taps` instead (§ 7.A.10).
 */
const BROADCAST_REPLY_KINDS: ReadonlySet<string> = new Set([
  'message',
  'story_reply',
  'story_mention',
  'shared_post',
  'starter_question',
  'referral',
]);

/**
 * The skip reasons that still count her event for her broadcast (fix-instagram-automation-test-run
 * WH3, D6): her tap's proof, the tap, her reply and her chat opening are recorded though no
 * automation runs. `erased`, `unsent` and `own_comment` never count — the event is not hers to
 * count; `edit` and `unsupported` are no reply or tap, so the block's own kind checks pass them by.
 */
const BROADCAST_COUNTED_SKIP_REASONS: ReadonlySet<InstagramWebhookEventSkipReason> = new Set([
  'automation_disabled',
  'flood',
  'account_disconnected',
]);

/**
 * The services intake drives (feat-instagram-dm-sending § 5 WH7, WH27) — each through its owner's
 * service, never a repository; the contacts and the run engine only through the inbound seam.
 *
 * @remarks
 * - **Algorithm:** structural `Pick`s, so intake depends only on what it calls: the account read
 *   (state, switch, token), the stop words (2.B), 5.B's claim, marks and reads, contacts'
 *   `recordInboundContactEvent` / `recordContactOptOut`, the stored post and "next post" link, the
 *   run engine's three event entry points and 6's own-message reads.
 * - **Failure modes:** none — a type.
 * - **Side effects:** none.
 * - **Notes:** satisfied by the app container's services from the worker composition root
 *   (`createWorkerContainers` → `appDomain`); unit tests pass fakes.
 */
export interface InstagramWebhookIntakeServices {
  instagramAccountService: Pick<InstagramAccountService, 'findWebhookProcessingAccount'>;
  /** The account's break (D44) — it starts the lanes' login stop with the status change (SN5). */
  channelAccountService: Pick<ChannelAccountService, 'markAccountBroken'>;
  /** Her reply after a broadcast (BC17), in her message's commit. */
  broadcastRecipientService: Pick<
    BroadcastRecipientService,
    'recordContactReply' | 'handleChatOpened' | 'findBroadcastTap' | 'recordBroadcastTap'
  >;
  instagramAccountSettingsService: Pick<InstagramAccountSettingsService, 'findSettings'>;
  instagramWebhookEventService: Pick<
    InstagramWebhookEventService,
    | 'claimNextEvent'
    | 'markEventProcessed'
    | 'recordEventIgnoredReason'
    | 'markEventSkipped'
    | 'markEventFailed'
    | 'releaseEventClaim'
    | 'countContactMessageEventsSince'
    | 'listEchoMessageIdsSince'
    | 'countWaitingEvents'
    | 'hasRecentUnsend'
    | 'findContactErasedAt'
  >;
  contactService: Pick<
    ContactService,
    | 'lockInboundContact'
    | 'recordInboundContactEvent'
    | 'recordContactOptOut'
    | 'recordContactAdConversation'
    | 'findLiveContactByUsername'
  >;
  instagramMediaService: Pick<
    InstagramMediaService,
    'findStoredMedia' | 'upsertFromInstagram' | 'updateCommentWatch'
  >;
  automationService: Pick<AutomationService, 'linkNextPostAutomations'>;
  automationRunService: Pick<
    AutomationRunService,
    | 'startCommentRun'
    | 'handleDirectMessage'
    | 'handleButtonClick'
    | 'startMentionRun'
    | 'endUnsentMessageRuns'
  >;
  /**
   * The mention store (feat-instagram-engage WC-3 — ROUTE row R6): one row per mention, in the
   * event's unit; absent (older unit tests) → a mention is skipped `unsupported`.
   */
  instagramMentionService?: Pick<InstagramMentionService, 'recordMention'> | undefined;
  /**
   * The ended stories' store (feat-instagram-insights WC-3 — ROUTE row R9): one row per story, in the
   * event's unit; absent (older unit tests) → a story insight is skipped `unsupported`.
   */
  instagramStoryInsightService?:
    | Pick<InstagramStoryInsightService, 'recordStoryInsight'>
    | undefined;
  /**
   * The mention read's usage (MC19, feat-instagram-engage review): the account's send access, its
   * pace and usage recorder; absent (older unit tests) → the read records no usage.
   */
  instagramSendAccessService?:
    | Pick<InstagramSendAccessService, 'readSendAccess' | 'readSendPace' | 'buildUsageRecorder'>
    | undefined;
  instagramOutgoingMessageService: Pick<
    InstagramOutgoingMessageService,
    'findOwnSentMessageIds' | 'matchEchoedMessage' | 'markTappedMessageSent'
  >;
  /**
   * The team inbox's writer (feat-instagram-inbox CVC2, ROUTE row R8): her message and an echo the
   * account sent from the Instagram app, in the event's one transaction; absent (older unit tests)
   * → no conversation is written.
   */
  instagramConversationMessageService?:
    | Pick<
        InstagramConversationMessageRecorder,
        | 'recordInboundMessage'
        | 'recordInstagramAppMessage'
        | 'applyMessageChange'
        | 'deleteCopiedFiles'
      >
    | undefined;
  /**
   * The comment inbox's writer (feat-instagram-engage WC-1, ROUTE row R5): every comment, matched
   * or not, once per Meta comment id, in the event's one transaction; absent (older unit tests) → no
   * comment row is written.
   */
  instagramCommentRecorder?: InstagramCommentRecorder | undefined;
  /**
   * The inbox's file copy (WC-6 — ROUTE row R11): her message's files, added after the event's
   * commit; absent → the inbox upkeep adds them later.
   */
  inboundFileCopyQueue?:
    | {
        enqueueInboundFileCopy(input: {
          organizationPublicId: string;
          messagePublicId: string;
          sentAt: Date;
        }): Promise<void>;
      }
    | undefined;
}

/**
 * The low-priority read of a new contact's Instagram profile (scale review S11, P97): intake adds it
 * after the event's commit instead of calling Meta itself — the contact is saved without it.
 *
 * @remarks
 * The app container wires `enqueueInstagramContactProfileRead` (an `instagram-tasks` task); a unit
 * test passes a recorder. A failed add is logged — the contact simply keeps no profile.
 */
export type InstagramContactProfileReadEnqueue = (input: {
  organizationPublicId: string;
  channelAccountPublicId: string;
  contactPublicId: string;
}) => Promise<void>;

/**
 * The one Meta read intake may still make itself (WH12 step 2): a comment's own time when its
 * webhook came over {@link INSTAGRAM_LATE_COMMENT_MINUTES} minutes late — 3 s, through
 * `metaGraphCircuit`, failing open to the received time. `null` → the received time.
 *
 * @remarks
 * Built by `createInstagramLateCommentTimeReader` (the missed-comment look's file, ROUTE row R39) and
 * passed by the intake worker; {@link NO_LATE_COMMENT_TIME_READ} — `null`, the fail-open path
 * (WH25) — is the default when none is given.
 */
export type InstagramLateCommentTimeReader = (input: {
  scope: OrganizationPrincipalDatabaseScope;
  channelAccountPublicId: string;
  instagramCommentId: string;
  requestId: string;
}) => Promise<Date | null>;

/**
 * The default {@link InstagramLateCommentTimeReader} when none is given: always the received time.
 *
 * @remarks
 * Notes: the fail-open answer (WH25) — no Meta call is made.
 */
export const NO_LATE_COMMENT_TIME_READ: InstagramLateCommentTimeReader = async () => null;

/**
 * The launch's read of a commented post intake has not stored yet (D18, IA17): outside any
 * transaction, through `metaGraphCircuit` per call, failing open. The real client by default; tests
 * pass fakes.
 *
 * @remarks
 * Notes: not one of WH25's two reads — kept at R41 beside the 15-minute "next post" linking (WC-43),
 * because the stored post's publish time serves the `between` scope and its row the missed-comment
 * watch (WH17); a difference (P312, P315).
 */
export interface InstagramWebhookIntakeInstagramClient {
  readInstagramMediaItem: typeof readInstagramMediaItem;
  /** A caption mention's one text read (feat-instagram-engage IM2); absent → no text read. */
  readInstagramMentionedMedia?: typeof readInstagramMentionedMedia;
  /** A comment mention's one text read (IM2); absent → no text read. */
  readInstagramMentionedComment?: typeof readInstagramMentionedComment;
}

/** The real Instagram client's post read and mention reads. */
const INSTAGRAM_CLIENT: InstagramWebhookIntakeInstagramClient = {
  readInstagramMediaItem,
  readInstagramMentionedMedia,
  readInstagramMentionedComment,
};

/**
 * What one intake job did (WH12), returned as the job's result (Bull Board).
 *
 * @remarks
 * - **Algorithm:** `account_not_found` — no account with the job's public id; `drained` — nothing
 *   of the group waits (or its head is leased by another job); `yielded` —
 *   {@link INSTAGRAM_WEBHOOK_EVENTS_PER_JOB} events were handled and a follow-up job added.
 * - **Failure modes:** none — a return shape.
 * - **Side effects:** none.
 * - **Notes:** logged as `app.instagram_webhook.intake_job_completed`.
 */
export interface InstagramWebhookIntakeJobResult {
  outcome: 'account_not_found' | 'drained' | 'yielded';
  processedEventCount: number;
  skippedEventCount: number;
  failedEventCount: number;
}

/** What the event's one transaction decided (before it ran). */
type IntakeDecision =
  | { status: 'processed' }
  | { status: 'skipped'; skipReason: InstagramWebhookEventSkipReason };

/** What one event came to. */
type EventOutcome = 'processed' | 'skipped' | 'failed' | 'claim_lost';

/** What the event's one transaction did, for the log line and the after-commit steps. */
interface TransactionResult {
  outcome: EventOutcome;
  handling:
    | AutomationRunHandlingOutcome
    | 'opted_out'
    | 'owner_message'
    | 'reaction'
    | 'unsent'
    | null;
  runPublicIds: string[];
  /** A contact this event created — her profile is read by a low-priority task after commit. */
  newContactPublicId: string | null;
  /** Her message's files to copy after commit (WC-6, R11). */
  fileCopy?: InboundConversationMessageFileCopy | null;
  /** An unsent message's copied files, removed after commit (feat-instagram-inbox R11, WH5). */
  uploadPublicIdsToDelete?: string[];
}

/** Thrown inside the transaction when the engine found the account gone (`account_unavailable`). */
class AccountUnavailableDuringIntake extends Error {
  constructor() {
    super('account_unavailable');
    this.name = 'AccountUnavailableDuringIntake';
  }
}

/** Everything one claimed event's intake needs. */
interface ClaimedEventContext {
  scope: OrganizationPrincipalDatabaseScope;
  organizationPublicId: string;
  channelAccountPublicId: string;
  services: InstagramWebhookIntakeServices;
  event: InstagramWebhookEventRow;
  claim: InstagramWebhookEventClaimKey;
  isLastAttempt: boolean;
  requestId: string;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
  readLateCommentTime: InstagramLateCommentTimeReader;
  instagramClient: InstagramWebhookIntakeInstagramClient;
}

/** The ids every intake log line carries (WH6) — never the payload, text, email or phone. */
function eventLogFields(context: ClaimedEventContext): Record<string, unknown> {
  return {
    jobId: context.requestId,
    organizationPublicId: context.organizationPublicId,
    channelAccountPublicId: context.channelAccountPublicId,
    instagramWebhookEventPublicId: context.event.public_id,
    eventKind: context.event.event_kind,
    eventKey: context.event.event_key,
    attemptCount: context.event.attempt_count,
  };
}

/**
 * An event's `error_message` (WH12): a code only — never payload text, never the error's own
 * message (a database error can quote a value).
 *
 * @remarks
 * - **Algorithm:** a {@link InstagramWebhookEventPermanentError} → its message (already a code);
 *   anything else → `processing_error:<error name>`, plus Postgres's SQLSTATE when it has one.
 * - **Failure modes:** none — pure.
 * - **Side effects:** none.
 * - **Notes:** exported for the unit test; the repository cuts it to the column's 2000 characters.
 */
export function describeInstagramWebhookIntakeError(error: unknown): string {
  if (error instanceof InstagramWebhookEventPermanentError) return error.message;
  const name = error instanceof Error ? error.name : typeof error;
  const code = getPostgresErrorCode(error);
  return code === undefined ? `processing_error:${name}` : `processing_error:${name}:${code}`;
}

/** A deadlock, a serialization failure or a lock timeout — the transaction is retried (WH12). */
function isRetriedLockError(error: unknown): boolean {
  return isPostgresLockConflict(error) || isPostgresLockTimeout(error);
}

/**
 * Why a claimed event is skipped before its transaction (WH3): the account gone or `revoked` →
 * `account_disconnected`; its switch off → `automation_disabled`, except a kind the team inbox
 * reads (I-D22) — taken in, its decision then skipped so no automation runs. An `error`, paused or
 * stopped account is taken in — its messages wait in its stopped lanes.
 */
function accountSkipReason({
  account,
  eventKind,
}: {
  account: InstagramWebhookProcessingAccount | null;
  eventKind: string;
}): InstagramWebhookEventSkipReason | null {
  if (account === null || account.connectionStatus === 'revoked') return 'account_disconnected';
  if (!(account.isAutomationEnabled || isInboxEventKind(eventKind))) return 'automation_disabled';
  return null;
}

/**
 * Whether this kind is taken in with the switch off — inbox, comment, mention, story insight (I-D22,
 * IC1, IM1, feat-instagram-insights IN4).
 */
function isInboxEventKind(eventKind: string): boolean {
  return INSTAGRAM_SWITCH_OFF_TAKEN_IN_EVENT_KINDS.has(eventKind as InstagramWebhookEventKind);
}

/**
 * Her whole message cleaned as plan §14.4 rule 1 says: lower case, punctuation, symbols and emoji
 * removed, spaces trimmed and folded — "STOP!" is "stop" (ROUTE row R54, AC-19.11).
 */
function cleanStopWordText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\p{P}\p{S}\p{Extended_Pictographic}]|\u200d|\ufe0f/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Whether her text is a stop word of the account (D49, CT6): `STOP_WORDS` plus `extra_stop_words`. */
function isStopWord({ text, extraStopWords }: { text: string | null; extraStopWords: string[] }) {
  if (text === null) return false;
  const word = cleanStopWordText(text);
  return (
    word !== '' &&
    (STOP_WORDS.includes(word) || extraStopWords.some((extra) => cleanStopWordText(extra) === word))
  );
}

/** The facts read before the event's transaction (WH12 step 2) — reads only, no lock held. */
interface PreparedEvent {
  dispatch: InstagramWebhookEventDispatch;
  account: InstagramWebhookProcessingAccount;
  decision: IntakeDecision;
  occurredAt: Date;
  isStopWord: boolean;
  isOwnerChatting: boolean;
  /** A comment's post as stored, or read from Meta when not stored yet (`null` when neither). */
  commentedPost: { stored: InstagramMediaRow | null; read: InstagramMediaGraphItem | null } | null;
}

/** Whether the owner typed to her by hand in the last 6 hours (WH10): an echo not of ours. */
async function readIsOwnerChatting({
  context,
  channelAccount,
  contactInstagramUserId,
}: {
  context: ClaimedEventContext;
  channelAccount: { organizationId: number; channelAccountId: number };
  contactInstagramUserId: string;
}): Promise<boolean> {
  const { scope, services } = context;
  const echoMessageIds = await services.instagramWebhookEventService.listEchoMessageIdsSince({
    scope,
    channelAccount,
    contactInstagramUserId,
    since: new Date(Date.now() - INSTAGRAM_OWNER_CHAT_QUIET_HOURS * 60 * ONE_MINUTE_MILLISECONDS),
  });
  if (echoMessageIds.length === 0) return false;
  const ours = await services.instagramOutgoingMessageService.findOwnSentMessageIds({
    scope,
    channelAccount,
    messageIds: echoMessageIds,
  });
  return echoMessageIds.some((messageId) => !ours.has(messageId));
}

/** WH12 step 2: the account check, the dispatch and the reads its decision needs. */
async function prepareEvent({
  context,
  account,
}: {
  context: ClaimedEventContext;
  account: InstagramWebhookProcessingAccount;
}): Promise<PreparedEvent> {
  const { event, scope, services } = context;
  const dispatch = readInstagramWebhookEventDispatch({
    eventKind: event.event_kind,
    payload: event.payload,
    contactInstagramUserId: event.contact_instagram_user_id,
  });
  const channelAccount = {
    organizationId: account.instagramAccount.organizationId,
    channelAccountId: account.channelAccountId,
  };
  let occurredAt = event.occurred_at ?? event.created_at;
  if (
    (dispatch.inboundKind === 'comment' || dispatch.inboundKind === 'live_comment') &&
    event.created_at.getTime() - occurredAt.getTime() >
      INSTAGRAM_LATE_COMMENT_MINUTES * ONE_MINUTE_MILLISECONDS
  ) {
    // A late webhook: the comment's own time from Meta, failing open (WH12 step 2, WH25).
    try {
      occurredAt =
        (await context.readLateCommentTime({
          scope,
          channelAccountPublicId: context.channelAccountPublicId,
          instagramCommentId: dispatch.instagramCommentId,
          requestId: context.requestId,
        })) ?? occurredAt;
    } catch (error) {
      logger.warn(
        { ...eventLogFields(context), failure: describeInstagramWebhookIntakeError(error) },
        'app.instagram_webhook.comment_time_read_failed',
      );
    }
  }
  let stopWord = false;
  let isOwnerChatting = false;
  let decision: IntakeDecision = { status: 'processed' };
  const typedText = typedTextOf(dispatch);
  if (dispatch.inboundKind === 'message' || typedText !== null) {
    const settings = await services.instagramAccountSettingsService.findSettings({
      scope,
      channelAccount,
    });
    stopWord = isStopWord({
      text: typedText,
      extraStopWords: settings?.extra_stop_words ?? [],
    });
  }
  if (
    dispatch.inboundKind !== 'owner_message' &&
    dispatch.inboundKind !== 'unsend' &&
    dispatch.inboundKind !== 'comment' &&
    dispatch.inboundKind !== 'live_comment'
  ) {
    const recentCount = await services.instagramWebhookEventService.countContactMessageEventsSince({
      scope,
      channelAccount,
      contactInstagramUserId: dispatch.contactInstagramUserId,
      since: new Date(event.created_at.getTime() - ONE_MINUTE_MILLISECONDS),
      // WH1 (F11), always (fix-inbound-flood-window): a closed window — only events saved up to this
      // one count, so her first 20 of a minute are never flood however far the intake lags behind
      // the receiver. `+ 1 ms`: the row's time has microseconds; the id bound orders the events saved
      // in the same instant (one delivery's batch).
      before: new Date(event.created_at.getTime() + 1),
      upToEventId: event.id,
    });
    if (recentCount > INSTAGRAM_INBOUND_FLOOD_PER_MINUTE) {
      decision = { status: 'skipped', skipReason: 'flood' };
    }
  }
  // Read inside a flood too: her chat opening still counts for her broadcast (WH3), and it never
  // opens one while the owner is chatting with her.
  if (
    dispatch.inboundKind === 'message' ||
    dispatch.inboundKind === 'story_reply' ||
    dispatch.inboundKind === 'story_mention' ||
    dispatch.inboundKind === 'shared_post' ||
    (dispatch.inboundKind === 'referral' && dispatch.carriedMessage !== null)
  ) {
    isOwnerChatting = await readIsOwnerChatting({
      context,
      channelAccount,
      contactInstagramUserId: dispatch.contactInstagramUserId,
    });
  }
  const commentedPost =
    dispatch.inboundKind === 'comment' || dispatch.inboundKind === 'live_comment'
      ? await readCommentedPost({ context, account, instagramMediaId: dispatch.instagramMediaId })
      : null;
  return {
    dispatch,
    account,
    decision,
    occurredAt,
    isStopWord: stopWord,
    isOwnerChatting,
    commentedPost,
  };
}

/** `instagram_api:<code>/<subcode>` — or the error's class when Meta sent no code. */
function describeMetaGraphApiError(error: MetaGraphApiError): string {
  if (error.instagramErrorCode === null) return `instagram_api:${error.errorClass}`;
  return error.instagramErrorSubcode === null
    ? `instagram_api:${error.instagramErrorCode}`
    : `instagram_api:${error.instagramErrorCode}/${error.instagramErrorSubcode}`;
}

/**
 * Meta refused the account's token on the post read (D44, the one exception to failing open): the
 * channel account's break (`markAccountBroken` — the guarded status change, the reconnect notice
 * and the lanes' login stop, SN5), then the event fails at once. Any other failure returns, for the caller to fail open.
 */
async function failOnTokenRefusal({
  context,
  account,
  error,
}: {
  context: ClaimedEventContext;
  account: InstagramWebhookProcessingAccount;
  error: unknown;
}): Promise<void> {
  if (!(error instanceof MetaGraphApiError) || error.errorClass !== 'auth') return;
  // The channel account's break: the status change, the reconnect notice and the lanes' login stop.
  await context.services.channelAccountService.markAccountBroken({
    scope: context.scope,
    organizationId: account.instagramAccount.organizationId,
    channelAccountId: account.channelAccountId,
    requestId: context.requestId,
  });
  throw new InstagramWebhookEventPermanentError(describeMetaGraphApiError(error), { cause: error });
}

/**
 * A comment's post (D18, IA17): the stored row, else one fail-open Meta read of it (no lock held) —
 * its publish time for the `between` scope and "next post" linking, its row for the missed-comment
 * watch (P315). The read asks for the post's collab partners only when the account's connection holds
 * `pages_read_engagement`; the client reads again without them when Meta refuses the expansion, so the
 * comment is always matched (feat-instagram-collabs-and-media WK3). It reads only an unstored post, so
 * it never marks a post gone — the missed-comment check does (WK1).
 */
async function readCommentedPost({
  context,
  account,
  instagramMediaId,
}: {
  context: ClaimedEventContext;
  account: InstagramWebhookProcessingAccount;
  instagramMediaId: string;
}): Promise<PreparedEvent['commentedPost']> {
  const stored = await context.services.instagramMediaService.findStoredMedia({
    scope: context.scope,
    channelAccount: {
      organizationId: account.instagramAccount.organizationId,
      channelAccountId: account.channelAccountId,
    },
    instagramMediaId,
  });
  if (stored !== null || account.encryptedAccessToken === null) return { stored, read: null };
  try {
    const read = await context.instagramClient.readInstagramMediaItem({
      encryptedAccessToken: account.encryptedAccessToken,
      instagramMediaId,
      isCollaboratorsIncluded: account.isCollaboratorsAccessGranted,
      requestId: context.requestId,
    });
    return { stored, read };
  } catch (error) {
    await failOnTokenRefusal({ context, account, error });
    logger.warn(
      { ...eventLogFields(context), failure: describeInstagramWebhookIntakeError(error) },
      'app.instagram_webhook.post_read_failed',
    );
    return { stored, read: null };
  }
}

/**
 * A comment's post and "next post" link (D18, AU15) inside the event's transaction: a post read
 * from Meta is stored in a savepoint, then the link in another — a failed store or link is logged
 * and the comment still matched. Answers the stored post (for its missed-comment watch) and its
 * publish time for the engine's `between` scope.
 */
async function linkCommentedPost({
  context,
  account,
  instagramMediaId,
  commentedPost,
}: {
  context: ClaimedEventContext;
  account: InstagramWebhookProcessingAccount;
  instagramMediaId: string;
  commentedPost: PreparedEvent['commentedPost'];
}): Promise<InstagramMediaRow | null> {
  const { scope, services } = context;
  const channelAccount = {
    organizationId: account.instagramAccount.organizationId,
    channelAccountId: account.channelAccountId,
  };
  let storedPost = commentedPost?.stored ?? null;
  const mediaItem = commentedPost?.read ?? null;
  if (storedPost === null && mediaItem !== null) {
    try {
      storedPost =
        (await withSavepoint(() =>
          services.instagramMediaService.upsertFromInstagram({ scope, channelAccount, mediaItem }),
        )) ?? null;
    } catch (error) {
      // An answer the media service cannot map is Meta's fault — logged, the comment still matched.
      if (!(error instanceof MetaGraphApiError)) throw error;
      logger.warn(
        { ...eventLogFields(context), failure: describeInstagramWebhookIntakeError(error) },
        'app.instagram_webhook.post_store_failed',
      );
    }
  }
  if (storedPost === null) return null;
  const publishedAt = storedPost.published_at;
  try {
    await withSavepoint(() =>
      services.automationService.linkNextPostAutomations({
        scope,
        channelAccountPublicId: context.channelAccountPublicId,
        instagramMediaId,
        publishedAt,
      }),
    );
  } catch (error) {
    logger.warn(
      { ...eventLogFields(context), failure: describeInstagramWebhookIntakeError(error) },
      'app.instagram_webhook.next_post_link_failed',
    );
  }
  return storedPost;
}

/** The engine's answers that leave a post unwatched: no automation took the comment (WH17). */
const UNWATCHED_COMMENT_OUTCOMES: ReadonlySet<AutomationRunHandlingOutcome> = new Set([
  'nothing_matched',
  'account_unavailable',
]);

/**
 * Starts a post's missed-comment watch (WH17, WC-26) the first time one of its comments reaches a
 * live comment automation: `comments_next_check_at` 30 minutes on and the comment as its last seen,
 * in a savepoint of the event's transaction — written once per watch (a watched post's later
 * comments do not touch the row), a failure logged and the comment still taken in. A Live is not
 * watched (its comments are not read back).
 */
async function startCommentWatch({
  context,
  account,
  storedPost,
  occurredAt,
}: {
  context: ClaimedEventContext;
  account: InstagramWebhookProcessingAccount;
  storedPost: InstagramMediaRow;
  occurredAt: Date;
}): Promise<void> {
  if (storedPost.comments_next_check_at !== null || storedPost.media_product_type === 'live')
    return;
  try {
    await withSavepoint(() =>
      context.services.instagramMediaService.updateCommentWatch({
        scope: context.scope,
        channelAccount: {
          organizationId: account.instagramAccount.organizationId,
          channelAccountId: account.channelAccountId,
        },
        instagramMediaId: storedPost.instagram_media_id,
        watch: {
          commentsNextCheckAt: new Date(
            Date.now() + INSTAGRAM_MISSED_COMMENT_ROUND_MINUTES * ONE_MINUTE_MILLISECONDS,
          ),
          lastCommentAt: occurredAt,
        },
      }),
    );
  } catch (error) {
    logger.warn(
      { ...eventLogFields(context), failure: describeInstagramWebhookIntakeError(error) },
      'app.instagram_webhook.comment_watch_start_failed',
    );
  }
}

/** The comment run's kind (WH27): a Live comment, else an ad's comment when it carries an ad id. */
function commentRunKindOf(dispatch: {
  inboundKind: 'comment' | 'live_comment';
  adId: string | null;
}): 'live_comment' | 'comment' | 'ad_comment' {
  if (dispatch.inboundKind === 'live_comment') return 'live_comment';
  return dispatch.adId === null ? 'comment' : 'ad_comment';
}

/**
 * A stored story's or post's publish time (feat-automation-triggers AT5, AT8): a replied-to story
 * for a story reply's `between`, a boosted post for its ad comment's `between` / `from_post`. Never
 * Meta: one not stored answers `null`, which no date range matches.
 */
async function readStoredMediaPublishedAt({
  context,
  account,
  instagramMediaId,
}: {
  context: ClaimedEventContext;
  account: InstagramWebhookProcessingAccount;
  instagramMediaId: string | null;
}): Promise<Date | null> {
  if (instagramMediaId === null) return null;
  const stored = await context.services.instagramMediaService.findStoredMedia({
    scope: context.scope,
    channelAccount: {
      organizationId: account.instagramAccount.organizationId,
      channelAccountId: account.channelAccountId,
    },
    instagramMediaId,
  });
  return stored?.published_at ?? null;
}

/**
 * A comment or live comment's run: links the commented post, starts the run, then the comment
 * watch (WH13; feat-automation-triggers AT9 reads the boosted ad's post time).
 */
async function startCommentRunForDispatch({
  context,
  prepared,
  trigger,
  dispatch,
}: {
  context: ClaimedEventContext;
  prepared: PreparedEvent;
  trigger: AutomationRunTriggerInput;
  dispatch: Extract<PreparedEvent['dispatch'], { inboundKind: 'comment' | 'live_comment' }>;
}): Promise<AutomationRunHandlingResult> {
  const { automationRunService } = context.services;
  const storedPost = await linkCommentedPost({
    context,
    account: prepared.account,
    instagramMediaId: dispatch.instagramMediaId,
    commentedPost: prepared.commentedPost,
  });
  const mediaPublishedAt = storedPost?.published_at ?? null;
  const handled = await automationRunService.startCommentRun({
    ...trigger,
    kind: commentRunKindOf(dispatch),
    commentId: dispatch.instagramCommentId,
    mediaId: dispatch.instagramMediaId,
    adId: dispatch.adId,
    parentCommentId: dispatch.parentCommentId,
    isOwnComment: false,
    mediaPublishedAt,
    originalMediaId: dispatch.adId === null ? null : dispatch.originalMediaId,
    originalMediaPublishedAt:
      dispatch.adId === null
        ? null
        : await readStoredMediaPublishedAt({
            context,
            account: prepared.account,
            instagramMediaId: dispatch.originalMediaId,
          }),
    text: dispatch.text,
    commenterUsername: dispatch.username,
  });
  if (storedPost !== null && !UNWATCHED_COMMENT_OUTCOMES.has(handled.outcome)) {
    await startCommentWatch({
      context,
      account: prepared.account,
      storedPost,
      occurredAt: prepared.occurredAt,
    });
  }
  return handled;
}

/** The run engine's entry point for the dispatched kind (WH13, WH27; 4.B.10). */
async function callRunEngine({
  context,
  prepared,
  trigger,
  isFirstMessage,
  broadcastStartAutomationPublicId = null,
}: {
  context: ClaimedEventContext;
  prepared: PreparedEvent;
  trigger: AutomationRunTriggerInput;
  /** Her first message in the chat (`first_message_at` was empty) — plan §4.3 level 4. */
  isFirstMessage: boolean;
  /** A tapped broadcast button's "start automation" (§ 7.A.10); `null` — none. */
  broadcastStartAutomationPublicId?: string | null;
}): Promise<AutomationRunHandlingResult | null> {
  const { automationRunService } = context.services;
  const { dispatch } = prepared;
  switch (dispatch.inboundKind) {
    case 'comment':
    case 'live_comment':
      return startCommentRunForDispatch({ context, prepared, trigger, dispatch });
    case 'message':
    case 'story_reply':
    case 'story_mention':
    case 'shared_post':
      return automationRunService.handleDirectMessage({
        ...trigger,
        kind: dispatch.inboundKind,
        text: dispatch.text,
        quickReplyPayload: dispatch.quickReplyPayload,
        attachmentEmail: dispatch.attachmentEmail,
        storyId: dispatch.storyId,
        storyPublishedAt:
          dispatch.inboundKind === 'story_reply'
            ? await readStoredMediaPublishedAt({
                context,
                account: prepared.account,
                instagramMediaId: dispatch.storyId,
              })
            : null,
        sharedMediaId: dispatch.sharedMediaId,
        isStoryShare: dispatch.isStoryShare,
        isFirstMessage,
        isOwnerChatting: prepared.isOwnerChatting,
      });
    case 'postback':
      // A broadcast message's button starts the automation it names for her (§ 7.A.10).
      if (dispatch.broadcastPublicId !== null) {
        if (broadcastStartAutomationPublicId === null) return null;
        return automationRunService.handleButtonClick({
          ...trigger,
          kind: 'broadcast_tap',
          automationPublicId: broadcastStartAutomationPublicId,
        });
      }
      // A payload this engine never sent names no run: nothing continues (D18).
      if (dispatch.button === null) return null;
      return automationRunService.handleButtonClick({
        ...trigger,
        kind: 'postback',
        ...dispatch.button,
      });
    case 'starter_question':
      return automationRunService.handleButtonClick({
        ...trigger,
        kind: 'starter_question',
        starterQuestion: dispatch.starterQuestion,
      });
    case 'referral':
      // Her message the referral rode on goes on as a message when no automation takes the
      // referral (the engine's fall-back, like a paused starter question's).
      return automationRunService.handleButtonClick({
        ...trigger,
        kind: dispatch.adId === null ? 'ref_link' : 'ad_message',
        refCode: dispatch.refCode,
        adId: dispatch.adId,
        carriedMessage:
          dispatch.carriedMessage === null
            ? null
            : {
                ...dispatch.carriedMessage,
                isFirstMessage,
                isOwnerChatting: prepared.isOwnerChatting,
              },
      });
    default:
      return null;
  }
}

/**
 * Her typed text the stop word reads: a message's, or the message a referral rode on (a
 * click-to-DM ad's first DM); `null` for every other kind.
 */
function typedTextOf(dispatch: InstagramWebhookEventDispatch): string | null {
  if (dispatch.inboundKind === 'message') return dispatch.text;
  if (dispatch.inboundKind === 'referral') return dispatch.carriedMessage?.text ?? null;
  return null;
}

/** The guarded first statement (WH12 step 3): the event final while it still waits. */
function markEventFinal({
  context,
  decision,
}: {
  context: ClaimedEventContext;
  decision: IntakeDecision;
}): Promise<boolean> {
  const { scope, services, claim } = context;
  // WH4: the payload is kept masked for 72 h (with `SCALED_SWEEPS_ENABLED`), for the replay.
  const payload = context.event.payload;
  return decision.status === 'processed'
    ? services.instagramWebhookEventService.markEventProcessed({ scope, claim, payload })
    : services.instagramWebhookEventService.markEventSkipped({
        scope,
        claim,
        skipReason: decision.skipReason,
        payload,
      });
}

/** The event kinds that record her contact — the ones an erasure must not undo (WH6). */
const CONTACT_RECORDING_KINDS: ReadonlySet<string> = new Set([
  'comment',
  'live_comment',
  'message',
  'story_reply',
  'story_mention',
  'shared_post',
  'postback',
  'starter_question',
  'referral',
  'reaction',
]);

/** The message kinds keyed `message:<mid>` — the ones an earlier unsend keeps from starting (WH5). */
const UNSENDABLE_MESSAGE_KINDS: ReadonlySet<string> = new Set([
  'message',
  'story_reply',
  'story_mention',
  'shared_post',
]);

/** The prefix of a message's event key (`message:<mid>`). */
const MESSAGE_EVENT_KEY_PREFIX = 'message:';

/**
 * The skip intake decides under her contact's lock (fix-dm-engine-hardening, with
 * `SCALED_SWEEPS_ENABLED`): `erased` — the event happened (Meta's time) before her contact's
 * erasure (WH6, F30), so it never starts her afresh; `unsent` — she took this message back before
 * it was taken in (WH5, F28), so it starts nothing. `null` — take it in.
 */
async function readLockedSkipReason({
  context,
  prepared,
}: {
  context: ClaimedEventContext;
  prepared: PreparedEvent;
}): Promise<InstagramWebhookEventSkipReason | null> {
  const { dispatch } = prepared;
  if (!(env.SCALED_SWEEPS_ENABLED && CONTACT_RECORDING_KINDS.has(dispatch.inboundKind))) {
    return null;
  }
  const { scope, services, event } = context;
  const channelAccount = {
    organizationId: prepared.account.instagramAccount.organizationId,
    channelAccountId: prepared.account.channelAccountId,
  };
  const erasedAt = await services.instagramWebhookEventService.findContactErasedAt({
    scope,
    channelAccount,
    contactInstagramUserId: dispatch.contactInstagramUserId,
  });
  if (erasedAt !== null && prepared.occurredAt.getTime() < erasedAt.getTime()) return 'erased';
  if (
    UNSENDABLE_MESSAGE_KINDS.has(dispatch.inboundKind) &&
    event.event_key.startsWith(MESSAGE_EVENT_KEY_PREFIX)
  ) {
    const isUnsent = await services.instagramWebhookEventService.hasRecentUnsend({
      scope,
      channelAccount,
      instagramMessageId: event.event_key.slice(MESSAGE_EVENT_KEY_PREFIX.length),
    });
    if (isUnsent) return 'unsent';
  }
  return null;
}

/**
 * Keeps why the run engine started or moved nothing (fix-instagram-automation-test-run WH1): the
 * engine's `ignoredReason` as the event's `ignored_reason`, in the event's unit, after the engine —
 * the event stays `processed`. Nothing when a run started or moved, or nothing matched.
 */
async function recordIgnoredReason({
  context,
  handled,
}: {
  context: ClaimedEventContext;
  handled: AutomationRunHandlingResult | null;
}): Promise<void> {
  const ignoredReason = handled?.ignoredReason ?? null;
  if (ignoredReason === null) return;
  await context.services.instagramWebhookEventService.recordEventIgnoredReason({
    scope: context.scope,
    claim: context.claim,
    ignoredReason,
  });
}

/**
 * The part of the event's transaction after her contact is recorded (WH12 step 3, WH13, WH16): a
 * stop word opts her out first (even inside a flood); a skipped event starts no run — one skipped
 * `automation_disabled`, `flood` or `account_disconnected` still counts for her broadcast
 * (fix-instagram-automation-test-run WH3); a reaction stops there; else the run engine's entry
 * point (automation → runs, the one lock order), then her broadcast.
 */
async function decideAfterContact({
  context,
  prepared,
  databaseHandle,
  recorded,
}: {
  context: ClaimedEventContext;
  prepared: PreparedEvent;
  databaseHandle: WorkerDatabaseHandle;
  recorded: Awaited<ReturnType<ContactService['recordInboundContactEvent']>>;
}): Promise<Pick<TransactionResult, 'handling' | 'runPublicIds'>> {
  const { scope, services } = context;
  if (prepared.isStopWord) {
    // Her waiting messages skipped, her open runs cancelled (the pause steps, CT6).
    await services.contactService.recordContactOptOut({
      databaseHandle,
      organizationId: prepared.account.instagramAccount.organizationId,
      contactId: recorded.contact.id,
      optedOutAt: prepared.occurredAt,
    });
    return { handling: 'opted_out', runPublicIds: [] };
  }
  if (prepared.decision.status === 'skipped') {
    if (BROADCAST_COUNTED_SKIP_REASONS.has(prepared.decision.skipReason)) {
      // WH3 (D6): no run, but her tap and her reply still count for her broadcast.
      const broadcastTap = await readTapBeforeEngine({ context, prepared, databaseHandle });
      await recordBroadcastActivity({
        context,
        prepared,
        databaseHandle,
        contactId: recorded.contact.id,
        broadcastTap,
      });
    }
    return { handling: null, runPublicIds: [] };
  }
  if (prepared.dispatch.inboundKind === 'reaction')
    return { handling: 'reaction', runPublicIds: [] };
  const broadcastTap = await readTapBeforeEngine({ context, prepared, databaseHandle });
  const handled = await callRunEngine({
    context,
    prepared,
    trigger: {
      scope,
      channelAccountPublicId: context.channelAccountPublicId,
      contact: recorded.contact,
      event: runEventOf({ context, prepared }),
    },
    isFirstMessage: recorded.isFirstMessage,
    broadcastStartAutomationPublicId: broadcastTap?.startAutomationPublicId ?? null,
  });
  if (handled?.outcome === 'account_unavailable') throw new AccountUnavailableDuringIntake();
  await recordIgnoredReason({ context, handled });
  await recordBroadcastActivity({
    context,
    prepared,
    databaseHandle,
    contactId: recorded.contact.id,
    broadcastTap,
  });
  return { handling: handled?.outcome ?? 'ignored', runPublicIds: handled?.runPublicIds ?? [] };
}

/**
 * Her event's broadcast bookkeeping, in the event's unit after the engine (or in its place when the
 * event was skipped but still counts — WH3): a broadcast button's tap adds to its `taps`; a chat
 * message records her reply and her chat opening. Each write is set once (the event is final once;
 * a reply sets `replied_at` only where it is unset).
 */
async function recordBroadcastActivity({
  context,
  prepared,
  databaseHandle,
  contactId,
  broadcastTap,
}: {
  context: ClaimedEventContext;
  prepared: PreparedEvent;
  databaseHandle: WorkerDatabaseHandle;
  contactId: number;
  broadcastTap: { broadcastId: number } | null;
}): Promise<void> {
  const { services } = context;
  const organizationId = prepared.account.instagramAccount.organizationId;
  if (broadcastTap !== null) {
    // The broadcast's `taps` + 1 (§ 7.A.10) — after the engine, in the one lock order.
    await services.broadcastRecipientService.recordBroadcastTap({
      databaseHandle,
      organizationId,
      broadcastId: broadcastTap.broadcastId,
    });
  }
  if (!BROADCAST_REPLY_KINDS.has(prepared.dispatch.inboundKind)) return;
  // Her reply after a broadcast (BC17) — after the engine, so the lock order stays contact →
  // automation → runs, then her recipients.
  await services.broadcastRecipientService.recordContactReply({
    databaseHandle,
    organizationId,
    contactId,
    repliedAt: prepared.occurredAt,
  });
  // Her chat opened: a "when her chat opens" broadcast she matches makes her row (BC17, R47) —
  // after the engine, so a run it just started holds her (an open-run key) and she waits.
  await services.broadcastRecipientService.handleChatOpened({
    databaseHandle,
    scope: context.scope,
    organizationId,
    channelAccountId: prepared.account.channelAccountId,
    contactId,
    isOwnerChatting: prepared.isOwnerChatting,
  });
}

/**
 * A tap's work before the run engine, in the tap's unit: the message whose button she tapped goes
 * `unknown` → `sent` (her tap proves it arrived — the payload's `igm_…`, R44) and its run hears it,
 * and a broadcast
 * message's button names its broadcast and the automation it starts (§ 7.A.10, R45). `null` when
 * the event is no tap on a broadcast's button.
 */
async function readTapBeforeEngine({
  context,
  prepared,
  databaseHandle,
}: {
  context: ClaimedEventContext;
  prepared: PreparedEvent;
  databaseHandle: WorkerDatabaseHandle;
}): Promise<{ broadcastId: number; startAutomationPublicId: string | null } | null> {
  const { dispatch } = prepared;
  if (dispatch.inboundKind !== 'postback') return null;
  const organizationId = prepared.account.instagramAccount.organizationId;
  if (dispatch.messagePublicId !== null) {
    // Her tap proves the message it rides on — its run hears `sent` first, so the engine below
    // takes the tap as an answer, never as a reason to send that step again (fix-late-send-proof B2).
    await context.services.instagramOutgoingMessageService.markTappedMessageSent({
      scope: context.scope,
      databaseHandle,
      organizationId,
      messagePublicId: dispatch.messagePublicId,
    });
  }
  if (dispatch.broadcastPublicId === null) return null;
  return context.services.broadcastRecipientService.findBroadcastTap({
    databaseHandle,
    organizationId,
    broadcastPublicId: dispatch.broadcastPublicId,
  });
}

/**
 * The event's one transaction (WH12 step 3) — the first statement marks the event final while it
 * still waits (0 rows → another run did it: stop), then contact → run engine (automation → runs) →
 * the message rows (6, through the engine's sending port), in the one lock order (WH26).
 */
/**
 * Her first message after an ad starts the 7-day ad window (feat-automation-health AW2): a
 * referral that names an ad and carries her message records it on her contact; any other event
 * records nothing.
 */
async function recordAdConversationStart({
  context,
  prepared,
  databaseHandle,
  contactId,
}: {
  context: ClaimedEventContext;
  prepared: PreparedEvent;
  databaseHandle: WorkerDatabaseHandle;
  contactId: number;
}): Promise<void> {
  const { dispatch, account } = prepared;
  if (
    dispatch.inboundKind !== 'referral' ||
    dispatch.adId === null ||
    dispatch.carriedMessage === null
  ) {
    return;
  }
  await context.services.contactService.recordContactAdConversation({
    databaseHandle,
    organizationId: account.instagramAccount.organizationId,
    contactId,
    occurredAt: prepared.occurredAt,
  });
}

/**
 * Her message into the team inbox (CVC2, K1) — the event's conversation message, when it has one,
 * saved on her conversation; returns the file copy to enqueue after the commit, or `null`.
 */
async function recordConversationMessage({
  context,
  prepared,
  databaseHandle,
  contactId,
}: {
  context: ClaimedEventContext;
  prepared: PreparedEvent;
  databaseHandle: WorkerDatabaseHandle;
  contactId: number;
}): Promise<InboundConversationMessageFileCopy | null> {
  const conversationMessage = readInstagramWebhookConversationMessage({
    eventKind: context.event.event_kind,
    payload: context.event.payload,
  });
  if (conversationMessage === null) return null;
  return (
    (await context.services.instagramConversationMessageService?.recordInboundMessage({
      databaseHandle,
      organizationId: prepared.account.instagramAccount.organizationId,
      noticeScope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: context.organizationPublicId }),
      channelAccountId: prepared.account.channelAccountId,
      contactId,
      message: conversationMessage,
      sentAt: prepared.occurredAt,
    })) ?? null
  );
}

/**
 * The comment inbox's row for a comment event (feat-instagram-engage WC-1): once per Meta comment
 * id, matched by an automation or not, in the event's own transaction after her contact. Any other
 * kind writes nothing.
 */
async function recordCommentRow({
  context,
  prepared,
  databaseHandle,
  contactId,
}: {
  context: ClaimedEventContext;
  prepared: PreparedEvent;
  databaseHandle: WorkerDatabaseHandle;
  contactId: number;
}): Promise<void> {
  const { dispatch, account } = prepared;
  if (dispatch.inboundKind !== 'comment' && dispatch.inboundKind !== 'live_comment') return;
  await context.services.instagramCommentRecorder?.recordWebhookComment({
    databaseHandle,
    organizationId: account.instagramAccount.organizationId,
    channelAccountId: account.channelAccountId,
    contactId,
    instagramCommentId: dispatch.instagramCommentId,
    instagramMediaId: dispatch.instagramMediaId,
    parentInstagramCommentId: dispatch.parentCommentId,
    username: dispatch.username,
    commenterInstagramUserId: dispatch.contactInstagramUserId,
    text: dispatch.text,
    commentedAt: prepared.occurredAt,
  });
}

async function runEventTransaction({
  context,
  prepared,
}: {
  context: ClaimedEventContext;
  prepared: PreparedEvent;
}): Promise<TransactionResult> {
  const { scope, services } = context;
  const { dispatch, account, decision } = prepared;
  const organizationId = account.instagramAccount.organizationId;
  return context.runInDatabaseSlot(() =>
    withAppDatabaseContext({
      scope,
      callback: async (databaseHandle: WorkerDatabaseHandle): Promise<TransactionResult> => {
        const empty = { handling: null, runPublicIds: [], newContactPublicId: null };
        // Lock order (WH26): her contact first, before the mark — two intake jobs of one person
        // queue here; an erase holding her goes first and the event then starts her afresh (CT9) —
        // or, with `SCALED_SWEEPS_ENABLED`, is skipped `erased` when it happened before (WH6).
        const lockedContactId = await services.contactService.lockInboundContact({
          databaseHandle,
          organizationId,
          channelAccountId: account.channelAccountId,
          providerUserId: dispatch.contactInstagramUserId,
        });
        const early = await markLockedEvent({
          context,
          prepared,
          databaseHandle,
          lockedContactId,
        });
        // An unsend is handled whole in `markLockedEvent` (it returns), so it never gets here.
        if (early !== null || dispatch.inboundKind === 'unsend') {
          return early ?? { outcome: decision.status, ...empty, handling: 'unsent' };
        }
        if (dispatch.inboundKind === 'owner_message') {
          await takeInOwnerEcho({ context, prepared, dispatch, databaseHandle });
          return { outcome: decision.status, ...empty, handling: 'owner_message' };
        }
        // Lock order (WH26): her contact first — the upsert locks her row.
        const isComment =
          dispatch.inboundKind === 'comment' || dispatch.inboundKind === 'live_comment';
        const recorded = await services.contactService.recordInboundContactEvent({
          databaseHandle,
          organizationId,
          channelAccountId: account.channelAccountId,
          providerUserId: dispatch.contactInstagramUserId,
          kind: dispatch.inboundKind,
          occurredAt: prepared.occurredAt,
          username: isComment ? dispatch.username : null,
        });
        await recordAdConversationStart({
          context,
          prepared,
          databaseHandle,
          contactId: recorded.contact.id,
        });
        const decided = await decideAfterContact({ context, prepared, databaseHandle, recorded });
        // Her comment into the comment inbox (WC-1) — matched or not, after the engine.
        await recordCommentRow({
          context,
          prepared,
          databaseHandle,
          contactId: recorded.contact.id,
        });
        // Her message into the team inbox — after the engine, so the lock order stays contact →
        // automation → runs, then her conversation (CVC2, K1).
        const fileCopy = isComment
          ? null
          : await recordConversationMessage({
              context,
              prepared,
              databaseHandle,
              contactId: recorded.contact.id,
            });
        return {
          outcome: decision.status,
          ...decided,
          newContactPublicId: recorded.isNewContact ? recorded.contact.public_id : null,
          fileCopy,
        };
      },
    }),
  );
}

/**
 * The account's own message (an echo) inside the event's unit (WH10, CV4): our send whose Meta id
 * was not saved yet becomes `sent` — also one her next action re-opened to `waiting` before this echo
 * came (fix-unknown-question-reask B5); else the owner typed it in the Instagram app and the team
 * inbox keeps it as the account's own message.
 *
 * @remarks
 * Algorithm: match the echo with the account's recent sends (with the fence on, fix-dm-engine-hardening
 * WH8, an echo of a send still in flight is held, never dropped); only a `none` answer records the
 * Instagram-app message. Failure modes: a database error propagates (the event's unit rolls back).
 * Side effects: the matched send's status, or one conversation message.
 */
async function takeInOwnerEcho({
  context,
  prepared,
  dispatch,
  databaseHandle,
}: {
  context: ClaimedEventContext;
  prepared: PreparedEvent;
  dispatch: Extract<InstagramWebhookEventDispatch, { inboundKind: 'owner_message' }>;
  databaseHandle: WorkerDatabaseHandle;
}): Promise<void> {
  const { scope, services } = context;
  const { account } = prepared;
  const organizationId = account.instagramAccount.organizationId;
  // WH10: our own message whose send was not saved with Meta's id yet → `sent`; else the owner
  // typed it — the quiet time reads this processed echo (6 hours).
  const echoMatch = await services.instagramOutgoingMessageService.matchEchoedMessage({
    scope,
    organizationId,
    channelAccountId: account.channelAccountId,
    contactInstagramUserId: dispatch.contactInstagramUserId,
    instagramMessageId: dispatch.instagramMessageId,
    withinMinutes: INSTAGRAM_ECHO_MATCH_MINUTES,
    echoText: dispatch.echoText,
    echoAttachmentType: dispatch.echoAttachmentType,
    // The window counts back from Meta's own time of the echo, not from now: a webhook backlog
    // must not turn our own late echo into a message the owner typed (fix-late-send-proof B3).
    echoOccurredAt: prepared.occurredAt,
  });
  if (echoMatch !== 'none') return;
  // Typed in the Instagram app (CV4): the inbox keeps it as the account's own message.
  await services.instagramConversationMessageService?.recordInstagramAppMessage({
    databaseHandle,
    organizationId,
    channelAccountId: account.channelAccountId,
    contactInstagramUserId: dispatch.contactInstagramUserId,
    metaMessageId: dispatch.instagramMessageId,
    text: readInstagramWebhookEchoText(context.event.payload),
    sentAt: prepared.occurredAt,
  });
}

/**
 * The steps right after her lock (WH12 step 3; fix-dm-engine-hardening WH5, WH6): a skip decided
 * under the lock (`erased`, `unsent`), else the event marked final — and an unsend handled whole.
 * Answers the transaction's result when it ends here, else `null` (the mark held: go on).
 */
async function markLockedEvent({
  context,
  prepared,
  databaseHandle,
  lockedContactId,
}: {
  context: ClaimedEventContext;
  prepared: PreparedEvent;
  databaseHandle: WorkerDatabaseHandle;
  lockedContactId: number | null;
}): Promise<TransactionResult | null> {
  const empty = { handling: null, runPublicIds: [], newContactPublicId: null };
  const { dispatch, decision } = prepared;
  const lockedSkipReason = await readLockedSkipReason({ context, prepared });
  if (lockedSkipReason !== null) {
    // Decided under her lock, so an erase or an unsend that committed first is seen.
    const skipped = { status: 'skipped', skipReason: lockedSkipReason } as const;
    const isMarked = await markEventFinal({ context, decision: skipped });
    return { outcome: isMarked ? 'skipped' : 'claim_lost', ...empty };
  }
  if (!(await markEventFinal({ context, decision }))) return { outcome: 'claim_lost', ...empty };
  if (dispatch.inboundKind !== 'unsend') return null;
  // WH5: her unsend ends the runs the message started and cancels their waiting replies; its own
  // key is the marker for the message, should that arrive after it.
  if (lockedContactId !== null) {
    await context.services.automationRunService.endUnsentMessageRuns({
      databaseHandle,
      scope: context.scope,
      organizationId: prepared.account.instagramAccount.organizationId,
      contactId: lockedContactId,
      eventKey: `${MESSAGE_EVENT_KEY_PREFIX}${dispatch.instagramMessageId}`,
    });
  }
  // The team inbox erases the message too (feat-instagram-inbox R11, WC-2), in this unit — as the
  // `unsent` kind does with the flag off; its copied files go after the commit.
  const change = readInstagramWebhookConversationMessageChange({
    eventKind: context.event.event_kind,
    payload: context.event.payload,
  });
  const applied =
    change === null
      ? undefined
      : await context.services.instagramConversationMessageService?.applyMessageChange({
          databaseHandle,
          organizationId: prepared.account.instagramAccount.organizationId,
          channelAccountId: prepared.account.channelAccountId,
          change,
          occurredAt: prepared.occurredAt,
        });
  return {
    outcome: decision.status,
    ...empty,
    handling: 'unsent',
    uploadPublicIdsToDelete: applied?.uploadPublicIdsToDelete ?? [],
  };
}

/** The engine's event (4.B.10): its key, its own id (the "every time" once key, D65), its time. */
function runEventOf({
  context,
  prepared,
}: {
  context: ClaimedEventContext;
  prepared: PreparedEvent;
}): AutomationRunEvent {
  const { event } = context;
  return {
    eventKey: event.event_key,
    eventId: event.event_key.slice(event.event_key.indexOf(':') + 1),
    occurredAt: prepared.occurredAt,
    isLastAttempt: context.isLastAttempt,
    requestId: context.requestId,
  };
}

/** WH12 step 3 with its lock retries: a deadlock or lock timeout runs the transaction again ×3. */
async function runEventTransactionWithLockRetries({
  context,
  prepared,
}: {
  context: ClaimedEventContext;
  prepared: PreparedEvent;
}): Promise<TransactionResult> {
  for (let retry = 0; ; retry += 1) {
    try {
      return await runEventTransaction({ context, prepared });
    } catch (error) {
      if (!isRetriedLockError(error) || retry >= INSTAGRAM_INTAKE_LOCK_RETRIES) throw error;
      logger.warn(
        { ...eventLogFields(context), retry: retry + 1, code: getPostgresErrorCode(error) },
        'app.instagram_webhook.event_lock_retry',
      );
    }
  }
}

/** Marks a claimed event `skipped` outside the event transaction (WH3) and logs it. */
async function skipClaimedEvent({
  context,
  skipReason,
}: {
  context: ClaimedEventContext;
  skipReason: InstagramWebhookEventSkipReason;
}): Promise<EventOutcome> {
  const { services, scope, claim } = context;
  const isMarked = await context.runInDatabaseSlot(() =>
    services.instagramWebhookEventService.markEventSkipped({
      scope,
      claim,
      skipReason,
      payload: context.event.payload,
    }),
  );
  logger.info(
    { ...eventLogFields(context), skipReason, isMarked },
    'app.instagram_webhook.event_skipped',
  );
  return isMarked ? 'skipped' : 'claim_lost';
}

/**
 * Gives a claim back **with its try** (the attempt count goes back down, the lease ends) — best
 * effort, outside the limiter: a give-back that waited for a slot could find none under the same
 * contention and leave the try spent (fix-intake-slot-try P-D6). If it fails, the 5-minute lease
 * ends on its own.
 */
async function releaseClaimWithItsTry(context: ClaimedEventContext): Promise<void> {
  const { services, scope, claim } = context;
  await services.instagramWebhookEventService
    .releaseEventClaim({ scope, claim })
    .catch(() => undefined);
}

/**
 * A failure of one claimed event (WH12): Postgres unreachable or a lost connection — and no
 * worker database slot within the limiter's wait, contention rather than the event's fault
 * (fix-intake-slot-try) — gives the claim back **without using a try**, on every try (the 5th
 * included), and rethrows (the job retries with backoff); a permanent refusal
 * fails the event at once with no `next_attempt_at`; the 5th failed try fails it with
 * `next_attempt_at` an hour later (the pick-up tries it again, WH17); any earlier failure ends the
 * lease (the try kept) and rethrows, so the group's job retries with backoff.
 */
async function settleFailedEvent({
  context,
  error,
}: {
  context: ClaimedEventContext;
  error: unknown;
}): Promise<EventOutcome> {
  const { services, scope, claim } = context;
  if (isDatabaseUnavailableError(error)) {
    await releaseClaimWithItsTry(context);
    logger.warn(eventLogFields(context), 'app.instagram_webhook.event_released_for_database');
    throw error;
  }
  if (error instanceof WorkerDatabaseSlotUnavailableError) {
    await releaseClaimWithItsTry(context);
    logger.warn(
      { ...eventLogFields(context), limiterName: error.limiterName },
      'app.instagram_webhook.event_released_for_slot',
    );
    throw error;
  }
  const errorMessage = describeInstagramWebhookIntakeError(error);
  const isPermanent = error instanceof InstagramWebhookEventPermanentError;
  if (isPermanent || context.isLastAttempt) {
    const isMarked = await context.runInDatabaseSlot(() =>
      services.instagramWebhookEventService.markEventFailed({
        scope,
        claim,
        errorMessage,
        retryAfterMinutes: isPermanent ? null : INSTAGRAM_WEBHOOK_EVENT_RETRY_AFTER_MINUTES,
      }),
    );
    logger.warn(
      { ...eventLogFields(context), errorMessage, isMarked },
      'app.instagram_webhook.event_failed',
    );
    return isMarked ? 'failed' : 'claim_lost';
  }
  await context.runInDatabaseSlot(() =>
    services.instagramWebhookEventService.releaseEventClaim({ scope, claim, isAttemptSpent: true }),
  );
  logger.warn(
    { ...eventLogFields(context), errorMessage },
    'app.instagram_webhook.event_retry_scheduled',
  );
  throw error;
}

/** Whether a saved kind is a change to a message the inbox holds (edit, unsend, read receipt). */
function isMessageChangeKind(eventKind: string): boolean {
  return (INSTAGRAM_WEBHOOK_MESSAGE_CHANGE_EVENT_KINDS as readonly string[]).includes(eventKind);
}

/**
 * The team inbox's path for an edit, an unsend or a read receipt (WC-2, CV9 — feat-instagram-inbox
 * ROUTE row R11): never her contact's activity or an automation's start — one unit marks the event
 * `processed` and applies the change to the message the inbox holds; an unsend's copies are removed
 * after the commit.
 *
 * @remarks
 * Failure modes: a database error propagates to {@link settleFailedEvent} (the caller's catch).
 * Side effects: the event's status, the message and conversation rows; copied files removed.
 */
async function takeInMessageChange({
  context,
  account,
}: {
  context: ClaimedEventContext;
  account: InstagramWebhookProcessingAccount;
}): Promise<EventOutcome> {
  const { scope, services, claim, event } = context;
  const organizationId = account.instagramAccount.organizationId;
  const change = readInstagramWebhookConversationMessageChange({
    eventKind: event.event_kind,
    payload: event.payload,
  });
  const applied = await context.runInDatabaseSlot(() =>
    withAppDatabaseContext({
      scope,
      callback: async (databaseHandle: WorkerDatabaseHandle) => {
        const isMarked = await services.instagramWebhookEventService.markEventProcessed({
          scope,
          claim,
        });
        if (!isMarked) return null;
        if (change === null || services.instagramConversationMessageService === undefined) {
          return { isApplied: false, uploadPublicIdsToDelete: [] };
        }
        return services.instagramConversationMessageService.applyMessageChange({
          databaseHandle,
          organizationId,
          channelAccountId: account.channelAccountId,
          change,
          occurredAt: event.occurred_at ?? event.created_at,
        });
      },
    }),
  );
  if (applied === null) return 'claim_lost';
  if (applied.uploadPublicIdsToDelete.length > 0) {
    await services.instagramConversationMessageService?.deleteCopiedFiles({
      scope,
      organizationId,
      uploadPublicIds: applied.uploadPublicIdsToDelete,
      runInDatabaseSlot: context.runInDatabaseSlot,
    });
  }
  logger.info(
    { ...eventLogFields(context), outcome: 'processed', isApplied: applied.isApplied },
    'app.instagram_webhook.message_change_taken_in',
  );
  return 'processed';
}

/**
 * Whether a failed mention read may pass if tried again: Meta down or busy, the circuit open, a
 * cut connection — anything but Meta refusing this read (an `auth` or `refused` answer).
 */
function isTransientMentionReadFailure(error: unknown): boolean {
  if (error instanceof MetaGraphApiError) {
    return error.errorClass === 'outage' || error.errorClass === 'throttled';
  }
  return true;
}

/**
 * The mention read's usage hook (MC19): the account's usage recorder, or `'wait'` when Meta's usage
 * says to hold every call of this account — the read is then not made. No send access service
 * (older unit tests) → no recorder.
 */
async function readMentionUsage(
  context: ClaimedEventContext,
): Promise<MetaGraphUsageRecorder | undefined | 'wait'> {
  const sendAccessService = context.services.instagramSendAccessService;
  if (sendAccessService === undefined) return undefined;
  const { scope } = context;
  const access = await context.runInDatabaseSlot(() =>
    sendAccessService.readSendAccess({
      scope,
      channelAccountPublicId: context.channelAccountPublicId,
    }),
  );
  const pace = await context.runInDatabaseSlot(() =>
    sendAccessService.readSendPace({ scope, access }),
  );
  if (pace.pace === 'wait') return 'wait';
  return sendAccessService.buildUsageRecorder({ scope, access });
}

/**
 * A mention's text, read once from Meta outside any unit (feat-instagram-engage IM2), failing open:
 * `null` when the read failed for good, Meta's usage says wait, the client has no reader, the
 * account no token, or Meta's answer lacks `mentioned_media` / `mentioned_comment` (IA5) — so the
 * mention is stored `is_text_read: false` (WH4). Only a refused token (code 190) breaks the
 * account and fails the event (D44) — a permission refusal of this unverified read (owner test
 * EO1) stores the mention without text.
 * Meta down, busy or the circuit open is tried again while the event has tries left.
 */
async function readMentionText({
  context,
  account,
  mention,
}: {
  context: ClaimedEventContext;
  account: InstagramWebhookProcessingAccount;
  mention: InstagramWebhookMention;
}): Promise<InstagramMentionGraphText | null> {
  const { instagramClient } = context;
  if (account.encryptedAccessToken === null) return null;
  const recordUsage = await readMentionUsage(context);
  if (recordUsage === 'wait') {
    logger.info(eventLogFields(context), 'app.instagram_webhook.mention_text_read_held');
    return null;
  }
  const base = {
    encryptedAccessToken: account.encryptedAccessToken,
    instagramUserId: account.instagramUserId,
    requestId: context.requestId,
    recordUsage,
  };
  try {
    if (mention.instagramCommentId !== null) {
      return (
        (await instagramClient.readInstagramMentionedComment?.({
          ...base,
          instagramCommentId: mention.instagramCommentId,
        })) ?? null
      );
    }
    return (
      (await instagramClient.readInstagramMentionedMedia?.({
        ...base,
        instagramMediaId: mention.instagramMediaId,
      })) ?? null
    );
  } catch (error) {
    if (isMetaTokenRefused(error)) await failOnTokenRefusal({ context, account, error });
    if (isTransientMentionReadFailure(error) && !context.isLastAttempt) throw error;
    // The code only — never the text (K2).
    logger.warn(
      { ...eventLogFields(context), failure: describeInstagramWebhookIntakeError(error) },
      'app.instagram_webhook.mention_text_read_failed',
    );
    return null;
  }
}

/**
 * Her contact for a mention, in the mention's unit after the event is marked
 * (change-instagram-ux-polish MN2): Meta named her → one contact through the inbound seam (kind
 * `mention`: her last-message time, no chat window — a new one counts in `new_contacts`); else her
 * existing contact by username, or none (as before).
 */
async function recordMentionContact({
  context,
  account,
  databaseHandle,
  read,
  mentionedAt,
}: {
  context: ClaimedEventContext;
  account: InstagramWebhookProcessingAccount;
  databaseHandle: WorkerDatabaseHandle;
  read: InstagramMentionGraphText | null;
  mentionedAt: Date;
}): Promise<{
  contact: Awaited<ReturnType<ContactService['findLiveContactByUsername']>>;
  newContactPublicId: string | null;
}> {
  const { contactService } = context.services;
  const organizationId = account.instagramAccount.organizationId;
  const username = read?.username ?? null;
  const authorInstagramUserId = read?.authorInstagramUserId ?? null;
  if (authorInstagramUserId !== null) {
    const recorded = await contactService.recordInboundContactEvent({
      databaseHandle,
      organizationId,
      channelAccountId: account.channelAccountId,
      providerUserId: authorInstagramUserId,
      kind: 'mention',
      occurredAt: mentionedAt,
      username,
    });
    return {
      contact: recorded.contact,
      newContactPublicId: recorded.isNewContact ? recorded.contact.public_id : null,
    };
  }
  const contact =
    username === null
      ? null
      : await contactService.findLiveContactByUsername({
          databaseHandle,
          organizationId,
          channelAccountId: account.channelAccountId,
          username,
        });
  return { contact: contact ?? null, newContactPublicId: null };
}

/**
 * Whether the mention's writer was erased after it happened (change-instagram-ux-polish U-D21,
 * U-D24): the comment and message path's `erased` rule (fix-dm-engine-hardening WH6,
 * `readLockedSkipReason`) — with `SCALED_SWEEPS_ENABLED`, her erase marker on the account is later
 * than the mention — read under her lock, so an erase that committed first is seen. `false` without
 * her id or the flag.
 */
async function isMentionWriterErased({
  context,
  account,
  authorInstagramUserId,
  mentionedAt,
}: {
  context: ClaimedEventContext;
  account: InstagramWebhookProcessingAccount;
  authorInstagramUserId: string | null;
  mentionedAt: Date;
}): Promise<boolean> {
  if (!env.SCALED_SWEEPS_ENABLED || authorInstagramUserId === null) return false;
  const erasedAt = await context.services.instagramWebhookEventService.findContactErasedAt({
    scope: context.scope,
    channelAccount: {
      organizationId: account.instagramAccount.organizationId,
      channelAccountId: account.channelAccountId,
    },
    contactInstagramUserId: authorInstagramUserId,
  });
  return erasedAt !== null && mentionedAt.getTime() < erasedAt.getTime();
}

/** The mention unit's answer when her event was skipped `erased` (U-D24). */
const WRITER_ERASED = 'writer_erased';

/** Whether the mention's writer is the account itself (by its id, else its username — MN1, IM1). */
function isOwnMention({
  account,
  read,
}: {
  account: InstagramWebhookProcessingAccount;
  read: InstagramMentionGraphText | null;
}): boolean {
  if (read === null) return false;
  const authorInstagramUserId = read.authorInstagramUserId ?? null;
  if (authorInstagramUserId !== null) return authorInstagramUserId === account.instagramUserId;
  return read.username !== null && read.username === account.username;
}

/**
 * The mention path (feat-instagram-engage WC-3 — ROUTE row R6, IM1–IM4; change-instagram-ux-polish
 * MN1–MN4, WC-6): the text and its writer's id read once outside any unit; a mention by the account
 * itself is skipped (`own_comment`) and never stored; else one unit — her contact locked first when
 * Meta named her (the lock order's first lock, WH26) and — when she was erased after the mention —
 * the event skipped `erased` with nothing of hers stored (U-D21, U-D24: the comment path's `erased`
 * rule, WH6); else the event marked `processed`, her one contact written through the inbound seam
 * (kind `mention`; without her id, her existing contact by username), the mention stored once (no text → its first repair read due) and — the switch on, the row new and
 * her contact known — the account's `mention` automation started once (the engine's window rule for
 * a caption). After the commit a new contact's profile read.
 *
 * @remarks
 * Failure modes: a database error propagates to {@link settleFailedEvent} (the caller's catch) — the
 * unit rolls back whole, so the retry stores and starts once; two events of one new person queue on
 * the contact upsert's key, so she is one contact. Side effects: the event's status, at most one
 * contact, at most one mention row, at most one run, at most one profile-read task. Text and username never
 * reach a log (K2).
 */
async function takeInMention({
  context,
  account,
  enqueueProfileRead,
}: {
  context: ClaimedEventContext;
  account: InstagramWebhookProcessingAccount;
  enqueueProfileRead: InstagramContactProfileReadEnqueue | null;
}): Promise<EventOutcome> {
  const { scope, services, claim, event } = context;
  const mention = readInstagramWebhookMention(event.payload);
  const mentionService = services.instagramMentionService;
  if (mention === null || mentionService === undefined) {
    return skipClaimedEvent({ context, skipReason: 'unsupported' });
  }
  const read = await readMentionText({ context, account, mention });
  if (isOwnMention({ account, read })) {
    return skipClaimedEvent({ context, skipReason: 'own_comment' });
  }
  const authorInstagramUserId = read?.authorInstagramUserId ?? null;
  const organizationId = account.instagramAccount.organizationId;
  // The split key is the event's time, never Meta's post time: a mention added to an old post's
  // caption would land in the DEFAULT part, which the upkeep never drops.
  const mentionedAt = event.occurred_at ?? event.created_at;
  const taken = await context.runInDatabaseSlot(() =>
    withAppDatabaseContext({
      scope,
      callback: async (databaseHandle: WorkerDatabaseHandle) => {
        if (authorInstagramUserId !== null) {
          // Lock order (WH26): her contact first, before the mark — two events of hers queue here.
          await services.contactService.lockInboundContact({
            databaseHandle,
            organizationId,
            channelAccountId: account.channelAccountId,
            providerUserId: authorInstagramUserId,
          });
        }
        // U-D21, U-D24: her erase marker is later than the mention — the event is skipped `erased`
        // (the comment path's skip, WH6): no mention row, no contact, no run — nothing of hers.
        if (await isMentionWriterErased({ context, account, authorInstagramUserId, mentionedAt })) {
          const isSkipped = await services.instagramWebhookEventService.markEventSkipped({
            scope,
            claim,
            skipReason: 'erased',
            payload: event.payload,
          });
          return isSkipped ? WRITER_ERASED : null;
        }
        const isMarked = await services.instagramWebhookEventService.markEventProcessed({
          scope,
          claim,
        });
        if (!isMarked) return null;
        const username = read?.username ?? null;
        const { contact, newContactPublicId } = await recordMentionContact({
          context,
          account,
          databaseHandle,
          read,
          mentionedAt,
        });
        const stored = await mentionService.recordMention({
          databaseHandle,
          mention: {
            organizationId,
            channelAccountId: account.channelAccountId,
            source: mention.source,
            instagramMediaId: mention.instagramMediaId,
            instagramCommentId: mention.instagramCommentId,
            contactId: contact?.id ?? null,
            mentionedByUsername: username,
            mentionedByInstagramUserId: authorInstagramUserId,
            text: read?.text ?? null,
            isTextRead: read !== null,
            permalink: read?.permalink ?? null,
            mediaType: read?.mediaType ?? null,
            mentionedAt,
          },
        });
        if (stored === null || contact === null || !account.isAutomationEnabled) {
          return {
            isStored: stored !== null,
            hasContact: contact !== null,
            newContactPublicId,
            handling: null,
          };
        }
        const handled = await services.automationRunService.startMentionRun({
          scope,
          channelAccountPublicId: context.channelAccountPublicId,
          contact,
          event: {
            eventKey: event.event_key,
            eventId: stored.public_id,
            occurredAt: mentionedAt,
            isLastAttempt: context.isLastAttempt,
            requestId: context.requestId,
          },
          source: mention.source,
          mediaId: mention.instagramMediaId,
          commentId: mention.instagramCommentId,
        });
        await recordIgnoredReason({ context, handled });
        return { isStored: true, hasContact: true, newContactPublicId, handling: handled };
      },
    }),
  );
  if (taken === null) return 'claim_lost';
  if (taken === WRITER_ERASED) {
    logger.info(
      { ...eventLogFields(context), skipReason: 'erased', isMarked: true },
      'app.instagram_webhook.event_skipped',
    );
    return 'skipped';
  }
  logger.info(
    {
      ...eventLogFields(context),
      outcome: 'processed',
      source: mention.source,
      isTextRead: read !== null,
      isStored: taken.isStored,
      hasContact: taken.hasContact,
      isNewContact: taken.newContactPublicId !== null,
      handling: taken.handling?.outcome ?? null,
      runPublicIds: taken.handling?.runPublicIds ?? [],
    },
    'app.instagram_webhook.mention_taken_in',
  );
  await enqueueNewContactProfileRead({
    context,
    contactPublicId: taken.newContactPublicId,
    enqueueProfileRead,
  });
  return 'processed';
}

/**
 * The story-insight path (feat-instagram-insights WC-3 — ROUTE row R9, IN4): one unit marks the event
 * `processed` and stores the story's final numbers once (a repeat refreshes them). No Meta read
 * (N-D7), no contact, no automation.
 *
 * @remarks
 * Failure modes: a database error propagates to {@link settleFailedEvent} (the caller's catch) — the
 * unit rolls back whole. Side effects: the event's status and one story-insight row.
 */
async function takeInStoryInsight({
  context,
  account,
}: {
  context: ClaimedEventContext;
  account: InstagramWebhookProcessingAccount;
}): Promise<EventOutcome> {
  const { scope, services, claim, event } = context;
  const storyInsight = readInstagramWebhookStoryInsight(event.payload);
  const storyInsightService = services.instagramStoryInsightService;
  if (storyInsight === null || storyInsightService === undefined) {
    return skipClaimedEvent({ context, skipReason: 'unsupported' });
  }
  const stored = await context.runInDatabaseSlot(() =>
    withAppDatabaseContext({
      scope,
      callback: async (databaseHandle: WorkerDatabaseHandle) => {
        const isMarked = await services.instagramWebhookEventService.markEventProcessed({
          scope,
          claim,
        });
        if (!isMarked) return null;
        return storyInsightService.recordStoryInsight({
          databaseHandle,
          storyInsight: {
            channelAccount: {
              organizationId: account.instagramAccount.organizationId,
              channelAccountId: account.channelAccountId,
            },
            instagramStoryId: storyInsight.instagramStoryId,
            metrics: storyInsight.metrics,
            // The split key is the event's time, never the story's own.
            receivedAt: event.occurred_at ?? event.created_at,
          },
        });
      },
    }),
  );
  if (stored === null) return 'claim_lost';
  logger.info(
    { ...eventLogFields(context), outcome: 'processed', isNew: stored.isNew },
    'app.instagram_webhook.story_insight_taken_in',
  );
  return 'processed';
}

/**
 * The after-commit steps of one taken-in event (WH12 step 5): her message's files copied, an unsent
 * message's copied files removed, and the new contact's profile read — each best effort.
 *
 * @remarks
 * Failure modes: an enqueue error is logged and swallowed (the inbox upkeep re-adds a lost copy; a
 * lost profile read is not recovered); a file removal error propagates to the caller's catch.
 * Side effects: up to two task enqueues and the removal of copied upload files.
 */
async function runAfterCommitSteps({
  context,
  account,
  transaction,
  enqueueProfileRead,
}: {
  context: ClaimedEventContext;
  account: InstagramWebhookProcessingAccount;
  transaction: TransactionResult;
  enqueueProfileRead: InstagramContactProfileReadEnqueue | null;
}): Promise<void> {
  const { services, scope } = context;
  // After the commit: her message's files copied into our storage (WC-6, R11), best effort —
  // the inbox upkeep adds a lost one.
  if (transaction.fileCopy != null && services.inboundFileCopyQueue !== undefined) {
    await services.inboundFileCopyQueue
      .enqueueInboundFileCopy({
        organizationPublicId: context.organizationPublicId,
        ...transaction.fileCopy,
      })
      .catch((error: unknown) => {
        logger.warn(
          { ...eventLogFields(context), failure: describeInstagramWebhookIntakeError(error) },
          'app.instagram_webhook.file_copy_enqueue_failed',
        );
      });
  }
  // After the commit: an unsent message's copied files removed (feat-instagram-inbox R11).
  if (
    transaction.uploadPublicIdsToDelete !== undefined &&
    transaction.uploadPublicIdsToDelete.length > 0
  ) {
    await services.instagramConversationMessageService?.deleteCopiedFiles({
      scope,
      organizationId: account.instagramAccount.organizationId,
      uploadPublicIds: transaction.uploadPublicIdsToDelete,
      runInDatabaseSlot: context.runInDatabaseSlot,
    });
  }
  await enqueueNewContactProfileRead({
    context,
    contactPublicId: transaction.newContactPublicId,
    enqueueProfileRead,
  });
}

/**
 * After the commit: a new contact's profile as a low-priority task (S11), best effort — the comment
 * and message path's step, and a mention's (change-instagram-ux-polish MN2). No new contact → nothing.
 */
async function enqueueNewContactProfileRead({
  context,
  contactPublicId,
  enqueueProfileRead,
}: {
  context: ClaimedEventContext;
  contactPublicId: string | null;
  enqueueProfileRead: InstagramContactProfileReadEnqueue | null;
}): Promise<void> {
  if (contactPublicId === null || enqueueProfileRead === null) return;
  await enqueueProfileRead({
    organizationPublicId: context.organizationPublicId,
    channelAccountPublicId: context.channelAccountPublicId,
    contactPublicId,
  }).catch((error: unknown) => {
    logger.warn(
      { ...eventLogFields(context), failure: describeInstagramWebhookIntakeError(error) },
      'app.instagram_webhook.profile_read_enqueue_failed',
    );
  });
}

/** WH12 for one claimed event: the account check, the reads, the one transaction, the after-commit. */
async function takeInClaimedEvent({
  context,
  enqueueProfileRead,
}: {
  context: ClaimedEventContext;
  enqueueProfileRead: InstagramContactProfileReadEnqueue | null;
}): Promise<EventOutcome> {
  const { services, scope } = context;
  try {
    const account = await context.runInDatabaseSlot(() =>
      services.instagramAccountService.findWebhookProcessingAccount({
        scope,
        instagramAccountPublicId: context.channelAccountPublicId,
      }),
    );
    const skipReason = accountSkipReason({ account, eventKind: context.event.event_kind });
    if (account === null || skipReason !== null) {
      return skipClaimedEvent({ context, skipReason: skipReason ?? 'account_disconnected' });
    }
    if (isMessageChangeKind(context.event.event_kind)) {
      return await takeInMessageChange({ context, account });
    }
    if (context.event.event_kind === 'mention') {
      return await takeInMention({ context, account, enqueueProfileRead });
    }
    if (context.event.event_kind === 'story_insight') {
      return await takeInStoryInsight({ context, account });
    }
    const preparedForAutomations = await context.runInDatabaseSlot(() =>
      prepareEvent({ context, account }),
    );
    // The switch off (I-D22): her contact and the inbox take the event in; no automation runs.
    const prepared: PreparedEvent =
      account.isAutomationEnabled || preparedForAutomations.decision.status === 'skipped'
        ? preparedForAutomations
        : {
            ...preparedForAutomations,
            decision: { status: 'skipped', skipReason: 'automation_disabled' },
          };
    let transaction: TransactionResult;
    try {
      transaction = await runEventTransactionWithLockRetries({ context, prepared });
    } catch (error) {
      if (!(error instanceof AccountUnavailableDuringIntake)) throw error;
      return skipClaimedEvent({ context, skipReason: 'account_disconnected' });
    }
    logger.info(
      {
        ...eventLogFields(context),
        outcome: transaction.outcome,
        inboundKind: prepared.dispatch.inboundKind,
        handling: transaction.handling,
        runPublicIds: transaction.runPublicIds,
        ...(prepared.decision.status === 'skipped'
          ? { skipReason: prepared.decision.skipReason }
          : {}),
      },
      'app.instagram_webhook.event_taken_in',
    );
    await runAfterCommitSteps({ context, account, transaction, enqueueProfileRead });
    return transaction.outcome;
  } catch (error) {
    return settleFailedEvent({ context, error });
  }
}

/**
 * The follow-up of a job that handled its 25 events (WH5, WH11): messages and Live go on at
 * priority 1; comments at 5, or {@link INSTAGRAM_INTAKE_LOW_PRIORITY} while more than
 * {@link INSTAGRAM_INTAKE_ACCOUNT_SOFT_LIMIT} wait, in every comment slot (S11).
 */
async function enqueueFollowUps({
  scope,
  services,
  intakeKind,
  channelAccount,
  organizationPublicId,
  channelAccountPublicId,
  requestId,
  enqueueFollowUp,
}: {
  scope: OrganizationPrincipalDatabaseScope;
  services: InstagramWebhookIntakeServices;
  intakeKind: InstagramWebhookEventIntakeGroup;
  channelAccount: { organizationId: number; channelAccountId: number };
  organizationPublicId: string;
  channelAccountPublicId: string;
  requestId: string;
  enqueueFollowUp: InstagramWebhookIntakeEnqueue;
}): Promise<void> {
  if (intakeKind !== 'comments') {
    await enqueueFollowUp({ organizationPublicId, channelAccountPublicId, intakeKind, requestId });
    return;
  }
  const waitingCount = await services.instagramWebhookEventService.countWaitingEvents({
    scope,
    channelAccount,
    intakeGroup: 'comments',
    cap: INSTAGRAM_INTAKE_ACCOUNT_SOFT_LIMIT + 1,
  });
  const priority =
    waitingCount > INSTAGRAM_INTAKE_ACCOUNT_SOFT_LIMIT
      ? INSTAGRAM_INTAKE_LOW_PRIORITY
      : INSTAGRAM_INTAKE_PRIORITY.comments;
  for (let slot = 0; slot < INSTAGRAM_COMMENT_INTAKE_JOBS_PER_ACCOUNT; slot += 1) {
    await enqueueFollowUp({
      organizationPublicId,
      channelAccountPublicId,
      intakeKind,
      requestId,
      priority,
      slot,
    });
  }
}

/** An event whose tries are spent (WH21): logged with its kind and tries, never its content. */
function logExhaustedEvent({
  logFields,
  event,
}: {
  logFields: Record<string, unknown>;
  event: { public_id: string; event_kind: string; attempt_count: number };
}): void {
  logger.warn(
    {
      ...logFields,
      instagramWebhookEventPublicId: event.public_id,
      eventKind: event.event_kind,
      attemptCount: event.attempt_count,
    },
    'app.instagram_webhook.event_attempts_exhausted',
  );
}

/**
 * Whether a claimed event's failure may wait for the job's retry while the job goes on with the
 * account's other conversations (fix-dm-engine-hardening WH2): its temporary failure, already
 * released with its try kept — never Postgres unreachable or no database slot, which every
 * conversation would meet alike (those end the job as before).
 */
function isConversationFailure(error: unknown): boolean {
  return !(
    isDatabaseUnavailableError(error) || error instanceof WorkerDatabaseSlotUnavailableError
  );
}

/** One claimed event's outcome added to the job's counts. */
function countEventOutcome({
  result,
  outcome,
}: {
  result: InstagramWebhookIntakeJobResult;
  outcome: Awaited<ReturnType<typeof takeInClaimedEvent>>;
}): void {
  if (outcome === 'processed') result.processedEventCount += 1;
  else if (outcome === 'skipped') result.skippedEventCount += 1;
  else if (outcome === 'failed') result.failedEventCount += 1;
}

/**
 * One intake job of a kind group of one Instagram account (feat-instagram-dm-sending § 5 WH5,
 * WH11–WH14, WH16, WH25–WH27; worker-changes WC-1–WC-3): decides and saves — never sends.
 *
 * @remarks
 * - **Algorithm:** under the job's organization scope (`PRINCIPAL_SCOPE.JOB`, K8): the account read
 *   (`null` → nothing to do). Then, up to {@link INSTAGRAM_WEBHOOK_EVENTS_PER_JOB} times:
 *   (1) claim the group's oldest waiting event in a short unit — the head for `messages` / `live`,
 *   the oldest free row `SKIP LOCKED` for `comments` (S11); one more try, a 5-minute lease; a row
 *   that used its 5 tries is `failed` with `next_attempt_at` by the claim; (2) outside any
 *   transaction: the account again (gone or `revoked` → `skipped account_disconnected`, the switch
 *   off → `skipped automation_disabled`; an `error` or stopped account is taken in, WH3), the
 *   dispatch (WH27's normalized kind), a late comment's own time (failing open), the stop words,
 *   the flood count (WH16 — more than 20 of her message events in a minute → `skipped flood`) and
 *   the owner's quiet time (WH10); (3) **one transaction**: the guarded mark first (0 rows → done
 *   already, stop), her contact (`recordInboundContactEvent` — the lock order's first lock, WH26), a
 *   stop word's opt-out, then the run engine's entry point (automation → runs; the message rows
 *   through the engine's sending port), then her broadcast's tap / reply / chat opening — which a
 *   skipped `automation_disabled` / `flood` event still records without the engine
 *   (fix-instagram-automation-test-run WH3; never `erased` / `unsent`); an echo instead matches our own unconfirmed message (6) or
 *   starts the quiet time; (4) after the commit, a new contact's profile read as a low-priority
 *   task (S11). After the batch, one follow-up job (comments: every slot, the lowest priority while
 *   over 500 wait). **Per conversation** (`messages` with `FAIR_SENDING_ENABLED`,
 *   fix-dm-engine-hardening WH2, WC-22, read at each claim): step (1) takes the oldest head of a
 *   conversation (account, contact) no run holds, so a stuck head (leased by a run that stalled)
 *   holds back only her conversation; an event's temporary failure releases it as before, but the
 *   job holds her conversation back for the rest of its run and goes on with the others, then
 *   throws that first failure at the end (no follow-up), so the job's backoff retry takes her
 *   head again — her events stay in order, the account's other conversations do not wait.
 * - **Failure modes:** a deadlock or lock timeout retries the transaction 3 times; Postgres
 *   unreachable, or no database slot within the limiter's wait (fix-intake-slot-try), gives the
 *   claim back without a try — the 5th try included — and rethrows (the job's backoff); a permanent
 *   refusal (an unreadable payload) fails the event at once; the 5th failed try fails it with
 *   `next_attempt_at` an hour later; an earlier failure keeps the try and rethrows — only that
 *   group of that account waits. Never paused by a provider outage (WH25): intake makes no Meta
 *   call but the late comment's time read, which fails open.
 * - **Side effects:** event status, tries and lease (5.B); the contact (3), runs, run events,
 *   comment logs, counts and waiting messages (4.B, 6) — in the event's one commit; a profile-read
 *   task; at most a few follow-up jobs.
 * - **Notes:** every unit of work takes a slot of the process's Instagram database limiter
 *   (`runInDatabaseSlot`, SN24); logs carry ids, kinds and counts only (WH6). A skipped event is
 *   never taken in later, even when the switch is turned back on.
 */
export async function processInstagramWebhookIntakeJob({
  jobData,
  services,
  jobId,
  enqueueFollowUp = enqueueInstagramWebhookIntake,
  enqueueProfileRead = null,
  readLateCommentTime = NO_LATE_COMMENT_TIME_READ,
  instagramClient = INSTAGRAM_CLIENT,
  limiter = null,
}: {
  jobData: {
    organizationPublicId: string;
    channelAccountPublicId: string;
    intakeKind: InstagramWebhookEventIntakeGroup;
  };
  services: InstagramWebhookIntakeServices;
  /** The job's id — the request id of log lines and the engine. */
  jobId: string;
  enqueueFollowUp?: InstagramWebhookIntakeEnqueue | undefined;
  enqueueProfileRead?: InstagramContactProfileReadEnqueue | null | undefined;
  readLateCommentTime?: InstagramLateCommentTimeReader | undefined;
  instagramClient?: InstagramWebhookIntakeInstagramClient | undefined;
  /** The process's Instagram database limiter (SN24); `null` runs every unit without a slot. */
  limiter?: WorkerDatabaseSlotLimiter | null | undefined;
}): Promise<InstagramWebhookIntakeJobResult> {
  const { organizationPublicId, channelAccountPublicId, intakeKind } = jobData;
  const scope = PRINCIPAL_SCOPE.JOB({ organizationPublicId });
  // K5: intake reads are the lowest class, taken in turn by organization.
  const runInDatabaseSlot = toDatabaseSlotRunner({
    limiter,
    priority: 'intake',
    organizationKey: organizationPublicId,
  });
  const result: InstagramWebhookIntakeJobResult = {
    outcome: 'drained',
    processedEventCount: 0,
    skippedEventCount: 0,
    failedEventCount: 0,
  };
  const logFields = { jobId, organizationPublicId, channelAccountPublicId, intakeKind };

  const account = await runInDatabaseSlot(() =>
    services.instagramAccountService.findWebhookProcessingAccount({
      scope,
      instagramAccountPublicId: channelAccountPublicId,
    }),
  );
  if (account === null) {
    logger.warn(logFields, 'app.instagram_webhook.account_not_found');
    return { ...result, outcome: 'account_not_found' };
  }
  const channelAccount = {
    organizationId: account.instagramAccount.organizationId,
    channelAccountId: account.channelAccountId,
  };

  // WH2: the conversations this run leaves for its retry, and the first failure that made it so.
  const isPerConversation = instagramWebhookEventClaimOrder(intakeKind) === 'conversation_head';
  const heldBackContactInstagramUserIds: (string | null)[] = [];
  let conversationFailure: { error: unknown } | null = null;
  let isDrained = false;

  for (let handledCount = 0; handledCount < INSTAGRAM_WEBHOOK_EVENTS_PER_JOB; handledCount += 1) {
    const claimed = await runInDatabaseSlot(() =>
      services.instagramWebhookEventService.claimNextEvent({
        scope,
        channelAccount,
        intakeGroup: intakeKind,
        ...(isPerConversation ? { heldBackContactInstagramUserIds } : {}),
        maxProcessingAttempts: INSTAGRAM_WEBHOOK_EVENT_MAX_PROCESSING_ATTEMPTS,
        claimLeaseMinutes: INSTAGRAM_WEBHOOK_EVENT_STUCK_AFTER_MINUTES,
        retryAfterMinutes: INSTAGRAM_WEBHOOK_EVENT_RETRY_AFTER_MINUTES,
      }),
    );
    if (claimed === null) {
      isDrained = true;
      break;
    }
    if (claimed.outcome === 'exhausted') {
      result.failedEventCount += 1;
      logExhaustedEvent({ logFields, event: claimed.event });
      continue;
    }
    const { event } = claimed;
    const takeIn = takeInClaimedEvent({
      context: {
        scope,
        organizationPublicId,
        channelAccountPublicId,
        services,
        event,
        claim: { ...channelAccount, eventId: event.id, claimedAttemptCount: event.attempt_count },
        isLastAttempt: event.attempt_count >= INSTAGRAM_WEBHOOK_EVENT_MAX_PROCESSING_ATTEMPTS,
        requestId: jobId,
        runInDatabaseSlot,
        readLateCommentTime,
        instagramClient,
      },
      enqueueProfileRead,
    });
    let outcome: EventOutcome;
    try {
      outcome = await takeIn;
    } catch (error) {
      if (!(isPerConversation && isConversationFailure(error))) throw error;
      // WH2: her conversation waits for the job's retry; the account's others go on now.
      heldBackContactInstagramUserIds.push(event.contact_instagram_user_id);
      conversationFailure ??= { error };
      continue;
    }
    countEventOutcome({ result, outcome });
  }

  if (conversationFailure !== null) {
    // The retry (the job's backoff) is the continuation — no follow-up job beside it.
    logger.warn(
      {
        ...logFields,
        ...result,
        heldBackConversationCount: heldBackContactInstagramUserIds.length,
      },
      'app.instagram_webhook.intake_job_conversations_held_back',
    );
    throw conversationFailure.error;
  }
  if (isDrained) {
    logger.info({ ...logFields, ...result }, 'app.instagram_webhook.intake_job_completed');
    return result;
  }

  // WH12: the batch is done — yield the slot, and let a follow-up job go on with the group.
  result.outcome = 'yielded';
  try {
    await runInDatabaseSlot(() =>
      enqueueFollowUps({
        scope,
        services,
        intakeKind,
        channelAccount,
        organizationPublicId,
        channelAccountPublicId,
        requestId: jobId,
        enqueueFollowUp,
      }),
    );
  } catch (error) {
    logger.warn(
      { ...logFields, failure: describeInstagramWebhookIntakeError(error) },
      'app.instagram_webhook.follow_up_enqueue_failed',
    );
  }
  logger.info({ ...logFields, ...result }, 'app.instagram_webhook.intake_job_completed');
  return result;
}

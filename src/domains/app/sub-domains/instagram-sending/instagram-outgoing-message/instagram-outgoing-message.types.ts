import type {
  ChannelBroadcastMessageResultInput,
  ChannelMessageResultInput,
} from '@/domains/app/app.channel-ports.js';
import type { MessageQuotaPeriodKey } from '@/domains/app/sub-domains/instagram-sending/message-month-count.repository.js';
import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type { InstagramSendLane } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js';
import type {
  InstagramOutgoingMessageChannel,
  InstagramOutgoingMessageFinalStatus,
  InstagramOutgoingMessageReason,
  InstagramSendAttemptCountGroup,
} from './instagram-outgoing-message.constants.js';
import type { InstagramOutgoingMessageKey } from './instagram-outgoing-message.repository.js';
import type { InstagramSendAttemptKey } from './instagram-send-attempt.repository.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import type { InstagramConversationMessageSentContent } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.schema.js';

/**
 * The run engine's save-result entry point (4.B `AutomationRunService.recordMessageResult`, AU35) —
 * a closure in the app container, since the engine is built after this service.
 */
export type InstagramOutgoingMessageRunResultPort = (
  input: ChannelMessageResultInput,
) => Promise<void>;

/**
 * The broadcast recipients' save-result entry point (7.C `BroadcastRecipientService.recordMessageResult`,
 * BC18 — ROUTE row R23) — a closure in the app container, since broadcasts are built after this service.
 */
export type InstagramOutgoingMessageBroadcastResultPort = (
  input: ChannelBroadcastMessageResultInput,
) => Promise<void>;

/**
 * The `retry-failed` job on the database-heavy task queue (WC-42, S19 — ROUTE row R46): one job per
 * automation or contact and minute (job id `retry-failed-<aut_… or con_…>-<minute>`), added after
 * the press. Without it (a unit test) the retry runs in the request, piece by piece (P136).
 */
export interface InstagramOutgoingMessageRetryQueue {
  enqueueRetryFailed(input: {
    organizationPublicId: string;
    by: 'automation' | 'contact';
    /** `aut_…` / `con_…` — the job names the owner by public id (no bigserial in a job). */
    ownerPublicId: string;
  }): Promise<void>;
}

/**
 * The run engine's step of the retry (plan §33.10 rule 4 — `AutomationRunService.reopenRetriedRuns`,
 * R46): the runs that ended `failed` wait for their retried message again, their open keys back, in
 * the piece's commit — a closure in the app container, the engine is built after.
 */
export type InstagramOutgoingMessageRunReopenPort = (input: {
  databaseHandle: WorkerDatabaseHandle;
  organizationId: number;
  runs: ReadonlyArray<{ runId: number; runStartedAt: Date }>;
}) => Promise<number>;

/**
 * One committed piece of the owner's retry (WC-42, fix-instagram-automation-test-run SN3): the
 * accounts it touched and its fast messages' ticket fields — what the retry task tickets at once.
 */
export interface InstagramOutgoingMessageRetriedPiece {
  /** Each touched account, with its public id (`null` when its row is gone — no lane ticket). */
  channelAccounts: ReadonlyArray<{
    channelAccountId: number;
    channelAccountPublicId: string | null;
  }>;
  /** The retried fast-lane messages, each named as its ticket names it (a new `asks`, a new id). */
  fastMessages: ReadonlyArray<{
    channelAccountPublicId: string;
    instagramMessagePublicId: string;
    automationRunStartedAt: string;
    tries: number;
    reopenCount: number;
  }>;
}

/**
 * What the retry's work takes besides its owner (WC-42): each piece's database slot (the task's) and
 * what to do after each piece's commit (ticket its fast messages, wake its accounts' lanes).
 */
export interface InstagramOutgoingMessageRetryOptions {
  runInDatabaseSlot?: (<T>(callback: () => Promise<T>) => Promise<T>) | undefined;
  afterPiece?: ((input: InstagramOutgoingMessageRetriedPiece) => Promise<void>) | undefined;
}

/** The claim's message and attempt parts (SN3 (d)) — the lanes' commit adds the gates (R42). */
export interface InstagramOutgoingMessageClaimInput {
  scope: OrganizationPrincipalDatabaseScope;
  key: InstagramOutgoingMessageKey;
  lane: InstagramSendLane;
  channel: InstagramOutgoingMessageChannel | null;
  countGroup: InstagramSendAttemptCountGroup;
}

/**
 * One answer to save (SN4 `saveSendResult`): the message's final status and Meta's id and codes,
 * the attempt's result group, HTTP status and duration.
 */
export interface InstagramSendResultInput {
  scope: OrganizationPrincipalDatabaseScope;
  key: InstagramOutgoingMessageKey;
  attempt: InstagramSendAttemptKey | null;
  /** The final status, or `waiting` — back to the lane (a stop, a sure "not sent", SN5). */
  status: InstagramOutgoingMessageFinalStatus | 'waiting';
  reason: InstagramOutgoingMessageReason | null;
  /** Meta's `mid` of a sent message. */
  instagramMessageId: string | null;
  /**
   * What a sent DM said and the file it carried (feat-instagram-inbox CVC2) — the save writes it to
   * her conversation; a sent public reply's text goes to its run's result (the comment log's copy,
   * fix-instagram-automation-test-run AR2); absent for a refusal, a stop or a hide. `content` — the
   * buttons, quick replies or cards it sent (A4 IX1–IX2), the inbox message's `sent_content`.
   */
  sent?:
    | {
        text: string | null;
        uploadPublicId: string | null;
        content?: InstagramConversationMessageSentContent | null | undefined;
      }
    | undefined;
  errorCode: number | null;
  errorSubcode: number | null;
  /** `sent` or a group of 6.A.10. */
  resultGroup: string;
  httpStatus: number | null;
  durationMilliseconds: number | null;
  /** Back to `waiting` only: a try is used up (`tries` + 1). */
  isTryUsed?: boolean | undefined;
  /** Back to `waiting` only: when it may go again (default now). */
  notBefore?: Date | undefined;
  /**
   * Back to `waiting` only: a sure "not sent" (`never_connected`) — `connection_failures` + 1, the
   * count its wait grows by: the jittered backoff with `FAIR_SENDING_ENABLED` (fix-dm-engine-hardening
   * SN8), else the 5 / 15 / 60 s ladder (fix-never-connected-retry-and-attachment-claim).
   */
  isConnectionFailure?: boolean | undefined;
  /**
   * The claim's counts to give back in this commit (SN4: a sure "not sent") — the attempt's count
   * group and when the claim added it; the month only for a counted DM.
   */
  giveBack?:
    | {
        countGroup: InstagramSendAttemptCountGroup;
        claimedAt: Date;
        /** The quota period the claim counted in (fix-dm-engine-hardening D42); absent = the calendar month. */
        monthPeriod?: MessageQuotaPeriodKey | undefined;
      }
    | null
    | undefined;
}

/**
 * The contact's broadcast bookkeeping (3.A.10 `ContactService.recordContactBroadcastSent`) the
 * result save calls in its commit for a broadcast message `sent` or `unknown` (plan §30.14 step 10,
 * ROUTE row R45): her `last_broadcast_at`, the 24-hour broadcast gap's clock.
 */
export type InstagramOutgoingMessageBroadcastSentPort = (input: {
  databaseHandle: WorkerDatabaseHandle;
  organizationId: number;
  contactId: number;
  sentAt: Date;
}) => Promise<unknown>;

/**
 * The contact's opening-DM bookkeeping (3.A.10 `ContactService.recordContactOpeningMessage`) the
 * result save calls in its commit for an opening DM `sent` or `unknown` (SN4) — a hello or any
 * private reply (`isInstagramOpeningDirectMessage`, fix-private-reply-person-gap).
 */
export type InstagramOutgoingMessageOpeningPort = (input: {
  databaseHandle: WorkerDatabaseHandle;
  organizationId: number;
  contactId: number;
  sentAt: Date;
}) => Promise<unknown>;

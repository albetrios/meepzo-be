import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type { ChannelAccountChannel } from '@/domains/app/sub-domains/channel-account/channel-account.constants.js';
import type { AutomationOutcomeCount } from '@/domains/app/sub-domains/automation-outcome/automation-outcome.types.js';

/**
 * The app kernel's channel seams (feat-instagram-dm-sending routes-final § 4 AU35, rev 3 — P48, P50):
 * the outbound port every channel's sending sub-domain implements, what it is passed, the results it
 * hands back and the normalized inbound kinds. Automations (4) and broadcasts (7) never send and never
 * name a lane; `app.container.ts` wires one implementation per channel in `channelSendingPorts`, and
 * the caller picks it by the account's `channel`.
 *
 * @remarks
 * Types, plus the empty failed-message summary: Instagram's implementation is sub-domain 6's message service (ROUTE rows R19–R20); the
 * run engine (4.B) saves every step through it since ROUTE row R14 and takes results at its
 * `recordMessageResult` (a follow check's `sent` result carries `reason` `following` or
 * `not_following`). Instagram's port is wired since ROUTE row R19 (`InstagramOutgoingMessageService`); a
 * channel without one makes the engine throw on its event and the automation routes skip the port's
 * side effects (a pause's cancel is still recorded as `cancelled_before_at`, which the lanes read).
 */

/** A database handle the caller's transaction runs on — the port writes in the caller's commit. */
export type ChannelPortDatabaseHandle = WorkerDatabaseHandle | RequestScopedPostgresDatabase;

/** The step a waiting message belongs to (AU35) — `follow_check` is a read of her follow, not a message. */
export type ChannelMessageStep =
  | 'hello'
  | 'follow'
  | 'follow_check'
  | 'email'
  | 'phone'
  | 'nudge'
  | 'messages'
  | 'public_reply'
  | 'hide_comment'
  | 'broadcast';

/** Where a waiting message comes from: a run of an automation, or a broadcast recipient. */
export type ChannelMessageSource =
  | { automationId: number; automationRunId: number; automationRunStartedAt: Date }
  | {
      broadcastId: number;
      broadcastRecipientId: number;
      /** The recipient row's creation — the message's week split key (SN17). */
      broadcastRecipientCreatedAt: Date;
    };

/**
 * What `saveWaitingMessage` is passed (AU35): the content **by reference only** — the step path and
 * the files' upload public ids, never the text (read at send, 6.B.10).
 */
export interface SaveWaitingMessageInput {
  databaseHandle: ChannelPortDatabaseHandle;
  organizationId: number;
  channelAccountId: number;
  contactId: number;
  source: ChannelMessageSource;
  step: ChannelMessageStep;
  messageNumber: number | null;
  versionNumber: number | null;
  wordingNumber: number | null;
  /** A kind of the channel's capability list (CA11). */
  messageKind: string;
  /** The step path (`steps.messages.2`) and the upload public ids it sends. */
  content: { stepPath: string; uploadPublicIds: readonly string[] };
  notBefore: Date | null;
  triggerOccurredAt: Date;
  /** The comment or message a private or public reply answers. */
  answersEventId: string | null;
  /**
   * The caller's organization scope — after the caller's commit the channel adds the message's
   * ticket with it (Instagram's fast lane, ROUTE row R44) or marks its idle slow / reply lane due
   * and adds the lane's turn (fix-instagram-automation-test-run SN1); absent → the repair finds the
   * message.
   */
  scope?: OrganizationPrincipalDatabaseScope | undefined;
  /**
   * The wait of a message with no `notBefore` (plan §30.2 step 13, §30.12): `answer` — the first
   * answer to her event (the random delay plus the extra delay when `isExtraDelayAllowed`); `next`
   * (the default) — the random delay; `none` — at once (after a follow check, which sent her nothing).
   */
  answerDelay?: ChannelAnswerDelay | undefined;
  /**
   * A wait of its own added to the answer delay of a message with no `notBefore` — the hello's wait
   * (feat-automation-messages AM6, M-D10), so the account's extra delay still applies on top; absent
   * → none.
   */
  waitMilliseconds?: number | undefined;
  /** The plan holds the extra delay (`extra_delay`, PRO) — the account's own setting decides. */
  isExtraDelayAllowed?: boolean | undefined;
}

/** How long a message with no `notBefore` waits after its save (see {@link SaveWaitingMessageInput}). */
export type ChannelAnswerDelay = 'answer' | 'next' | 'none';

/** What `saveWaitingMessage` answers: the row it wrote, or why the message can never go. */
export type SaveWaitingMessageResult =
  | { messagePublicId: string; status: 'waiting' }
  | { messagePublicId: null; status: 'skipped'; reason: string };

/** Which waiting messages a cancel or skip names (AU35). */
export interface ChannelWaitingMessageSelection {
  /** The caller's transaction; absent on an HTTP path, which runs in the caller's open unit. */
  databaseHandle?: ChannelPortDatabaseHandle | undefined;
  organizationId: number;
  by: 'run' | 'automation' | 'contact' | 'broadcast';
  id: number;
  reason: string;
  /** At most this many, oldest first (a repair duty's piece, WC-29); absent — every one. */
  limit?: number | undefined;
}

/** A message's final result, reported to the engine in the same commit (AU35, AU25). */
export type ChannelMessageResult = 'sent' | 'failed' | 'skipped' | 'unknown';

/**
 * What a channel's sending sub-domain reports to `recordMessageResult` (AU35) — with its job's
 * organization scope, so the engine joins the result's commit (ROUTE row R14, P130).
 */
export interface ChannelMessageResultInput {
  /** The sending job's organization scope — the engine's writes join its open unit. */
  scope: OrganizationPrincipalDatabaseScope;
  databaseHandle: ChannelPortDatabaseHandle;
  organizationId: number;
  channelAccountId: number;
  automationRunId: number;
  automationRunStartedAt: Date;
  messagePublicId: string;
  step: ChannelMessageStep;
  messageNumber: number | null;
  result: ChannelMessageResult;
  reason: string | null;
  occurredAt: Date;
  /**
   * What the message said as it was sent (fix-instagram-automation-test-run AR2) — a `sent` public
   * reply's text, written to the comment log's `public_reply_text`; absent or `null` otherwise (a
   * result proved late carries none).
   */
  text?: string | null | undefined;
}

/**
 * What a channel's sending sub-domain reports to `BroadcastRecipientService.recordMessageResult`
 * for a broadcast's message (BC17, BC18 — ROUTE row R23), in the result's commit: the recipient is
 * found by its broadcast and contact (the once-per-person key).
 */
export interface ChannelBroadcastMessageResultInput {
  /** The result save's handle — the recipient and the broadcast's numbers join its commit. */
  databaseHandle: ChannelPortDatabaseHandle;
  organizationId: number;
  broadcastId: number;
  contactId: number;
  messagePublicId: string;
  /** The broadcast's message number, 1–3. */
  messageNumber: number;
  result: ChannelMessageResult;
  /** The channel's reason — set for `skipped` and `failed`. */
  reason: string | null;
  occurredAt: Date;
}

/**
 * The normalized inbound event kinds (feat-instagram-dm-sending § 5 WH27, § 3 CT18 — the inbound
 * seam): what a channel's intake maps each saved event to before it calls contacts and the run
 * engine, so a later channel's intake (WhatsApp, TikTok) reuses the same entry points. Instagram's
 * map: `comment` → `comment` (an ad's carries its `ad_id`), `live_comment`, `message`, `postback`,
 * `ice_breaker` → `starter_question`, `story_reply`, `story_mention`, `shared_post`, `referral` (its
 * `ref` code or `ad_id`), `reaction`, an echo the owner typed → `owner_message`; `edit` and
 * `unknown` never cross. `mention` is a caption or comment @mention whose writer Meta named
 * (change-instagram-ux-polish MN2): public like a comment — it opens no chat window.
 */
export type ChannelInboundEventKind =
  | 'comment'
  | 'live_comment'
  | 'mention'
  | 'message'
  | 'postback'
  | 'starter_question'
  | 'story_reply'
  | 'story_mention'
  | 'shared_post'
  | 'referral'
  | 'reaction'
  | 'owner_message'
  | 'unsend';

/** Why a failed message cannot go again now (SN18, CT15, AU18). */
export type ChannelFailedMessageBlock =
  | 'too_old'
  | 'chat_closed'
  | 'final_for_person'
  | 'text_refused'
  | 'broadcast'
  | 'already_retried';

/**
 * Whose failed messages a summary or retry reads (routes 25–26 for a contact, 36–37 for an
 * automation): the verified organization scope and the internal id.
 */
export interface ChannelFailedMessagesTarget {
  scope: OrganizationPrincipalDatabaseScope;
  organizationId: number;
  by: 'automation' | 'contact';
  id: number;
  /** The owner's public id (`aut_…` / `con_…`) — the retry job names it (no bigserial in a job). */
  ownerPublicId: string;
}

/** The failed messages of about the last 30 days, counted (SN18; the Failed messages summary). */
export interface ChannelFailedMessagesSummary {
  failedCount: number;
  retryableCount: number;
  notRetryable: Record<ChannelFailedMessageBlock, number>;
  horizonDays: number;
}

/** What one press of "Retry failed messages" did (SN18; the Failed messages retry). */
export interface ChannelFailedMessagesRetry {
  /** The summary at the press — the retry's audit counts. */
  summary: ChannelFailedMessagesSummary;
  /** How many go back to `waiting`. */
  expectedRetryCount: number;
  /** `true` when a background job does it; `false` when it was done in the request. */
  isQueued: boolean;
}

/** A keyset position in a contact's "what happened" (CT14): `(occurred_at, source, id)`, newest first. */
export interface ChannelActivityCursor {
  /** The entry's time as `cursorTimestampSelection` text (microseconds kept). */
  occurredAt: string;
  source: 'message' | 'run_event';
  id: number;
}

/** One message of a contact's "what happened" (CT14, route 24) — never text. */
export interface ChannelContactMessageEntry {
  id: number;
  publicId: string;
  /** `cursorTimestampSelection` text of `created_at`. */
  occurredAt: string;
  automation: { id: string; name: string } | null;
  automationRunPublicId: string | null;
  broadcastPublicId: string | null;
  messageType: string;
  messageNumber: number | null;
  status: string;
  reason: string | null;
  channel: string | null;
}

/**
 * The outbound port a channel's sending sub-domain implements (AU35, SN22): save a waiting message in
 * the caller's transaction, cancel or skip waiting ones, read a contact's messages, and count and
 * retry the failed ones.
 */
export interface ChannelSendingPort {
  /** Writes one waiting message in the caller's transaction and wakes its lane after commit. */
  saveWaitingMessage(input: SaveWaitingMessageInput): Promise<SaveWaitingMessageResult>;
  /** Cancels the selected waiting messages (`cancelled` with the reason) — pause, erase, delete. */
  cancelWaitingMessages(input: ChannelWaitingMessageSelection): Promise<number>;
  /** Skips the selected waiting messages (`skipped` with the reason) — live edits, P35's `replaced`. */
  skipWaitingMessages(input: ChannelWaitingMessageSelection): Promise<number>;
  /** Her messages of about the last 30 days, newest first, after the cursor (route 24, CT14). */
  listContactMessages(input: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    contactId: number;
    after: ChannelActivityCursor | null;
    limit: number;
  }): Promise<ChannelContactMessageEntry[]>;
  /** Counts the failed messages of an automation or a contact, changing nothing (routes 25, 36). */
  summarizeFailedMessages(
    input: ChannelFailedMessagesTarget,
  ): Promise<ChannelFailedMessagesSummary>;
  /** Puts the allowed failed messages back to `waiting`, each at most once (routes 26, 37). */
  retryFailedMessages(input: ChannelFailedMessagesTarget): Promise<ChannelFailedMessagesRetry>;
}

/** One sending port per channel — the caller picks it by the account's `channel`. */
export type ChannelSendingPorts = Partial<Record<ChannelAccountChannel, ChannelSendingPort>>;

/**
 * The numbers one source commit adds to its day's analytics row (feat-instagram-insights AN1, N-D3):
 * a DM sent, a reply received, a tap, an email or phone collected, a new contact, a team response
 * and its seconds.
 */
export interface AnalyticsDayCountValues {
  dms_sent: number;
  replies_received: number;
  links_tapped: number;
  emails_collected: number;
  phones_collected: number;
  new_contacts: number;
  responses: number;
  response_seconds_total: number;
}

/**
 * One add of the analytics day counts (AN1–AN3): the account, the contact (its slot), the automation,
 * broadcast and post it counts for, and the numbers — written in the caller's commit, so a rolled-back
 * commit counts nothing.
 */
export interface AnalyticsDayCountAdd {
  /** The source commit's handle — the add rides its transaction. */
  databaseHandle: ChannelPortDatabaseHandle;
  organizationId: number;
  channelAccountId: number;
  /** Her contact's internal id — the slot is `contactId mod 8`. */
  contactId: number;
  automationId?: number | null | undefined;
  broadcastId?: number | null | undefined;
  /** Meta's id of the post the run started from, when the caller has it. */
  instagramMediaId?: string | null | undefined;
  /** The run whose post to copy when `instagramMediaId` is not given (its `trigger_instagram_media_id`). */
  automationRun?: { id: number; startedAt: Date } | null | undefined;
  counts: Partial<AnalyticsDayCountValues>;
  /**
   * The automation's outcomes this commit records (feat-automation-health AO3) — written to
   * `app.automation_outcome_day_counts` in the same transaction; counted only with an
   * `automationId` (AO4).
   */
  outcomes?: readonly AutomationOutcomeCount[] | undefined;
}

/**
 * The analytics day-count seam (feat-instagram-insights AN1): the contacts, the run engine and the
 * channels' message writers add to today's numbers through it, so none of them imports the analytics
 * sub-domain (the channel-neutral rule); `app.container.ts` wires it to
 * `InstagramAnalyticsService.addDayCounts`.
 */
export type AnalyticsDayCountPort = (input: AnalyticsDayCountAdd) => Promise<void>;

/**
 * A channel's inbound backlog seen from the run engine (fix-dm-engine-hardening AU3): whether one of
 * her events is still waiting to be processed — the 7-day expiry honours an answer that reached us in
 * time but is processed late.
 *
 * @remarks
 * Notes: Instagram's implementation reads its stored webhook events (`instagram-webhook-event`);
 * a channel without one never holds an expiry.
 */
export interface ChannelInboundBacklogPort {
  /**
   * Whether an event of hers that could answer a run (a message-kind event, never an echo) and that
   * happened at or before `occurredBefore` is still waiting to be processed, or failed and is due
   * to be tried again — in the caller's transaction.
   */
  hasWaitingContactEventBefore(input: {
    databaseHandle: ChannelPortDatabaseHandle;
    organizationId: number;
    contactId: number;
    occurredBefore: Date;
  }): Promise<boolean>;
}

/** One inbound backlog port per channel — the run engine picks it by the automation's `channel`. */
export type ChannelInboundBacklogPorts = Partial<
  Record<ChannelAccountChannel, ChannelInboundBacklogPort>
>;

/**
 * The automation's hide of one comment as its channel's comment inbox records it
 * (fix-instagram-automation-test-run AR6, IA1), in the run engine's result commit.
 */
export interface ChannelAutomationHideInput {
  /** The result's unit — the comment's hidden state joins its commit. */
  databaseHandle: WorkerDatabaseHandle;
  organizationId: number;
  channelAccountId: number;
  /** The channel's own comment id — the run's trigger comment. */
  commentId: string;
  /** When the hide went. */
  hiddenAt: Date;
}

/**
 * A channel's comment inbox as the run engine reaches it (fix-instagram-automation-test-run AR6): a
 * hide the automation sent marks the stored comment hidden, so the inbox shows it and its unhide works.
 *
 * @remarks
 * Notes: Instagram's is the comment service (`InstagramCommentService.recordAutomationHide`, IA1); a
 * comment not in the inbox changes nothing and answers `false`; a channel without one records nothing.
 */
export interface ChannelCommentHidePort {
  recordAutomationHide(input: ChannelAutomationHideInput): Promise<boolean>;
}

/** One comment hide port per channel — the run engine picks it by the automation's `channel`. */
export type ChannelCommentHidePorts = Partial<
  Record<ChannelAccountChannel, ChannelCommentHidePort>
>;

/** A summary with nothing failed — the answer for a channel without a sending port. */
export function emptyFailedMessagesSummary(): ChannelFailedMessagesSummary {
  return {
    failedCount: 0,
    retryableCount: 0,
    notRetryable: {
      too_old: 0,
      chat_closed: 0,
      final_for_person: 0,
      text_refused: 0,
      broadcast: 0,
      already_retried: 0,
    },
    horizonDays: 30,
  };
}

import { isContactChatWindowOpen } from '@/domains/app/sub-domains/contact/contact-chat-window.util.js';
import { randomInt } from 'node:crypto';
import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { env } from '@/shared/config/env.config.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import type {
  AnalyticsDayCountPort,
  AnalyticsDayCountValues,
  ChannelActivityCursor,
  ChannelAnswerDelay,
  ChannelCommentHidePorts,
  ChannelInboundBacklogPorts,
  ChannelMessageResultInput,
  ChannelMessageStep,
  ChannelSendingPort,
  ChannelSendingPorts,
  SaveWaitingMessageResult,
} from '@/domains/app/app.channel-ports.js';
import type { ChannelAccountChannel } from '@/domains/app/sub-domains/channel-account/channel-account.constants.js';
import type { ChannelAccountService } from '@/domains/app/sub-domains/channel-account/channel-account.service.js';
import type { ChannelAccountEntitlementService } from '@/domains/app/sub-domains/channel-account/channel-account-entitlement.util.js';
import { can } from '@/domains/billing/sub-domains/entitlement/entitlement-snapshot.util.js';
import type { EntitlementSnapshot } from '@/domains/billing/sub-domains/entitlement/entitlement.types.js';
import type { AutomationRunChannelAccount } from '@/domains/app/sub-domains/channel-account/channel-account.types.js';
import type { ContactRow } from '@/domains/app/sub-domains/contact/contact.repository.js';
import type { ContactService } from '@/domains/app/sub-domains/contact/contact.service.js';
import type {
  ContactCollectedValueResult,
  ContactErasureStepInput,
  ContactPauseStepInput,
} from '@/domains/app/sub-domains/contact/contact.types.js';
import {
  AUTOMATION_COMMENT_TRIGGER_TYPES,
  type AutomationTriggerType,
} from '@/domains/app/sub-domains/automation/automation.constants.js';
import {
  AutomationRepository,
  type AutomationRow,
  createWorkerAutomationRepository,
} from '@/domains/app/sub-domains/automation/automation.repository.js';
import type { AutomationOpenRunCancelInput } from '@/domains/app/sub-domains/automation/automation.types.js';
import type { AutomationCountService } from '@/domains/app/sub-domains/automation/automation-count.service.js';
import type { AutomationReplyStateService } from '@/domains/app/sub-domains/automation/automation-reply-state.service.js';
import {
  AUTOMATION_PUBLIC_REPLY_CHANCE_PERCENT,
  AUTOMATION_PUBLIC_REPLY_CHANCE_SCALE,
  AUTOMATION_COMMENT_LOG_IGNORED_REASONS,
  AUTOMATION_HIDE_SKIP_REASONS,
  AUTOMATION_PUBLIC_REPLY_SKIP_REASONS,
  AUTOMATION_RUN_ASK_MAX_COUNT,
  AUTOMATION_RUN_CANCEL_REASONS,
  AUTOMATION_RUN_ERROR_MESSAGE_MAX_LENGTH,
  AUTOMATION_RUN_NUDGE_AFTER_MILLISECONDS,
  AUTOMATION_RUN_PART_DROP_AFTER_DAYS,
  AUTOMATION_RUN_WAIT_MAX_MILLISECONDS,
  AUTOMATION_TAG_CHAIN_MAX,
  type AutomationCommentLogIgnoredReason,
  type AutomationCommentLogStepStatus,
  type AutomationHideSkipReason,
  type AutomationPublicReplySkipReason,
  type AutomationRunCancelReason,
  type AutomationRunIgnoredReason,
  type AutomationRunStep,
  type AutomationRunWaitingFor,
} from './automation-run.constants.js';
import { MILLISECONDS_PER_DAY } from '@/shared/constants/ttl.constants.js';
import {
  type AutomationRunChanges,
  AutomationRunRepository,
  type AutomationEndedRun,
  type AutomationRunRow,
  createWorkerAutomationRunRepository,
} from './automation-run.repository.js';
import {
  type AutomationContactRunEventRow,
  AutomationRunEventRepository,
  type AutomationRunEventRow,
  type AutomationRunEventValues,
  createWorkerAutomationRunEventRepository,
} from './automation-run-event.repository.js';
import {
  type AutomationCommentLogChanges,
  AutomationCommentLogRepository,
  type AutomationCommentLogInsertValues,
  type AutomationCommentLogWaitingStepEnd,
  type AutomationCommentLogWaitingStepEnds,
  cancelledCommentLogChanges,
  createWorkerAutomationCommentLogRepository,
} from './automation-comment-log.repository.js';
import {
  AutomationRunOpenKeyRepository,
  createRetentionAutomationRunOpenKeyRepository,
  createWorkerAutomationRunOpenKeyRepository,
} from './automation-run-open-key.repository.js';
import {
  type AutomationMatch,
  chooseCommentAutomation,
  chooseExactSourceAutomation,
  chooseMessageAutomation,
  chooseMentionAutomation,
  chooseTagAutomation,
  automationKeywordMatchModeOf,
  matchesAutomationKeywords,
  pickEmailAnswer,
  pickPhoneAnswer,
} from './automation-run-matching.util.js';
import {
  type AutomationRandomSource,
  buildOnceKey,
  onceReasonOf,
  followStepOf,
  helloHasNextButton,
  helloStepOf,
  helloWaitMillisecondsOf,
  isSheMessagedFirst,
  messagesOf,
  organizationDayOf,
  pickVersionNumber,
  pickWordingNumber,
  questionStepOf,
  tagsOf,
} from './automation-run-step.util.js';
import {
  messageVersionCount,
  uploadPublicIdsOf,
} from '@/domains/app/sub-domains/automation/automation-message-version.util.js';
import type {
  AutomationButtonClickInput,
  AutomationTapKind,
  AutomationCommentRunInput,
  AutomationDirectMessageInput,
  AutomationRunEvent,
  AutomationRunHandlingOutcome,
  AutomationRunHandlingResult,
  AutomationRunTriggerInput,
  AutomationRunVersionNumbers,
  AutomationMentionRunInput,
  AutomationTagRunInput,
} from './automation-run.types.js';

/**
 * What the run engine is built from (4.B — wired by `app.container.ts`).
 *
 * @remarks
 * Notes: every dependency is channel-neutral (AUC13) — the account through the channel account,
 * the channel's sending through `sendingPorts` (AU35); tests pass a recording port and a fixed draw.
 */
export interface AutomationRunServiceDependencies {
  /** The channel account's run read (AU34) — the engine reaches no channel's own sub-domain. */
  channelAccountService: Pick<ChannelAccountService, 'readAutomationRunAccount'>;
  contactService: ContactService;
  /**
   * The entitlement module — the PRO switches, resolved once per job and read with `can()` (AU26,
   * D57; change-plan-gates AP1, AP3).
   */
  entitlementService: ChannelAccountEntitlementService;
  countService: AutomationCountService;
  replyStateService: AutomationReplyStateService;
  /**
   * The channels' sending ports (AU35) — the container's record, filled per channel as its sending
   * sub-domain lands (Instagram's at ROUTE rows R19–R20); the engine picks one by the account's
   * `channel` at each call.
   */
  sendingPorts: ChannelSendingPorts;
  /** The draw of versions, wordings and the public reply chance; `crypto.randomInt` by default. */
  drawInteger?: AutomationRandomSource;
  /**
   * "When her chat opens" at her run's end (plan §27.15 rule 1, BC17 — ROUTE row R56): called in
   * the commit that ends her run `completed` (or cancelled by its wait, its expiry or the
   * automation's delete), after its open key is gone — the broadcasts' hook makes her waiting
   * recipient row when no other run of hers is open. Absent → nothing (unit tests).
   */
  runEndedHook?: AutomationRunEndedHook;
  /**
   * A tap, an email or a phone `+1` on the account's day (feat-instagram-insights AN1, WC-4) — in
   * the commit that saves the run event, with the run's automation and post. Absent → nothing.
   */
  dayCounts?: AnalyticsDayCountPort;
  /**
   * The channels' inbound backlog ports (fix-dm-engine-hardening AU3): an answer of hers that
   * arrived in time but still waits to be processed holds her run's 7-day expiry. Absent for a
   * channel → nothing holds it.
   */
  inboundBacklogPorts?: ChannelInboundBacklogPorts;
  /**
   * The channels' comment inbox ports (fix-instagram-automation-test-run AR6): a hide the automation
   * sent marks the stored comment hidden, in the result's commit. Absent for a channel → the comment
   * log alone records the hide.
   */
  commentHidePorts?: ChannelCommentHidePorts;
}

/**
 * The hook {@link AutomationRunServiceDependencies.runEndedHook} names: her contact on the account
 * whose run just ended, in that run's unit of work; answers how many rows it made.
 *
 * @remarks
 * Notes: the app container passes the broadcasts' `handleChatOpened` (ROUTE row R56); it runs in
 * the run's commit, after the open key is deleted, so its own open-run hold sees the run gone. It
 * gets the unit's own scope (the route's request scope or the job's), so a notice it sends — a
 * broadcast stopped for a missing automation (B-08) — carries who really asked.
 */
export type AutomationRunEndedHook = (input: {
  databaseHandle: WorkerDatabaseHandle;
  /** The run's unit's own scope — a route's request scope or a job's scope, never one minted here. */
  scope: OrganizationPrincipalDatabaseScope;
  organizationId: number;
  channelAccountId: number;
  contactId: number;
}) => Promise<number>;

/** The cancel reasons after which her chat may still take a "when her chat opens" broadcast. */
const RUN_END_HOOK_CANCEL_REASONS: ReadonlySet<AutomationRunCancelReason> = new Set([
  'wait_expired',
  'expired',
  'automation_deleted',
]);

/** The repositories of one unit of work, bound to its handle. */
interface AutomationRunRepositories {
  databaseHandle: WorkerDatabaseHandle;
  runs: AutomationRunRepository;
  runEvents: AutomationRunEventRepository;
  commentLogs: AutomationCommentLogRepository;
  openKeys: AutomationRunOpenKeyRepository;
  automations: AutomationRepository;
}

/** One unit of the engine: the organization, the account, the plan, the port and her locked row. */
interface AutomationRunUnit extends AutomationRunRepositories {
  scope: OrganizationPrincipalDatabaseScope;
  organizationId: number;
  channelAccountId: number;
  /** The job's entitlement snapshot, resolved once (P24) — every PRO step asks `can()` of it. */
  entitlement: EntitlementSnapshot;
  port: ChannelSendingPort;
  /** Her live contact, locked `FOR KEY SHARE` until the unit ends (CT8). */
  contact: ContactRow;
  now: Date;
  /** The wait of the messages this unit saves without a `notBefore` (plan §30.2 step 13); absent → by the unit. */
  answerDelay?: ChannelAnswerDelay | undefined;
}

/**
 * The wait of a message the unit saves without a `notBefore` (plan §30.2 step 13, §30.12): the first
 * answer to her DM, tap or story reply (`answer`, with the PRO extra delay) — never to a comment, which
 * the box times — else the random delay (`next`), unless the unit says otherwise.
 */
function answerDelayOf(unit: AutomationRunUnit | AutomationRunEventUnit): ChannelAnswerDelay {
  if (unit.answerDelay !== undefined) return unit.answerDelay;
  if (!('event' in unit)) return 'next';
  return unit.event.eventKey.includes('comment') ? 'next' : 'answer';
}

/** The unit of an event: the unit plus the account's rules and the event. */
interface AutomationRunEventUnit extends AutomationRunUnit {
  account: AutomationRunChannelAccount;
  event: AutomationRunEvent;
}

/** How a run ends (AU21). */
type AutomationRunEnd =
  | { status: 'completed' }
  | { status: 'failed'; errorMessage: string }
  | { status: 'cancelled'; reason: AutomationRunCancelReason };

/**
 * Which runs one {@link AutomationRunService.endRun} ends (fix-dm-engine-hardening AU1): one locked
 * run, or the open runs of an automation (its delete) or of a contact (her erase or pause), or the
 * hourly 7-day cancel's runs (the pre-`SCALED_SWEEPS_ENABLED` path).
 */
type AutomationRunEndSelection =
  | { kind: 'run'; run: AutomationRunRow }
  | { kind: 'automation'; automationId: number }
  | {
      kind: 'contact';
      contactId: number;
      reason: 'contact_deleted' | 'contact_excluded' | 'opted_out';
    }
  | { kind: 'expired'; runIds: readonly number[]; waitingSinceBefore: Date };

/**
 * What {@link AutomationRunService.endRun} works on: the repositories of the caller's unit, the
 * organization, its clock and — for the end hook — the database handle and the run's account.
 */
interface AutomationRunEndUnitBase
  extends Pick<
    AutomationRunRepositories,
    'runs' | 'runEvents' | 'commentLogs' | 'openKeys' | 'automations'
  > {
  organizationId: number;
  /** The run's account for the end hook of one run; a bulk end reads each run's automation. */
  channelAccountId?: number | undefined;
  now: Date;
}

/**
 * What {@link AutomationRunService.endRun} works on: with the end hook's handle it must carry the
 * unit's own scope, which the hook passes on (B-08 — never a scope minted for it); without a handle
 * (a route's own unit that passed none, a contact's cancel — its reasons never fire the hook) the
 * hook is skipped and the scope serves the log line only.
 */
type AutomationRunEndUnit = AutomationRunEndUnitBase &
  (
    | { databaseHandle: WorkerDatabaseHandle; scope: OrganizationPrincipalDatabaseScope }
    | { databaseHandle?: undefined; scope?: OrganizationPrincipalDatabaseScope | undefined }
  );

/** A message the engine asks its channel to save (AU35): its step and content by reference. */
interface AutomationWaitingMessage {
  step: ChannelMessageStep;
  messageNumber?: number | null;
  versionNumber?: number | null;
  wordingNumber?: number | null;
  messageKind?: string;
  stepPath: string;
  uploadPublicIds?: readonly string[];
  notBefore?: Date | null;
  /** The hello's own wait, added to the answer delay (feat-automation-messages AM6). */
  waitMilliseconds?: number;
  answersEventId?: string | null;
}

/** The run steps whose message holds the run until its result (the hello and the DM steps). */
type AutomationBlockingStep = Exclude<
  ChannelMessageStep,
  'public_reply' | 'hide_comment' | 'nudge' | 'broadcast'
>;

/** The comment log's step and status column of each run step. */
const COMMENT_LOG_STEP_OF_RUN_STEP = {
  keyword_match: { step: 'opening_dm', status: 'opening_dm_status' },
  comment_reply: { step: 'opening_dm', status: 'opening_dm_status' },
  follow_check: { step: 'follow_check', status: 'follow_status' },
  email_collect: { step: 'email_collect', status: 'email_status' },
  phone_collect: { step: 'phone_collect', status: 'phone_status' },
  messages: { step: 'messages', status: 'messages_status' },
} as const satisfies Record<AutomationRunStep, { step: string; status: string }>;

/** The result a call answers: its outcome, the runs it moved and — when it moved none — why. */
function handlingResult({
  outcome,
  runPublicIds = [],
  ignoredReason = null,
}: {
  outcome: AutomationRunHandlingOutcome;
  runPublicIds?: string[];
  ignoredReason?: AutomationRunIgnoredReason | null;
}): AutomationRunHandlingResult {
  return { outcome, runPublicIds, failedErrorType: null, ignoredReason };
}

/** The result of a start held or refused (AR4): `ignored` with its reason. */
function ignoredResult(ignoredReason: AutomationRunIgnoredReason): AutomationRunHandlingResult {
  return handlingResult({ outcome: 'ignored', ignoredReason });
}

/**
 * The comment log's name of a held comment start (AR4): the log keeps its own list, so a once rule
 * is `once_per_post` there whatever the way to start named it (a comment start is always a post's).
 */
function commentLogReasonOf(reason: AutomationRunIgnoredReason): AutomationCommentLogIgnoredReason {
  return (AUTOMATION_COMMENT_LOG_IGNORED_REASONS as readonly string[]).includes(reason)
    ? (reason as AutomationCommentLogIgnoredReason)
    : 'once_per_post';
}

/** Whether a way to start carries a comment (the public reply, the hide, the comment log). */
function isCommentTrigger(triggerType: string): boolean {
  return AUTOMATION_COMMENT_TRIGGER_TYPES.includes(triggerType as AutomationTriggerType);
}

/**
 * Whether her chat window is open now (plan §9): her last message or tap + 24 h − 15 min, or her
 * ad-started first message + 7 days − 15 min (feat-automation-health AW3 — the contact's one rule).
 */
function isChatOpen({ contact, now }: { contact: ContactRow; now: Date }): boolean {
  return isContactChatWindowOpen({
    lastDirectMessageReceivedAt: contact.last_direct_message_received_at,
    adConversationStartedAt: contact.ad_conversation_started_at,
    now,
  });
}

/** The start of the comment-log months a comment's logs are read in (AU28: the last two). */
function lastTwoMonthsStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
}

/** A short, text-free error message: `<step>:<reason>`. */
function describeFailure({ step, reason }: { step: string; reason: string | null }): string {
  return `${step}:${reason ?? 'failed'}`.slice(0, AUTOMATION_RUN_ERROR_MESSAGE_MAX_LENGTH);
}

/** The question a run step asks (`email_collect` → `email`, `phone_collect` → `phone`); others none. */
const QUESTION_PART_OF_STEP: Partial<Record<AutomationRunStep, 'email' | 'phone'>> = {
  email_collect: 'email',
  phone_collect: 'phone',
};

/** The run's key as its statements name it. */
function runKeyOf({ organizationId, run }: { organizationId: number; run: AutomationRunRow }) {
  return { organizationId, runId: run.id, runStartedAt: run.started_at };
}

/** Whether her follow tap answered the follow ask now out (fix-loose-ends R5, P264). */
function isFollowAskTapped(versions: AutomationRunRow['version_numbers']): boolean {
  const asks = versions.follow_asks ?? 0;
  return asks > 0 && versions.follow_tapped_ask === asks;
}

/**
 * Whether her early answer was kept for the email or phone ask now out (fix-early-question-answer
 * P-D1, P-D3): `email_answered_ask` / `phone_answered_ask` equals the ask count.
 */
function isQuestionAnswerKept({
  versions,
  part,
}: {
  versions: AutomationRunRow['version_numbers'];
  part: 'email' | 'phone';
}): boolean {
  const asks = (part === 'email' ? versions.email_asks : versions.phone_asks) ?? 0;
  const answered = part === 'email' ? versions.email_answered_ask : versions.phone_answered_ask;
  return asks > 0 && answered === asks;
}

/**
 * Whether a skip reason is the 7-day expiry's (WC-15): plain `expired`, or `plan_downgrade` — the
 * message's own reason behind a move down's stop (P265); its run ends as for `expired` (P266).
 */
function isExpiryReason(reason: string | null): boolean {
  return reason === 'expired' || reason === 'plan_downgrade';
}

/** The skip reasons a comment step's log may keep (its CHECK list). */
function commentStepSkipReasonsOf(step: 'public_reply' | 'hide_comment'): readonly string[] {
  return step === 'public_reply'
    ? AUTOMATION_PUBLIC_REPLY_SKIP_REASONS
    : AUTOMATION_HIDE_SKIP_REASONS;
}

/** One comment step's end for a run cancel's reason (F-D7), or `null` to leave the step (F-D3). */
function waitingStepEndOfCancel({
  step,
  reason,
}: {
  step: 'public_reply' | 'hide_comment';
  reason: AutomationRunCancelReason;
}): AutomationCommentLogWaitingStepEnd | null {
  if (reason === 'wait_expired' || reason === 'expired')
    return { status: 'expired', skipReason: null };
  return commentStepSkipReasonsOf(step).includes(reason)
    ? { status: 'skipped', skipReason: reason }
    : null;
}

/**
 * How a run cancel ends the public reply and hide its comment log still has `waiting`
 * (fix-comment-log-run-cancel F-D7): a reason in the step's skip-reason list → `skipped` with it; the
 * 7-day wait's (`wait_expired`, `expired`) → `expired`; any other (`unsent`) → left as it is (F-D3).
 */
function waitingStepEndsOfCancel(
  reason: AutomationRunCancelReason,
): AutomationCommentLogWaitingStepEnds {
  return {
    publicReply: waitingStepEndOfCancel({ step: 'public_reply', reason }),
    hide: waitingStepEndOfCancel({ step: 'hide_comment', reason }),
  };
}

/** The run's cancel reason for a channel's skip reason, or `null` when the run fails instead. */
function cancelReasonOfSkip(reason: string | null): AutomationRunCancelReason | null {
  if (reason === 'live_ended' || reason === 'reply_too_old') return 'expired';
  if (isExpiryReason(reason)) return 'expired';
  if (reason === 'paused_by_owner') return 'contact_excluded';
  return (AUTOMATION_RUN_CANCEL_REASONS as readonly string[]).includes(reason ?? '')
    ? (reason as AutomationRunCancelReason)
    : null;
}

/** The text an exact-source tap carries: the starter question, the ig.me ref code or the ad id. */
function exactSourceValueOf({
  kind,
  input,
}: {
  kind: Exclude<AutomationTapKind, 'postback' | 'broadcast_tap'>;
  input: AutomationButtonClickInput;
}): string | null | undefined {
  if (kind === 'starter_question') return input.starterQuestion;
  if (kind === 'ref_link') return input.refCode;
  return input.adId;
}

/**
 * A comment's fields the comment matcher reads (plan §4.3; feat-automation-triggers AT8 — a boosted
 * post's original post and its publish time).
 */
function commentMatchFieldsOf(input: AutomationCommentRunInput) {
  return {
    kind: input.kind,
    mediaId: input.mediaId,
    adId: input.adId ?? null,
    mediaPublishedAt: input.mediaPublishedAt ?? null,
    originalMediaId: input.originalMediaId ?? null,
    originalMediaPublishedAt: input.originalMediaPublishedAt ?? null,
    commentedAt: input.event.occurredAt,
    text: input.text,
  };
}
/**
 * The run engine (feat-instagram-dm-sending routes-final § 4.B, AU21–AU30, AU35–AU37): which
 * automation an event starts, the once key and the one open run per automation and person, the steps
 * of `steps` saved as **waiting messages** through the channel's `ChannelSendingPort` — it decides,
 * it never sends (WC-9 removed) — the results that come back (`recordMessageResult`), the taps and
 * answers, the counts, and the cancels other sub-domains run (delete, erase, pause, the 7-day wait).
 *
 * @remarks
 * Algorithm:
 * - **Entry points** (4.B.10, the inbound seam): `startCommentRun`, `handleDirectMessage`,
 *   `handleButtonClick`, `startTagRun` — called by the channel's intake (Instagram's 5, intake per
 *   kind at ROUTE row R38) outside any database context, with the job's organization scope, the
 *   account's public id, the contact and a normalized event. Each reads the account and the plan's
 *   PRO switches once, then does **all of its work in one unit of work** — no call to the channel
 *   happens here, so the run, its key, events, comment log, counts, contact changes and the waiting
 *   messages commit together. `recordMessageResult` (the outbound seam's way back) runs inside the
 *   channel's result commit.
 * - **Lock order** (D47): her contact `FOR KEY SHARE` first (`lockLiveContact` — an erased contact
 *   writes nothing, CT9), then the automations of her open runs and the chosen automation
 *   `FOR KEY SHARE`, then the runs `FOR UPDATE`.
 * - **Choice:** a comment — one automation, post-linked first, the oldest; every other match logged
 *   `comment_already_answered`; a message — her waiting run first (a tap, an answer, `any`), then the
 *   exact source, the keyword or kind, her first DM, "no other automation answered" (plan §4.3).
 * - **The once rule** (AU22): the start's once key; a DM already sent for (automation, person, key)
 *   → `ignored` · `once_per_post`. **One open run** (AU23, AU37): the open-key insert is the guard —
 *   an allowed new comment (another post, or "every time") replaces her open run (`replaced`, its
 *   waiting messages skipped through the port) in the same commit; any other start while it is open
 *   is `ignored` · `run_in_progress`.
 * - **Steps** (AU24): hello → (comments: public reply → hide, after the first DM is `sent`, or proved
 *   `sent` late after an `unknown` — fix-late-proof-public-reply B8) → her tap
 *   or any text (a nudge after 60 min when she messaged first) → follow check → follow ask → email →
 *   phone → messages 1–N (`not_before` = now + its wait) → tags → `completed`. Each step is one waiting
 *   message; its result moves the run on. An `unknown` result is never sent again by itself: the run
 *   waits for `any` (D17, AU25). PRO parts read the plan's switches (AU26): without them the email and
 *   phone steps are skipped, "Reply like a person" works as off, only version 1 is picked.
 * - **Counts** (AU27): `runs_started` at the start, a hello tap `taps`, her first text while the run
 *   waits for the hello's tap `typed_answers` — each with its hello version — in the event's commit.
 *
 * Failure modes: a database error propagates (a temporary failure for the intake, which retries the
 * event; nothing of the event was written). A channel without a wired sending port throws.
 *
 * Side effects: writes `app.automation_runs`, `app.automation_run_events`,
 * `app.automation_comment_logs`, `app.automation_run_open_keys`, `app.automation_counts`, the reply
 * state, the automation's `last_triggered_at` and the contact (sub-domain 3); the channel's waiting
 * messages through its port. No audit entry. Log lines carry public ids and counts only (K7).
 */
export class AutomationRunService {
  private readonly drawInteger: AutomationRandomSource;

  constructor(private readonly dependencies: AutomationRunServiceDependencies) {
    this.drawInteger = dependencies.drawInteger ?? ((maxExclusive) => randomInt(maxExclusive));
  }

  // ── Entry points (4.B.10) ────────────────────────────────────────────────────────────────

  /**
   * A comment, Live comment or ad comment (AU22, AU23, AU28; plan §4.4): one automation answers it —
   * its run started, or its reason logged — and every other match is logged
   * `comment_already_answered`.
   *
   * @remarks
   * Algorithm: one unit — a comment whose logs exist (the last two months) is `already_handled`;
   * else the choice, then the gates in order: the account's own comment (`own_comment`), a reply
   * under another comment with the account's switch off (`thread_reply_off`, D64), her automations
   * paused (`contact_excluded`), her stop word (only a keyword comment restarts her, D49), another
   * automation's run waiting for her email (`waiting_for_other_email`), the once key
   * (`once_per_post`), her open run (the same once key → `once_per_post`; else replaced, P35). Then
   * the run, its key and the logs, and its first step. Failure modes and side effects: as the class.
   */
  async startCommentRun(input: AutomationCommentRunInput): Promise<AutomationRunHandlingResult> {
    return this.withEventUnit({
      input,
      work: (unit) => this.handleComment({ unit, input }),
    });
  }

  /**
   * A message event — a DM, a story reply or mention, a shared post (plan §4.3): first her run that
   * waits for it (an email, a phone, the hello's tap as typed text, `any`), else the one automation
   * it starts.
   *
   * @remarks
   * Algorithm: one unit — an event that already moved a run is `already_handled`; her waiting runs
   * (email first, then phone, then the oldest); else the match order of plan §4.3 levels 3–5 with the
   * once key and the one open run (`run_in_progress`). Failure modes and side effects: as the class.
   */
  async handleDirectMessage(
    input: AutomationDirectMessageInput,
  ): Promise<AutomationRunHandlingResult> {
    return this.withEventUnit({
      input,
      work: (unit) => this.handleMessage({ unit, input }),
    });
  }

  /**
   * A tap (plan §4.3 levels 1–2): our button's postback `<aut_…>::<run_…>` moves that run (the hello's
   * tap, the "I'm following" tap, or a step that waits for `any`); a starter question, an ig.me link
   * or an ad's "Send message" starts the automation it names (a paused starter question falls through
   * to a message with its text, rule 5; a link's or an ad's referral that rode on her message and
   * starts nothing falls through to that message).
   *
   * @remarks
   * Algorithm: one unit. A hello or follow tap that overtakes its message's send result is kept on
   * the run (`tap_kept`, applied once when the result lands — P263, fix-loose-ends R5 / P264; an
   * `unknown` result with a kept tap goes on as `sent`, the tap proving the message arrived); any
   * other postback on a run that is not waiting, of another contact, of a deleted automation or of
   * another account is `ignored`. Failure modes and side effects: as the class.
   */
  async handleButtonClick(input: AutomationButtonClickInput): Promise<AutomationRunHandlingResult> {
    return this.withEventUnit({
      input,
      work: (unit) => this.handleTap({ unit, input }),
    });
  }

  /**
   * A tag added to or removed from her (3.B's tag event, D45): the oldest live automation of that
   * change and tag starts — never the automation whose tag step made it, never at chain number
   * {@link AUTOMATION_TAG_CHAIN_MAX}, and only while her chat window is open.
   *
   * @remarks
   * Algorithm: one unit — the choice, the window, the once key (`tag:<tag>:<event id>`) and the open
   * run. Called by the tag intake (ROUTE row R38). Failure modes and side effects: as the class.
   */
  async startTagRun(input: AutomationTagRunInput): Promise<AutomationRunHandlingResult> {
    return this.withEventUnit({
      input,
      work: async (unit) => {
        if (input.chainNumber >= AUTOMATION_TAG_CHAIN_MAX) return ignoredResult('tag_chain_limit');
        if (await this.isEventHandled(unit)) return handlingResult({ outcome: 'already_handled' });
        const candidates = await unit.automations.listRunCandidates({
          organizationId: unit.organizationId,
          channelAccountId: unit.channelAccountId,
          at: input.event.occurredAt,
        });
        const match = chooseTagAutomation({
          candidates,
          change: input.change,
          tag: input.tag,
          sourceAutomationId: input.sourceAutomationId,
        });
        if (match === null) return handlingResult({ outcome: 'nothing_matched' });
        if (!isChatOpen({ contact: unit.contact, now: unit.now })) {
          logger.info(
            { organizationPublicId: unit.scope.organizationPublicId, reason: 'window_closed' },
            'app.automation_run.tag_start_skipped',
          );
          return ignoredResult('window_closed');
        }
        return this.startFromMatch({
          unit,
          match,
          eventId: String(input.tagEventId),
          targets: { tag: input.tag },
          versionExtras: { tag_chain: input.chainNumber },
        });
      },
    });
  }

  /**
   * A stored @mention of the account (feat-instagram-engage IM3, IM4): the oldest live `mention`
   * automation of its source starts, once per mention. A comment mention's first DM answers her
   * comment privately; a caption mention needs her open chat window — without it nothing starts and
   * nothing is sent (`no_message_path`, logged).
   *
   * @remarks
   * Algorithm: one unit — the handled check, the choice ({@link chooseMentionAutomation}), the window
   * for a caption, then the start with the once key `mention:<igmn_…>`. Called by the webhook's
   * mention intake (WC-3). Failure modes and side effects: as the class. ⚠️ The private reply to a
   * comment mention is unverified against Meta (owner test EO1).
   */
  async startMentionRun(input: AutomationMentionRunInput): Promise<AutomationRunHandlingResult> {
    return this.withEventUnit({
      input,
      work: async (unit) => {
        if (await this.isEventHandled(unit)) return handlingResult({ outcome: 'already_handled' });
        const candidates = await unit.automations.listRunCandidates({
          organizationId: unit.organizationId,
          channelAccountId: unit.channelAccountId,
          at: input.event.occurredAt,
        });
        const match = chooseMentionAutomation({ candidates, source: input.source });
        if (match === null) return handlingResult({ outcome: 'nothing_matched' });
        if (input.source === 'caption' && !isChatOpen({ contact: unit.contact, now: unit.now })) {
          logger.info(
            { organizationPublicId: unit.scope.organizationPublicId, reason: 'no_message_path' },
            'app.automation_run.mention_start_skipped',
          );
          return ignoredResult('no_message_path');
        }
        return this.startFromMatch({
          unit,
          match,
          eventId: input.event.eventId,
          targets: { mediaId: input.mediaId, commentId: input.commentId },
        });
      },
    });
  }

  /**
   * The owner's retry's run step (plan §33.10 rule 4, WC-42 — ROUTE row R46): each run that ended
   * `failed` and has a message going back to `waiting` "waits for this step again" — `running`, its
   * failure cleared, a `status_changed` event — and its open-run key is added again (P100), in the
   * retry piece's commit. A run that is no longer `failed`, or whose automation and person hold
   * another open run's key, is left as it is.
   *
   * @remarks
   * Algorithm: per run, the run locked (still `failed`?), then its key `INSERT … ON CONFLICT DO
   * NOTHING` — a conflict (another run of the automation and person is open) leaves the run
   * `failed`, so the one-open-run rule holds — then the run `running` and its event. The caller holds
   * her contact's lock (the lock order). Answers how many runs were reopened. Failure
   * modes: database errors roll the piece back. Side effects: the runs, their events and keys.
   */
  async reopenRetriedRuns({
    databaseHandle,
    organizationId,
    runs,
  }: {
    databaseHandle: WorkerDatabaseHandle;
    organizationId: number;
    runs: ReadonlyArray<{ runId: number; runStartedAt: Date }>;
  }): Promise<number> {
    const repositories = this.bindRepositories(databaseHandle);
    let reopenedCount = 0;
    for (const { runId, runStartedAt } of runs) {
      const key = { organizationId, runId, runStartedAt };
      const failed = await repositories.runs.lockByKey(key);
      if (failed === null || failed.status !== 'failed') continue;
      const isKeyAdded = await repositories.openKeys.insert({
        organizationId,
        automationId: failed.automation_id,
        contactId: failed.contact_id,
        runId,
        runStartedAt,
      });
      if (!isKeyAdded) continue;
      await repositories.runs.update({
        ...key,
        changes: {
          status: 'running',
          failed_at: null,
          error_message: null,
          last_step_at: new Date(),
        },
      });
      await repositories.runEvents.insertMany([
        { ...key, eventType: 'status_changed', status: 'running' },
      ]);
      reopenedCount += 1;
    }
    return reopenedCount;
  }

  /**
   * The outbound seam's way back (AU35): a waiting message's final result — `sent`, `failed`,
   * `skipped` or `unknown` — reported by the channel's sending sub-domain **in the commit of the
   * message's final status**. The engine moves the run on: the next step, the public reply and hide
   * after the first DM of a comment, the wait for her tap or answer, completion; an `unknown` waits
   * for `any` (D17), and that step's late proof (`sent` by Meta's id, the echo or her tap) moves it on
   * (fix-late-send-proof B1); a failed step fails the run; a skipped one cancels it with its reason. A repeat
   * call for a settled message, or for a run that moved on, does nothing — except a public reply's or
   * hide's result, which is written to the comment log for any run that still exists, open or ended
   * (fix-instagram-automation-test-run AR1): the reply's text and time on `sent` (AR2), `skipped`
   * with its reason (AR3).
   *
   * @remarks
   * Algorithm: joins the caller's unit (`withAppDatabaseContext` with its scope); her contact, then the
   * run's automation, then the run locked; a `public_reply` / `hide_comment` result then goes to the
   * comment log before the open-run check, every other step only for a `running` / `waiting` run.
   * Failure modes: a database error rolls the caller's commit back. Side effects: as the class; a late
   * reply or hide result writes the comment log only and never moves the run. Notes: an erased contact
   * (no live contact) writes nothing — her erase cleared the copies.
   */
  async recordMessageResult(input: ChannelMessageResultInput): Promise<void> {
    await withAppDatabaseContext({
      scope: input.scope,
      callback: async (databaseHandle) => {
        const repositories = this.bindRepositories(databaseHandle);
        const key = {
          organizationId: input.organizationId,
          runId: input.automationRunId,
          runStartedAt: input.automationRunStartedAt,
        };
        const runCopy = await repositories.runs.findByKey(key);
        if (runCopy === null) return;
        const contact = await this.dependencies.contactService.lockLiveContact({
          databaseHandle,
          organizationId: input.organizationId,
          contactId: runCopy.contact_id,
        });
        if (contact === null) return;
        await repositories.automations.lockForRunChanges({
          organizationId: input.organizationId,
          automationIds: [runCopy.automation_id],
        });
        const run = await repositories.runs.lockByKey(key);
        const automation = await repositories.automations.findByIdIncludingDeleted({
          organizationId: input.organizationId,
          automationId: runCopy.automation_id,
        });
        if (run === null || automation === null) return;
        if (input.step === 'public_reply' || input.step === 'hide_comment') {
          // AR1: a reply's or hide's result reaches the comment log whatever the run's state — a
          // late result writes the log only and never moves the run.
          await this.applyCommentStepResult({
            unit: { ...repositories, organizationId: input.organizationId },
            run,
            automation,
            step: input.step,
            input,
          });
          return;
        }
        if (run.status !== 'running' && run.status !== 'waiting') return;
        const port = this.dependencies.sendingPorts[automation.channel as ChannelAccountChannel];
        if (port === undefined) return;
        const unit: AutomationRunUnit = {
          ...repositories,
          scope: input.scope,
          organizationId: input.organizationId,
          channelAccountId: input.channelAccountId,
          entitlement: await this.readEntitlement(input.scope),
          port,
          contact,
          now: input.occurredAt,
        };
        await this.applyResult({ unit, run, automation, input });
      },
    });
  }

  /**
   * Her runs' history for a contact's "what happened" (routes-final § 3.A CT14, route 24): run
   * events newest first, after the keyset `(occurred_at, source, id)` — each with its automation and
   * run ids; never a collected value.
   *
   * @remarks
   * Algorithm: one read in the scope's unit. Failure modes: none of its own. Side effects: none.
   */
  async listContactRunEvents({
    scope,
    organizationId,
    contactId,
    after,
    limit,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    contactId: number;
    after: ChannelActivityCursor | null;
    limit: number;
  }): Promise<AutomationContactRunEventRow[]> {
    return withAppDatabaseContext({
      scope,
      callback: (databaseHandle) =>
        new AutomationRunEventRepository(databaseHandle).listForContact({
          organizationId,
          contactId,
          after,
          limit,
        }),
    });
  }

  /**
   * The automation delete's open-run cancel (AU29) — registered with the automation service by the
   * app container; runs inside route 31's unit, which holds the automation `FOR UPDATE`. Cancels its
   * open runs (`automation_deleted`) through {@link endRun}: their open keys deleted, their events and
   * logs written and — with `SCALED_SWEEPS_ENABLED` — the end hook per contact on the unit's handle
   * (fix-dm-engine-hardening AU1, F31). Answers how many. (The waiting messages are cancelled by the
   * automation service through the port.)
   *
   * @remarks
   * Algorithm: one guarded update joining the route's unit, then the end's records. Failure modes: a
   * database error rolls the delete back. Side effects: the runs, keys, events, logs and the hook's
   * broadcast recipients.
   */
  async cancelAutomationOpenRuns({
    scope,
    organizationId,
    automationId,
    databaseHandle,
  }: AutomationOpenRunCancelInput): Promise<number> {
    const repositories = this.bindRouteRepositories();
    const cancelled = await this.endRun({
      unit: { ...repositories, databaseHandle, scope, organizationId, now: new Date() },
      selection: { kind: 'automation', automationId },
      end: { status: 'cancelled', reason: 'automation_deleted' },
    });
    return cancelled.length;
  }

  /**
   * The contact erase's step (AU29, CT8) — runs inside route 23's unit, before the contact is
   * anonymised: her open runs `cancelled` · `contact_deleted` through {@link endRun} (keys deleted,
   * events and logs written), then every comment log's personal copies cleared (her free text is
   * never on a run, D46).
   *
   * @remarks
   * Algorithm: the automations of her open runs locked `FOR KEY SHARE` (D47), the cancel, the erase.
   * Failure modes: a database error rolls the erase back. Side effects: the writes above.
   */
  async eraseContactRunCopies({
    organizationId,
    contactId,
  }: ContactErasureStepInput): Promise<void> {
    const repositories = this.bindRouteRepositories();
    await this.cancelOpenRunsOfContact({
      repositories,
      organizationId,
      contactId,
      reason: 'contact_deleted',
    });
    await repositories.commentLogs.eraseContactCopies({ organizationId, contactId });
  }

  /**
   * The contact pause step (AU29, CTC4, D71, D49) — runs inside the commit that pauses her
   * automations (`contact_excluded`) or records her stop word (`opted_out`): her open runs `cancelled`
   * with that reason through {@link endRun}, keys deleted, events and logs written; on the job's
   * handle when one is given.
   *
   * @remarks
   * Algorithm: as the erase's cancel. Failure modes: a database error rolls the pause back. Side
   * effects: the cancelled runs, keys, events and logs.
   */
  async cancelContactOpenRuns({
    organizationId,
    contactId,
    reason,
    databaseHandle,
  }: ContactPauseStepInput): Promise<void> {
    const repositories =
      databaseHandle === undefined
        ? this.bindRouteRepositories()
        : this.bindRepositories(databaseHandle);
    await this.cancelOpenRunsOfContact({
      repositories,
      organizationId,
      contactId,
      reason,
    });
  }

  /**
   * The hourly 7-day wait's cancel (WC-45, CHANGED — P99, P100) — the path while
   * `SCALED_SWEEPS_ENABLED` is off: one organization's runs the hourly scan found, in its job's unit —
   * each still waiting since before the cutoff is `cancelled` · `wait_expired` through
   * {@link endRun}, **its open key deleted in the same commit**, its event and log written, its
   * waiting messages cancelled through its channel's port. Answers how many.
   *
   * @remarks
   * Algorithm: one conditional update (`SKIP LOCKED` — a run another transaction holds stays due the
   * next hour), then the keys, events, logs and the port. Failure modes: a database error rolls the
   * organization's cancel back. Side effects: as described. Safe to repeat. Notes: replaced by
   * {@link expireWaitingRuns} (the every-minute repair duty) once the flag is on.
   */
  async cancelExpiredWaitingRuns({
    databaseHandle,
    scope,
    organizationId,
    runIds,
    waitingSinceBefore,
  }: {
    databaseHandle: WorkerDatabaseHandle;
    /** The job's organization scope — the end hook passes it on. */
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    runIds: readonly number[];
    waitingSinceBefore: Date;
  }): Promise<number> {
    const repositories = this.bindRepositories(databaseHandle);
    const cancelled = await this.endRun({
      unit: { ...repositories, scope, organizationId, now: new Date() },
      selection: { kind: 'expired', runIds, waitingSinceBefore },
      end: { status: 'cancelled', reason: 'wait_expired' },
    });
    for (const run of cancelled) {
      await this.cancelWaitingMessagesOfEndedRun({ repositories, organizationId, run });
    }
    return cancelled.length;
  }

  /**
   * The 7-day expiry duty's work for one organization (fix-dm-engine-hardening AU1–AU3, WC-13): each
   * listed run that still waits and whose 7 days have passed by the database's clock is ended
   * `cancelled` · `wait_expired` through {@link endRun} — unless an answer of hers that happened
   * before its deadline still waits to be processed. Answers how many it ended.
   *
   * @remarks
   * Algorithm: per run, in the job's one unit: the run read (unlocked) for her and its automation;
   * her contact `FOR KEY SHARE`, its automation `FOR KEY SHARE`, then the run `FOR UPDATE SKIP LOCKED`
   * with the wait re-checked by `now()` (D47's order); the channel's inbound backlog asked for an
   * unprocessed event of hers at or before `waiting_since_at + 7 days` (held → left waiting); then
   * the end — status, event, log, open key, the end hook — and its waiting messages cancelled
   * through the channel's sending port. Failure modes: a database error rolls the organization's
   * piece back (the duty logs it; the runs stay due). Side effects: as described. Notes: a run
   * another transaction holds, or one answered in between, is left for the next round.
   */
  async expireWaitingRuns({
    databaseHandle,
    scope,
    organizationId,
    runs,
  }: {
    databaseHandle: WorkerDatabaseHandle;
    /** The job's organization scope — the end hook passes it on. */
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    runs: readonly { id: number; startedAt: Date }[];
  }): Promise<number> {
    const repositories = this.bindRepositories(databaseHandle);
    let expired = 0;
    for (const candidate of runs) {
      const key = { organizationId, runId: candidate.id, runStartedAt: candidate.startedAt };
      const seen = await repositories.runs.findByKey(key);
      if (seen === null || seen.status !== 'waiting') continue;
      await this.dependencies.contactService.lockLiveContact({
        databaseHandle,
        organizationId,
        contactId: seen.contact_id,
      });
      await repositories.automations.lockForRunChanges({
        organizationId,
        automationIds: [seen.automation_id],
      });
      const run = await repositories.runs.lockExpiredWaitingRun({
        ...key,
        waitLimitMilliseconds: AUTOMATION_RUN_WAIT_MAX_MILLISECONDS,
      });
      if (run === null) continue;
      const isExpired = await this.expireRun({
        repositories,
        scope,
        organizationId,
        run,
        waitLimitMilliseconds: AUTOMATION_RUN_WAIT_MAX_MILLISECONDS,
        eventOccurredAt: null,
      });
      if (isExpired) expired += 1;
    }
    return expired;
  }

  /**
   * Her waiting runs whose wait of `waitLimitMilliseconds` has passed, ended `wait_expired` through
   * the expiry on read (fix-dm-engine-hardening AU4) in her organization's scope — the synthetic
   * canary's run-through-expiry check (D36, D50) passes `0`, so its run waiting since its last pass
   * goes the real expiry way. Answers how many it ended.
   *
   * @remarks
   * Algorithm: one unit: her contact `FOR KEY SHARE` (none live → 0), the automations of her open
   * runs `FOR KEY SHARE`, then each expired waiting run `FOR UPDATE` and its end as
   * {@link expireWaitingRuns} does (the late-answer hold included). Failure modes: a database error
   * propagates. Side effects: the ended runs, their keys, events, logs, hook and waiting messages.
   */
  async expireContactWaitingRuns({
    scope,
    organizationId,
    contactId,
    waitLimitMilliseconds = AUTOMATION_RUN_WAIT_MAX_MILLISECONDS,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    contactId: number;
    waitLimitMilliseconds?: number;
  }): Promise<number> {
    return withAppDatabaseContext({
      scope,
      callback: async (databaseHandle) => {
        const repositories = this.bindRepositories(databaseHandle);
        const contact = await this.dependencies.contactService.lockLiveContact({
          databaseHandle,
          organizationId,
          contactId,
        });
        if (contact === null) return 0;
        await repositories.automations.lockForRunChanges({
          organizationId,
          automationIds: await repositories.openKeys.listAutomationIdsOfContact({
            organizationId,
            contactId,
          }),
        });
        return this.expireRunsOfContact({
          repositories,
          scope,
          organizationId,
          contactId,
          waitLimitMilliseconds,
          eventOccurredAt: null,
        });
      },
    });
  }

  /**
   * Her unsend (fix-dm-engine-hardening WH5, F28), in intake's unit: every open run of hers that
   * the taken-back message last moved (`last_instagram_event_key` = its key) is ended `cancelled` ·
   * `unsent` through {@link endRun}, and its waiting messages — the reply it waits to send — are
   * cancelled `unsent` through its channel's port. Answers how many runs it ended.
   *
   * @remarks
   * Algorithm: her contact is already locked by intake; the automations of her open runs
   * `FOR KEY SHARE`, then the matching runs `FOR UPDATE` (D47's order), each ended with its
   * account's end hook rules and its messages cancelled. Failure modes: a database error rolls
   * intake's unit back (the event is tried again). Side effects: the ended runs, their keys, events,
   * logs and cancelled messages. Notes: a run a later message of hers moved on is not this message's
   * any more, and stays.
   */
  async endUnsentMessageRuns({
    databaseHandle,
    scope,
    organizationId,
    contactId,
    eventKey,
  }: {
    databaseHandle: WorkerDatabaseHandle;
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    contactId: number;
    /** The taken-back message's own event key (`message:<mid>`). */
    eventKey: string;
  }): Promise<number> {
    const repositories = this.bindRepositories(databaseHandle);
    await repositories.automations.lockForRunChanges({
      organizationId,
      automationIds: await repositories.openKeys.listAutomationIdsOfContact({
        organizationId,
        contactId,
      }),
    });
    const now = new Date();
    const runs = await repositories.runs.lockOpenRunsMovedByEvent({
      organizationId,
      contactId,
      eventKey,
      since: new Date(now.getTime() - AUTOMATION_RUN_WAIT_MAX_MILLISECONDS - MILLISECONDS_PER_DAY),
    });
    for (const run of runs) {
      await this.endRun({
        unit: { ...repositories, organizationId, scope, now },
        selection: { kind: 'run', run },
        end: { status: 'cancelled', reason: 'unsent' },
      });
      await this.cancelWaitingMessagesOfEndedRun({
        repositories,
        organizationId,
        run,
        reason: 'unsent',
      });
    }
    return runs.length;
  }

  /**
   * The repair duty of the open keys (WC-67, P100, P94): removes up to `limit` keys of every
   * organization whose run has ended — a missed delete never blocks her for good. Its own repeat job
   * on sub-domain 6's repair queue (40 s budget) is scheduled by ROUTE row R47. Answers how many.
   *
   * @remarks
   * Algorithm: one delete on a retention handle (the sweep arm), `SKIP LOCKED`. Failure modes: a
   * database error propagates. Side effects: deletes keys only.
   */
  async repairOpenRunKeys({
    databaseHandle,
    limit,
  }: {
    databaseHandle: WorkerDatabaseHandle;
    limit: number;
  }): Promise<number> {
    return createRetentionAutomationRunOpenKeyRepository(databaseHandle).deleteKeysOfEndedRuns({
      limit,
    });
  }

  // ── Expiry ───────────────────────────────────────────────────────────────────────────────

  /**
   * Her expired waiting runs, locked `FOR UPDATE` and ended (AU4) — the caller holds her contact
   * and the automations of her open runs. Answers how many it ended.
   */
  private async expireRunsOfContact({
    repositories,
    scope,
    organizationId,
    contactId,
    waitLimitMilliseconds,
    eventOccurredAt,
  }: {
    repositories: AutomationRunRepositories;
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    contactId: number;
    waitLimitMilliseconds: number;
    /** The event being taken in (lazy expiry) — one that happened by the deadline answers in time. */
    eventOccurredAt: Date | null;
  }): Promise<number> {
    const runs = await repositories.runs.lockExpiredWaitingRunsOfContact({
      organizationId,
      contactId,
      waitLimitMilliseconds,
    });
    let expired = 0;
    for (const run of runs) {
      const isExpired = await this.expireRun({
        repositories,
        scope,
        organizationId,
        run,
        waitLimitMilliseconds,
        eventOccurredAt,
      });
      if (isExpired) expired += 1;
    }
    return expired;
  }

  /**
   * One locked waiting run past its wait (AU3): left waiting when an answer of hers by its deadline
   * is being or still waits to be taken in; else ended `wait_expired` through {@link endRun}, its
   * waiting messages cancelled through the channel's port. Answers whether it ended.
   */
  private async expireRun({
    repositories,
    scope,
    organizationId,
    run,
    waitLimitMilliseconds,
    eventOccurredAt,
  }: {
    repositories: AutomationRunRepositories;
    /** The unit's own scope (the job's or the route's) — the end hook passes it on. */
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    run: AutomationRunRow;
    waitLimitMilliseconds: number;
    eventOccurredAt: Date | null;
  }): Promise<boolean> {
    const waitingSince = run.waiting_since_at ?? run.started_at;
    const deadline = new Date(waitingSince.getTime() + waitLimitMilliseconds);
    if (eventOccurredAt !== null && eventOccurredAt.getTime() <= deadline.getTime()) return false;
    const automation = await repositories.automations.findByIdIncludingDeleted({
      organizationId,
      automationId: run.automation_id,
    });
    const channel = automation?.channel as ChannelAccountChannel | undefined;
    const backlog =
      channel === undefined ? undefined : this.dependencies.inboundBacklogPorts?.[channel];
    const isAnswerWaiting =
      (await backlog?.hasWaitingContactEventBefore({
        databaseHandle: repositories.databaseHandle,
        organizationId,
        contactId: run.contact_id,
        occurredBefore: deadline,
      })) ?? false;
    if (isAnswerWaiting) return false;
    await this.endRun({
      unit: {
        ...repositories,
        scope,
        organizationId,
        channelAccountId: automation?.channel_account_id,
        now: new Date(),
      },
      selection: { kind: 'run', run },
      end: { status: 'cancelled', reason: 'wait_expired' },
    });
    await this.cancelWaitingMessagesOfEndedRun({ repositories, organizationId, run });
    return true;
  }

  /**
   * An ended run's waiting messages, cancelled through its channel's port with the end's reason —
   * `wait_expired` (the 7-day expiry) or `unsent` (fix-dm-engine-hardening WH5).
   */
  private async cancelWaitingMessagesOfEndedRun({
    repositories,
    organizationId,
    run,
    reason = 'wait_expired',
  }: {
    repositories: AutomationRunRepositories;
    organizationId: number;
    run: Pick<AutomationEndedRun, 'id' | 'automation_id'>;
    reason?: 'wait_expired' | 'unsent';
  }): Promise<void> {
    const automation = await repositories.automations.findByIdIncludingDeleted({
      organizationId,
      automationId: run.automation_id,
    });
    const port =
      automation === null
        ? undefined
        : this.dependencies.sendingPorts[automation.channel as ChannelAccountChannel];
    await port?.cancelWaitingMessages({
      databaseHandle: repositories.databaseHandle,
      organizationId,
      by: 'run',
      id: run.id,
      reason,
    });
  }

  // ── Units ────────────────────────────────────────────────────────────────────────────────

  /** The repositories of a job's unit. */
  private bindRepositories(databaseHandle: WorkerDatabaseHandle): AutomationRunRepositories {
    return {
      databaseHandle,
      runs: createWorkerAutomationRunRepository(databaseHandle),
      runEvents: createWorkerAutomationRunEventRepository(databaseHandle),
      commentLogs: createWorkerAutomationCommentLogRepository(databaseHandle),
      openKeys: createWorkerAutomationRunOpenKeyRepository(databaseHandle),
      automations: createWorkerAutomationRepository(databaseHandle),
    };
  }

  /** The repositories joining a route's own unit (no handle). */
  private bindRouteRepositories(): Omit<AutomationRunRepositories, 'databaseHandle'> {
    return {
      runs: new AutomationRunRepository(),
      runEvents: new AutomationRunEventRepository(),
      commentLogs: new AutomationCommentLogRepository(),
      openKeys: new AutomationRunOpenKeyRepository(),
      automations: new AutomationRepository(),
    };
  }

  /**
   * The organization's entitlement for this job (P83; change-plan-gates AP1, P24) — one resolve
   * through the entitlement module; with no plan in the catalog every PRO switch reads off.
   */
  private async readEntitlement(
    scope: OrganizationPrincipalDatabaseScope,
  ): Promise<EntitlementSnapshot> {
    return this.dependencies.entitlementService.resolve({
      organizationPublicId: scope.organizationPublicId,
    });
  }

  /**
   * An event's one unit: the account read once (this organization's connected account, the contact
   * of that account), the plan's switches once, then the work with her contact locked and the
   * automations of her open runs locked (D47) — and, with `SCALED_SWEEPS_ENABLED`, her runs past
   * their 7 days ended first (the expiry on read, fix-dm-engine-hardening AU4).
   */
  private async withEventUnit({
    input,
    work,
  }: {
    input: AutomationRunTriggerInput;
    work: (unit: AutomationRunEventUnit) => Promise<AutomationRunHandlingResult>;
  }): Promise<AutomationRunHandlingResult> {
    const account = await this.dependencies.channelAccountService.readAutomationRunAccount({
      scope: input.scope,
      channelAccountPublicId: input.channelAccountPublicId,
    });
    // An `error` (or stopped) account still decides: its messages wait in its stopped lanes (WH3).
    if (
      account === null ||
      account.connection_status === 'revoked' ||
      input.contact.channel_account_id !== account.id
    ) {
      logger.info(
        {
          organizationPublicId: input.scope.organizationPublicId,
          channelAccountPublicId: input.channelAccountPublicId,
          connectionStatus: account?.connection_status ?? null,
        },
        'app.automation_run.account_unavailable',
      );
      return handlingResult({ outcome: 'account_unavailable' });
    }
    const port = this.dependencies.sendingPorts[account.channel];
    if (port === undefined) {
      throw new Error(`automation run engine: no sending port wired for ${account.channel}`);
    }
    const entitlement = await this.readEntitlement(input.scope);
    return withAppDatabaseContext({
      scope: input.scope,
      callback: async (databaseHandle) => {
        const repositories = this.bindRepositories(databaseHandle);
        const contact = await this.dependencies.contactService.lockLiveContact({
          databaseHandle,
          organizationId: account.organizationId,
          contactId: input.contact.id,
        });
        if (contact === null) return ignoredResult('contact_deleted');
        await repositories.automations.lockForRunChanges({
          organizationId: account.organizationId,
          automationIds: await repositories.openKeys.listAutomationIdsOfContact({
            organizationId: account.organizationId,
            contactId: contact.id,
          }),
        });
        if (env.SCALED_SWEEPS_ENABLED) {
          // AU4: a run of hers past its 7 days ends first, so this event is taken in as new — unless
          // it happened by the deadline (a late answer is honoured, AU3).
          await this.expireRunsOfContact({
            repositories,
            scope: input.scope,
            organizationId: account.organizationId,
            contactId: contact.id,
            waitLimitMilliseconds: AUTOMATION_RUN_WAIT_MAX_MILLISECONDS,
            eventOccurredAt: input.event.occurredAt,
          });
        }
        return work({
          ...repositories,
          scope: input.scope,
          organizationId: account.organizationId,
          channelAccountId: account.id,
          entitlement,
          port,
          contact,
          now: new Date(),
          account,
          event: input.event,
        });
      },
    });
  }

  /** Whether this event already moved a run of hers (a retry — its commit holds all of its work). */
  private isEventHandled(unit: AutomationRunEventUnit): Promise<boolean> {
    return unit.runs.hasRunMovedByEvent({
      organizationId: unit.organizationId,
      contactId: unit.contact.id,
      eventKey: unit.event.eventKey,
      since: new Date(
        unit.now.getTime() - (AUTOMATION_RUN_PART_DROP_AFTER_DAYS + 31) * MILLISECONDS_PER_DAY,
      ),
    });
  }

  // ── Comments ─────────────────────────────────────────────────────────────────────────────

  /**
   * A Live comment locks the account's waiting `next_live` automations to its Live in this unit
   * (feat-automation-messages AM9 — `linkNextPost`, the "next post" lock): each that went live at or
   * before the comment. The candidates come back as the lock left them — a locked one on this Live,
   * one the lock did not take (a race, or a comment before its go-live) dropped.
   */
  private async withNextLiveLock({
    unit,
    input,
    candidates,
  }: {
    unit: AutomationRunEventUnit;
    input: AutomationCommentRunInput;
    candidates: AutomationRow[];
  }): Promise<AutomationRow[]> {
    const isWaitingNextLive = (candidate: AutomationRow) =>
      candidate.trigger_type === 'live_comment' &&
      candidate.target_scope === 'next_live' &&
      candidate.next_post_status === 'waiting';
    if (input.kind !== 'live_comment' || !candidates.some(isWaitingNextLive)) return candidates;
    const linkedPublicIds = new Set(
      await unit.automations.linkNextPost({
        organizationId: unit.organizationId,
        channelAccountPublicId: input.channelAccountPublicId,
        instagramMediaId: input.mediaId,
        publishedAt: input.event.occurredAt,
        targetScope: 'next_live',
      }),
    );
    return candidates.flatMap((candidate) => {
      if (!isWaitingNextLive(candidate)) return [candidate];
      if (!linkedPublicIds.has(candidate.public_id)) return [];
      return [
        { ...candidate, next_post_status: 'linked', target_instagram_media_id: input.mediaId },
      ];
    });
  }

  /** A comment's own handling ({@link startCommentRun}). */
  private async handleComment({
    unit,
    input,
  }: {
    unit: AutomationRunEventUnit;
    input: AutomationCommentRunInput;
  }): Promise<AutomationRunHandlingResult> {
    const since = lastTwoMonthsStart(unit.now);
    const existingLogs = await unit.commentLogs.listForComment({
      organizationId: unit.organizationId,
      commentId: input.commentId,
      since,
    });
    if (existingLogs.length > 0) return handlingResult({ outcome: 'already_handled' });
    const candidates = await this.withNextLiveLock({
      unit,
      input,
      candidates: await unit.automations.listRunCandidates({
        organizationId: unit.organizationId,
        channelAccountId: unit.channelAccountId,
        at: input.event.occurredAt,
      }),
    });
    const { chosen, otherMatches } = chooseCommentAutomation({
      candidates,
      ...commentMatchFieldsOf(input),
    });
    if (chosen === null) {
      // The comment trace's record of a miss (feat-never-silent TR3, N-D7): only on an account that
      // has a live comment automation — no automation, no outcome count.
      if (candidates.some((candidate) => isCommentTrigger(candidate.trigger_type))) {
        await unit.commentLogs.insertMany([
          {
            organizationId: unit.organizationId,
            automationId: null,
            automationName: null,
            automationRun: null,
            contactId: unit.contact.id,
            mediaId: input.mediaId,
            commentId: input.commentId,
            commentOccurredAt: input.event.occurredAt,
            // No personal text on a miss (pre-merge review): the trace reads the comment inbox's row.
            commentText: null,
            commenterUsername: null,
            commenterUserId: unit.contact.instagram_user_id,
            overallStatus: 'nothing_matched',
            ignoredReason: null,
          },
        ]);
      }
      return handlingResult({ outcome: 'nothing_matched' });
    }
    const logOf = ({
      automation,
      run,
      ignoredReason,
    }: {
      automation: AutomationRow;
      run: AutomationRunRow | null;
      ignoredReason: AutomationCommentLogIgnoredReason | null;
    }): AutomationCommentLogInsertValues => ({
      organizationId: unit.organizationId,
      automationId: automation.id,
      automationName: automation.name,
      automationRun: run === null ? null : { id: run.id, startedAt: run.started_at },
      contactId: unit.contact.id,
      mediaId: input.mediaId,
      commentId: input.commentId,
      commentOccurredAt: input.event.occurredAt,
      commentText: input.text,
      commenterUsername: input.commenterUsername,
      commenterUserId: unit.contact.instagram_user_id,
      overallStatus: ignoredReason === null ? 'started' : 'ignored',
      ignoredReason,
    });
    const writeLogs = async ({
      run,
      ignoredReason,
    }: {
      run: AutomationRunRow | null;
      ignoredReason: AutomationCommentLogIgnoredReason | null;
    }) => {
      await unit.commentLogs.insertMany([
        logOf({ automation: chosen.automation, run, ignoredReason }),
        ...otherMatches.map((automation) =>
          logOf({ automation, run: null, ignoredReason: 'comment_already_answered' }),
        ),
      ]);
    };
    const gate = await this.commentGate({ unit, input, match: chosen });
    const chosenId = chosen.automation.id;
    if (gate === 'opted_out') {
      return this.ignoredStart({ unit, automationId: chosenId, reason: 'opted_out' });
    }
    if (gate !== null) {
      await writeLogs({ run: null, ignoredReason: gate });
      await this.countOutcome({ unit, automationId: chosenId, outcome: 'ignored', reason: gate });
      return handlingResult({ outcome: 'comment_logged', ignoredReason: gate });
    }
    const started = await this.startRun({
      unit,
      match: chosen,
      eventId: input.commentId,
      targets: { mediaId: input.mediaId, commentId: input.commentId, adId: input.adId ?? null },
      isReplaceAllowed: true,
      beforeFirstStep: (run) => writeLogs({ run, ignoredReason: null }),
    });
    if (started.kind === 'held') {
      await writeLogs({ run: null, ignoredReason: commentLogReasonOf(started.reason) });
      await this.countOutcome({
        unit,
        automationId: chosenId,
        outcome: 'ignored',
        reason: started.reason,
      });
      return handlingResult({ outcome: 'comment_logged', ignoredReason: started.reason });
    }
    if (started.kind === 'gone') {
      return this.ignoredStart({ unit, automationId: chosenId, reason: 'automation_not_live' });
    }
    logger.info(
      {
        organizationPublicId: unit.scope.organizationPublicId,
        runPublicId: started.run.public_id,
        isReplacement: started.isReplacement,
        alreadyAnsweredCount: otherMatches.length,
      },
      'app.automation_run.comment_matched',
    );
    return handlingResult({
      outcome: started.isReplacement ? 'run_replaced' : 'run_started',
      runPublicIds: [started.run.public_id],
    });
  }

  /**
   * The comment's gates before a run may start (AU28; plan §4.4): `null` when it may; an ignored
   * reason to log; `opted_out` — nothing is written.
   */
  private async commentGate({
    unit,
    input,
    match,
  }: {
    unit: AutomationRunEventUnit;
    input: AutomationCommentRunInput;
    match: AutomationMatch<AutomationRow>;
  }): Promise<
    Extract<AutomationCommentLogIgnoredReason, AutomationRunIgnoredReason> | 'opted_out' | null
  > {
    if (input.isOwnComment === true) return 'own_comment';
    const isThreadReply = (input.parentCommentId ?? null) !== null;
    if (isThreadReply && !unit.account.is_comment_reply_trigger_enabled) return 'thread_reply_off';
    if (unit.contact.automations_off_at !== null) return 'contact_excluded';
    if (unit.contact.opted_out_at !== null) {
      // Only a keyword comment restarts her (D49).
      if (match.automation.keywords.length === 0) return 'opted_out';
      await this.dependencies.contactService.clearContactOptOut({
        databaseHandle: unit.databaseHandle,
        organizationId: unit.organizationId,
        contactId: unit.contact.id,
      });
    }
    const emailWaits = await unit.runs.lockWaitingRunsOfContact({
      organizationId: unit.organizationId,
      contactId: unit.contact.id,
      waitingFor: ['email'],
    });
    if (emailWaits.some((run) => run.automation_id !== match.automation.id)) {
      return 'waiting_for_other_email';
    }
    return null;
  }

  // ── Messages and taps ────────────────────────────────────────────────────────────────────

  /** A message event's own handling ({@link handleDirectMessage}). */
  private async handleMessage({
    unit,
    input,
  }: {
    unit: AutomationRunEventUnit;
    input: AutomationDirectMessageInput;
  }): Promise<AutomationRunHandlingResult> {
    if (await this.isEventHandled(unit)) return handlingResult({ outcome: 'already_handled' });
    if (input.kind === 'message') {
      const answered = await this.answerWaitingRun({ unit, input });
      if (answered !== null) return answered;
    }
    const candidates = await unit.automations.listRunCandidates({
      organizationId: unit.organizationId,
      channelAccountId: unit.channelAccountId,
      at: input.event.occurredAt,
    });
    const match = chooseMessageAutomation({
      candidates,
      input: {
        kind: input.kind,
        text: input.text,
        storyId: input.storyId ?? null,
        storyPublishedAt: input.storyPublishedAt ?? null,
        sharedMediaId: input.sharedMediaId ?? null,
        isStoryShare: input.isStoryShare ?? false,
        isFirstMessage: input.isFirstMessage ?? false,
        isOwnerChatting: input.isOwnerChatting ?? false,
      },
    });
    if (match === null) return handlingResult({ outcome: 'nothing_matched' });
    // A keyword DM restarts her after a stop word (D49); nothing else does — an `any` DM automation
    // restarts her only on one of its keywords as written (feat-automation-triggers T-D29).
    const restartMode = automationKeywordMatchModeOf(match.automation.keyword_match);
    const isRestart =
      match.triggerType === 'dm_keyword' &&
      matchesAutomationKeywords({
        keywords: match.automation.keywords,
        text: input.text,
        mode: restartMode === 'any' ? 'contains' : restartMode,
        isMatchWithoutKeywords: false,
      });
    return this.startFromMatch({
      unit,
      match,
      eventId: input.event.eventId,
      targets: {
        mediaId: input.sharedMediaId ?? null,
        storyId: input.storyId ?? null,
      },
      isRestart,
    });
  }

  /**
   * A tap value no automation takes and no message rode on ({@link handleTap}): a starter question
   * goes on as a message with its text (plan §4.3 rule 5 — a paused automation's question); any
   * other kind matched nothing.
   */
  private async handleUnmatchedTapValue({
    unit,
    input,
    kind,
    value,
  }: {
    unit: AutomationRunEventUnit;
    input: AutomationButtonClickInput;
    kind: NonNullable<AutomationButtonClickInput['kind']>;
    value: string;
  }): Promise<AutomationRunHandlingResult> {
    if (kind !== 'starter_question') return handlingResult({ outcome: 'nothing_matched' });
    return this.handleMessage({
      unit,
      input: {
        ...input,
        kind: 'message',
        text: value,
        quickReplyPayload: null,
        attachmentEmail: null,
      },
    });
  }

  /** A tap's own handling ({@link handleButtonClick}). */
  private async handleTap({
    unit,
    input,
  }: {
    unit: AutomationRunEventUnit;
    input: AutomationButtonClickInput;
  }): Promise<AutomationRunHandlingResult> {
    if (await this.isEventHandled(unit)) return handlingResult({ outcome: 'already_handled' });
    const kind = input.kind ?? 'postback';
    if (kind === 'postback') {
      if (input.runPublicId == null || input.automationPublicId == null) {
        return ignoredResult('unknown_button');
      }
      return this.tapOurButton({
        unit,
        automationPublicId: input.automationPublicId,
        runPublicId: input.runPublicId,
      });
    }
    if (kind === 'broadcast_tap') {
      return this.startFromBroadcastTap({ unit, input });
    }
    const value = exactSourceValueOf({ kind, input });
    // The message a link's or an ad's referral rode on goes on as a message when the referral
    // starts nothing (a click-to-DM ad's first DM keeps its text).
    const carriedMessage =
      kind === 'ref_link' || kind === 'ad_message' ? (input.carriedMessage ?? null) : null;
    const asCarriedMessage = (message: NonNullable<typeof carriedMessage>) =>
      this.handleMessage({ unit, input: { ...input, ...message, kind: 'message' } });
    if (value == null || value.trim() === '') {
      return carriedMessage === null
        ? ignoredResult('empty_tap_value')
        : asCarriedMessage(carriedMessage);
    }
    const candidates = await unit.automations.listRunCandidates({
      organizationId: unit.organizationId,
      channelAccountId: unit.channelAccountId,
      at: input.event.occurredAt,
    });
    const match = chooseExactSourceAutomation({ candidates, kind, value });
    if (match === null) {
      if (carriedMessage !== null) return asCarriedMessage(carriedMessage);
      return this.handleUnmatchedTapValue({ unit, input, kind, value });
    }
    return this.startFromMatch({
      unit,
      match,
      eventId: input.event.eventId,
      targets: {
        adId: kind === 'ad_message' ? value : null,
        refCode: kind === 'ref_link' ? value : null,
      },
      isRestart: kind !== 'ad_message',
    });
  }

  /**
   * A tap on a broadcast message's "start automation X" button (§ 7.A.10): that automation's run
   * for her, when it is a live automation of the account — started as by its own way to start (its
   * once key and open run), an opted-out contact coming back as with a starter question.
   */
  private async startFromBroadcastTap({
    unit,
    input,
  }: {
    unit: AutomationRunEventUnit;
    input: AutomationButtonClickInput;
  }): Promise<AutomationRunHandlingResult> {
    if (input.automationPublicId == null) return ignoredResult('unknown_button');
    const candidates = await unit.automations.listRunCandidates({
      organizationId: unit.organizationId,
      channelAccountId: unit.channelAccountId,
      at: input.event.occurredAt,
    });
    const chosen = candidates.find((candidate) => candidate.public_id === input.automationPublicId);
    if (chosen === undefined) return handlingResult({ outcome: 'nothing_matched' });
    return this.startFromMatch({
      unit,
      match: { automation: chosen, triggerType: chosen.trigger_type as AutomationTriggerType },
      eventId: input.event.eventId,
      targets: {},
      isRestart: true,
    });
  }

  /** A tap on our own button: the run it names moves on (the hello, the follow, or `any`). */
  private async tapOurButton({
    unit,
    automationPublicId,
    runPublicId,
  }: {
    unit: AutomationRunEventUnit;
    automationPublicId: string;
    runPublicId: string;
  }): Promise<AutomationRunHandlingResult> {
    const run = await unit.runs.lockContactRunByPublicId({
      organizationId: unit.organizationId,
      contactId: unit.contact.id,
      runPublicId,
    });
    if (run === null) return ignoredResult('run_not_found');
    const isHelloResultPending = run.status === 'running' && run.current_step === 'comment_reply';
    // The follow ask's result, or the follow check after her tap — told apart by the ask count.
    const isFollowResultPending = run.status === 'running' && run.current_step === 'follow_check';
    if (run.status !== 'waiting' && !isHelloResultPending && !isFollowResultPending) {
      return ignoredResult('run_not_waiting');
    }
    const automation = await unit.automations.findByIdIncludingDeleted({
      organizationId: unit.organizationId,
      automationId: run.automation_id,
    });
    if (
      automation === null ||
      automation.deleted_at !== null ||
      automation.public_id !== automationPublicId ||
      automation.channel_account_id !== unit.channelAccountId
    ) {
      return ignoredResult('button_not_matching');
    }
    if (isHelloResultPending) return this.keepEarlyHelloTap({ unit, run });
    if (isFollowResultPending) return this.keepEarlyFollowTap({ unit, run });
    const marked = await this.markMovedByEvent({ unit, run });
    switch (run.waiting_for as AutomationRunWaitingFor) {
      case 'opening_message_button':
        await this.takeHelloAnswer({ unit, run: marked, automation, isTap: true });
        return handlingResult({ outcome: 'run_continued', runPublicIds: [run.public_id] });
      case 'follow': {
        const tapped = await this.recordFollowTap({ unit, run: marked });
        await this.saveFollowCheck({ unit, run: tapped, automation });
        return handlingResult({ outcome: 'run_continued', runPublicIds: [run.public_id] });
      }
      case 'any':
        await this.sendPendingStepAgain({ unit, run: marked, automation });
        return handlingResult({ outcome: 'run_continued', runPublicIds: [run.public_id] });
      default:
        // A tap proves only the message that carries that button (AU25); an email or phone wait
        // takes no tap.
        return ignoredResult('tap_not_awaited');
    }
  }

  /**
   * Her hello tap taken in before the hello's send result is saved (P263): kept on the run as its
   * `hello_tapped` event — the result applies it once ({@link afterHelloSent}). A second early tap
   * on the same run keeps nothing more.
   */
  private async keepEarlyHelloTap({
    unit,
    run,
  }: {
    unit: AutomationRunEventUnit;
    run: AutomationRunRow;
  }): Promise<AutomationRunHandlingResult> {
    if ((await this.findHelloTap({ unit, run })) !== null) {
      return ignoredResult('tap_already_kept');
    }
    await this.markMovedByEvent({ unit, run });
    await unit.runEvents.insertMany([
      { ...runKeyOf({ organizationId: unit.organizationId, run }), eventType: 'hello_tapped' },
    ]);
    await this.countRunDay({ unit, run, counts: { links_tapped: 1 } });
    return handlingResult({ outcome: 'tap_kept', runPublicIds: [run.public_id] });
  }

  /** The run's `hello_tapped` event, `null` when she has not tapped the hello. */
  private async findHelloTap({
    unit,
    run,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
  }): Promise<AutomationRunEventRow | null> {
    const events = await unit.runEvents.listForRun(
      runKeyOf({ organizationId: unit.organizationId, run }),
    );
    return events.find((event) => event.event_type === 'hello_tapped') ?? null;
  }

  /**
   * Her follow tap taken in before the follow ask's send result is saved (fix-loose-ends R5, P264):
   * kept on the run — its `follow_tapped` event, and the ask it answers in `version_numbers`
   * `follow_tapped_ask` — and applied once by the result ({@link moveOnAfterSent}). No ask out yet
   * (the first check is pending) → `run_not_waiting`; the ask now out already tapped (a second early
   * tap, or a tap while the check after her tap is pending) → `tap_already_kept`.
   */
  private async keepEarlyFollowTap({
    unit,
    run,
  }: {
    unit: AutomationRunEventUnit;
    run: AutomationRunRow;
  }): Promise<AutomationRunHandlingResult> {
    if ((run.version_numbers.follow_asks ?? 0) === 0) return ignoredResult('run_not_waiting');
    if (isFollowAskTapped(run.version_numbers)) return ignoredResult('tap_already_kept');
    const marked = await this.markMovedByEvent({ unit, run });
    await this.recordFollowTap({ unit, run: marked });
    return handlingResult({ outcome: 'tap_kept', runPublicIds: [run.public_id] });
  }

  /**
   * Her follow tap (AU27): the ask it answers in `version_numbers` `follow_tapped_ask`, the
   * `follow_tapped` event, the day's tap and the log's `follow_confirmed_at` — answers the run.
   */
  private async recordFollowTap({
    unit,
    run,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
  }): Promise<AutomationRunRow> {
    const versions = run.version_numbers;
    const tapped =
      (await unit.runs.update({
        ...runKeyOf({ organizationId: unit.organizationId, run }),
        changes: { version_numbers: { ...versions, follow_tapped_ask: versions.follow_asks ?? 0 } },
      })) ?? run;
    await unit.runEvents.insertMany([
      { ...runKeyOf({ organizationId: unit.organizationId, run }), eventType: 'follow_tapped' },
    ]);
    await this.countRunDay({ unit, run, counts: { links_tapped: 1 } });
    await this.updateCommentLog({ unit, run, changes: { follow_confirmed_at: unit.now } });
    return tapped;
  }

  /**
   * Whether her tap or answer was already kept for the blocking message a result names (P263,
   * P264, fix-early-question-answer P-D1): the hello's `hello_tapped` event, the follow ask now out
   * tapped, or the email / phone ask now out answered. Her tap or answer proves the message reached
   * her, so an `unknown` result with one kept goes on as `sent` (fix-loose-ends R5).
   */
  private async isInputKeptFor({
    unit,
    run,
    step,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    step: ChannelMessageStep;
  }): Promise<boolean> {
    if (step === 'hello') return (await this.findHelloTap({ unit, run })) !== null;
    if (step === 'follow') return isFollowAskTapped(run.version_numbers);
    if (step === 'email' || step === 'phone') {
      return isQuestionAnswerKept({ versions: run.version_numbers, part: step });
    }
    return false;
  }

  /**
   * A run event's `+1` on the account's day (feat-instagram-insights AN1, WC-4): in the unit that
   * saved the event, with the run's automation and the post it started from.
   */
  private async countRunDay({
    unit,
    run,
    counts,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    counts: Partial<AnalyticsDayCountValues>;
  }): Promise<void> {
    await this.dependencies.dayCounts?.({
      databaseHandle: unit.databaseHandle,
      organizationId: unit.organizationId,
      channelAccountId: unit.channelAccountId,
      contactId: unit.contact.id,
      automationId: run.automation_id,
      instagramMediaId: run.trigger_instagram_media_id,
      counts,
    });
  }

  /**
   * An automation's outcome for her on the account's day (feat-automation-health AO2, AO3): a run
   * started (`triggered`) or a start ignored with its reason — in the unit that decided it.
   */
  private async countOutcome({
    unit,
    automationId,
    outcome,
    reason = '',
  }: {
    unit: AutomationRunUnit;
    automationId: number;
    outcome: 'triggered' | 'ignored';
    reason?: AutomationRunIgnoredReason | '';
  }): Promise<void> {
    await this.dependencies.dayCounts?.({
      databaseHandle: unit.databaseHandle,
      organizationId: unit.organizationId,
      channelAccountId: unit.channelAccountId,
      contactId: unit.contact.id,
      automationId,
      counts: {},
      outcomes: [{ outcome, reason }],
    });
  }

  /** A start of the automation ignored with its reason: counted, then the handling result. */
  private async ignoredStart({
    unit,
    automationId,
    reason,
  }: {
    unit: AutomationRunUnit;
    automationId: number;
    reason: AutomationRunIgnoredReason;
  }): Promise<AutomationRunHandlingResult> {
    await this.countOutcome({ unit, automationId, outcome: 'ignored', reason });
    return ignoredResult(reason);
  }

  /**
   * Her text answers her waiting run (plan §4.3 level 1): an email, a phone, the hello's tap as
   * typed text, or `any` — at a question first read as its answer ({@link takeAnswerAfterUnknownAsk}),
   * else the step once more (D17); with none waiting, an email or phone answer that overtakes its
   * question's send result is kept ({@link keepEarlyQuestionAnswer}). `null` when no run of hers
   * takes it.
   */
  private async answerWaitingRun({
    unit,
    input,
  }: {
    unit: AutomationRunEventUnit;
    input: AutomationDirectMessageInput;
  }): Promise<AutomationRunHandlingResult | null> {
    const waiting = await unit.runs.lockWaitingRunsOfContact({
      organizationId: unit.organizationId,
      contactId: unit.contact.id,
      waitingFor: ['email', 'phone', 'opening_message_button', 'any'],
    });
    for (const candidate of waiting) {
      const automation = await unit.automations.findByIdIncludingDeleted({
        organizationId: unit.organizationId,
        automationId: candidate.automation_id,
      });
      if (automation === null || automation.deleted_at !== null) continue;
      if (automation.channel_account_id !== unit.channelAccountId) continue;
      const run = await this.markMovedByEvent({ unit, run: candidate });
      switch (run.waiting_for as AutomationRunWaitingFor) {
        case 'email':
        case 'phone':
          return this.takeQuestionAnswer({ unit, run, automation, input });
        case 'opening_message_button':
          await this.takeHelloAnswer({ unit, run, automation, isTap: false });
          return handlingResult({ outcome: 'run_continued', runPublicIds: [run.public_id] });
        case 'any': {
          // At a question, her valid answer proves it reached her (fix-unknown-question-reask B6).
          const answered = await this.takeAnswerAfterUnknownAsk({ unit, run, automation, input });
          if (answered !== null) return answered;
          await this.sendPendingStepAgain({ unit, run, automation });
          return handlingResult({ outcome: 'run_continued', runPublicIds: [run.public_id] });
        }
        default:
          continue;
      }
    }
    return this.keepEarlyQuestionAnswer({ unit, input });
  }

  /**
   * Her message while her run waits for `any` after its email or phone question ended `unknown`
   * (D17; fix-unknown-question-reask B6, TB-39): a valid answer proves the question reached her, so
   * it is taken as the waiting path takes it (her contact, `email_received` / `phone_received`, the
   * day count, the log) and the run goes on — the question is not asked again and her answer is not
   * lost. `null` — the D17 re-ask, unchanged — when the run is held at another step, the question is
   * off, or the text is not a valid answer.
   */
  private async takeAnswerAfterUnknownAsk({
    unit,
    run,
    automation,
    input,
  }: {
    unit: AutomationRunEventUnit;
    run: AutomationRunRow;
    automation: AutomationRow;
    input: AutomationDirectMessageInput;
  }): Promise<AutomationRunHandlingResult | null> {
    const part = QUESTION_PART_OF_STEP[run.current_step as AutomationRunStep];
    if (part === undefined) return null;
    if (questionStepOf({ steps: automation.steps, part, entitlement: unit.entitlement }) === null) {
      return null;
    }
    const { answer, saved } = await this.saveQuestionAnswer({ unit, part, input });
    if (saved === null) return ignoredResult('contact_deleted');
    if (saved.outcome === 'invalid') return null;
    await this.recordAcceptedAnswer({ unit, run, part, answer: answer ?? '' });
    await this.proceed({ unit, run, automation, from: part === 'email' ? 'phone' : 'messages' });
    return handlingResult({ outcome: 'run_continued', runPublicIds: [run.public_id] });
  }

  /**
   * Her email or phone answer taken in while her run is still `running` at that question — the ask
   * is out or being sent, its send result not yet saved (fix-early-question-answer P-D1, TB-38): a
   * valid answer is taken now as the waiting path takes it (her contact, the `email_received` /
   * `phone_received` event, the day count, the log) and the ask it answers is kept on the run
   * (`email_answered_ask` / `phone_answered_ask`); the question's result then goes on from it, once
   * ({@link moveOnAfterSent}). `null` — the message goes on as before — when no run of hers is held
   * at a question, that ask is already answered (P-D3) or the text is not a valid answer (P-D2: no
   * ask again for text that may predate the question).
   */
  private async keepEarlyQuestionAnswer({
    unit,
    input,
  }: {
    unit: AutomationRunEventUnit;
    input: AutomationDirectMessageInput;
  }): Promise<AutomationRunHandlingResult | null> {
    const held = await unit.runs.lockRunningRunsOfContactAt({
      organizationId: unit.organizationId,
      contactId: unit.contact.id,
      steps: ['email_collect', 'phone_collect'],
    });
    for (const run of held) {
      const part = await this.earlyAnswerPartOf({ unit, run });
      if (part === null) continue;
      const { answer, saved } = await this.saveQuestionAnswer({ unit, part, input });
      if (saved === null) return ignoredResult('contact_deleted');
      if (saved.outcome === 'invalid') continue;
      const kept = await this.keepAnsweredAsk({ unit, run, part });
      await this.recordAcceptedAnswer({ unit, run: kept, part, answer: answer ?? '' });
      return handlingResult({ outcome: 'answer_kept', runPublicIds: [run.public_id] });
    }
    return null;
  }

  /**
   * The question a run held at `email_collect` / `phone_collect` may take an early answer for
   * ({@link keepEarlyQuestionAnswer}): `email` or `phone`; `null` when its automation is gone or on
   * another account, that ask is already answered (P-D3) or the question step no longer runs.
   */
  private async earlyAnswerPartOf({
    unit,
    run,
  }: {
    unit: AutomationRunEventUnit;
    run: AutomationRunRow;
  }): Promise<'email' | 'phone' | null> {
    const automation = await unit.automations.findByIdIncludingDeleted({
      organizationId: unit.organizationId,
      automationId: run.automation_id,
    });
    if (automation === null || automation.deleted_at !== null) return null;
    if (automation.channel_account_id !== unit.channelAccountId) return null;
    const part = run.current_step === 'email_collect' ? 'email' : 'phone';
    if (isQuestionAnswerKept({ versions: run.version_numbers, part })) return null;
    const step = questionStepOf({ steps: automation.steps, part, entitlement: unit.entitlement });
    return step === null ? null : part;
  }

  /**
   * Stamps the event on the run and keeps the ask its early answer answers
   * (`email_answered_ask` / `phone_answered_ask`), so the question's result goes on from it once.
   */
  private async keepAnsweredAsk({
    unit,
    run,
    part,
  }: {
    unit: AutomationRunEventUnit;
    run: AutomationRunRow;
    part: 'email' | 'phone';
  }): Promise<AutomationRunRow> {
    const marked = await this.markMovedByEvent({ unit, run });
    const versions = marked.version_numbers;
    const asks = (part === 'email' ? versions.email_asks : versions.phone_asks) ?? 0;
    const answeredAsk = part === 'email' ? 'email_answered_ask' : 'phone_answered_ask';
    return (
      (await unit.runs.update({
        ...runKeyOf({ organizationId: unit.organizationId, run }),
        changes: { version_numbers: { ...versions, [answeredAsk]: asks } },
      })) ?? marked
    );
  }

  /** Stamps the event on a run it moves — a retried event finds its work done. */
  private async markMovedByEvent({
    unit,
    run,
  }: {
    unit: AutomationRunEventUnit;
    run: AutomationRunRow;
  }): Promise<AutomationRunRow> {
    return (
      (await unit.runs.update({
        ...runKeyOf({ organizationId: unit.organizationId, run }),
        changes: { last_instagram_event_key: unit.event.eventKey },
      })) ?? run
    );
  }

  /** The hello's tap or her first text while the run waits for it (AU27): counted, then on. */
  private async takeHelloAnswer({
    unit,
    run,
    automation,
    isTap,
    earlyTapAt = null,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    automation: AutomationRow;
    isTap: boolean;
    /** When an early tap was kept ({@link keepEarlyHelloTap}): its time — its event is already saved. */
    earlyTapAt?: Date | null;
  }): Promise<void> {
    const versions = run.version_numbers;
    if (isTap && earlyTapAt === null) {
      await unit.runEvents.insertMany([
        { ...runKeyOf({ organizationId: unit.organizationId, run }), eventType: 'hello_tapped' },
      ]);
      await this.countRunDay({ unit, run, counts: { links_tapped: 1 } });
    }
    await this.dependencies.countService.increment({
      scope: unit.scope,
      increment: {
        organizationId: unit.organizationId,
        automationId: automation.id,
        automationRunId: run.id,
        counter: isTap ? 'taps' : 'typed_answers',
        versionKey: `hello.${versions.hello ?? 1}`,
      },
    });
    if (isSheMessagedFirst(run.trigger_type as AutomationTriggerType)) {
      // Her tap or message before it goes cancels the nudge (plan §5.6, `answered`).
      await unit.port.cancelWaitingMessages({
        databaseHandle: unit.databaseHandle,
        organizationId: unit.organizationId,
        by: 'run',
        id: run.id,
        reason: 'answered',
      });
    }
    await this.updateCommentLog({
      unit,
      run,
      changes: {
        opening_dm_status: 'done',
        button_clicked_at: earlyTapAt ?? unit.now,
        waiting_for: null,
      },
    });
    await this.proceed({ unit, run, automation, from: 'follow' });
  }

  /** An email or phone answer (plan §14): saved → on; wrong → asked again up to 3 times in all. */
  private async takeQuestionAnswer({
    unit,
    run,
    automation,
    input,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    automation: AutomationRow;
    input: AutomationDirectMessageInput;
  }): Promise<AutomationRunHandlingResult> {
    const part = run.waiting_for === 'email' ? 'email' : 'phone';
    const nextStage = part === 'email' ? 'phone' : 'messages';
    const question = questionStepOf({
      steps: automation.steps,
      part,
      entitlement: unit.entitlement,
    });
    if (question === null) {
      // The step is off or the plan lost its PRO switch: the run moves on (AU26).
      await this.proceed({ unit, run, automation, from: nextStage });
      return handlingResult({ outcome: 'run_continued', runPublicIds: [run.public_id] });
    }
    const { answer, saved } = await this.saveQuestionAnswer({ unit, part, input });
    if (saved === null) return ignoredResult('contact_deleted');
    if (saved.outcome === 'invalid') {
      const versions = run.version_numbers;
      // `asks` counts the first question too: it plus at most 3 asks again (AC-19.5, R54).
      const asks = (part === 'email' ? versions.email_asks : versions.phone_asks) ?? 1;
      if (asks <= AUTOMATION_RUN_ASK_MAX_COUNT) {
        await this.askQuestion({ unit, run, automation, part });
      }
      return handlingResult({ outcome: 'answer_invalid', runPublicIds: [run.public_id] });
    }
    await this.recordAcceptedAnswer({ unit, run, part, answer: answer ?? '' });
    await this.proceed({ unit, run, automation, from: nextStage });
    return handlingResult({ outcome: 'run_continued', runPublicIds: [run.public_id] });
  }

  /** Picks the email or phone out of her message and saves it on her contact (plan §14). */
  private async saveQuestionAnswer({
    unit,
    part,
    input,
  }: {
    unit: AutomationRunUnit;
    part: 'email' | 'phone';
    input: AutomationDirectMessageInput;
  }): Promise<{ answer: string | null; saved: ContactCollectedValueResult | null }> {
    const answer =
      part === 'email'
        ? pickEmailAnswer({
            quickReplyPayload: input.quickReplyPayload,
            attachmentEmail: input.attachmentEmail,
            text: input.text,
          })
        : pickPhoneAnswer({ quickReplyPayload: input.quickReplyPayload, text: input.text });
    if (answer === null) return { answer, saved: { outcome: 'invalid' } };
    const target = {
      databaseHandle: unit.databaseHandle,
      organizationId: unit.organizationId,
      contactId: unit.contact.id,
      collectedAt: unit.now,
    };
    const saved =
      part === 'email'
        ? await this.dependencies.contactService.recordContactEmail({ ...target, email: answer })
        : await this.dependencies.contactService.recordContactPhone({ ...target, phone: answer });
    return { answer, saved };
  }

  /** A saved answer's side of the run: the grouped note, the run event, the day count, the log. */
  private async recordAcceptedAnswer({
    unit,
    run,
    part,
    answer,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    part: 'email' | 'phone';
    answer: string;
  }): Promise<void> {
    // The grouped "new contact details" note (UN13): one per account and hour, after this commit.
    await this.dependencies.contactService.noteContactDetailsLeft({
      databaseHandle: unit.databaseHandle,
      scope: unit.scope,
      organizationId: unit.organizationId,
      channelAccountId: unit.channelAccountId,
      at: unit.now,
    });
    await unit.runEvents.insertMany([
      {
        ...runKeyOf({ organizationId: unit.organizationId, run }),
        eventType: part === 'email' ? 'email_received' : 'phone_received',
      },
    ]);
    await this.countRunDay({
      unit,
      run,
      counts: part === 'email' ? { emails_collected: 1 } : { phones_collected: 1 },
    });
    await this.updateCommentLog({
      unit,
      run,
      changes:
        part === 'email'
          ? { email_status: 'done', email_at: unit.now, email_received: answer, waiting_for: null }
          : { phone_status: 'done', phone_at: unit.now, phone_received: answer, waiting_for: null },
    });
  }

  // ── Starting a run ───────────────────────────────────────────────────────────────────────

  /** A non-comment start: the gates of a message or tap start, then the run (plan §4.3). */
  private async startFromMatch({
    unit,
    match,
    eventId,
    targets,
    isRestart = false,
    versionExtras = {},
  }: {
    unit: AutomationRunEventUnit;
    match: AutomationMatch<AutomationRow>;
    eventId: string;
    targets: {
      mediaId?: string | null;
      commentId?: string | null;
      storyId?: string | null;
      adId?: string | null;
      refCode?: string | null;
      tag?: string | null;
    };
    isRestart?: boolean;
    versionExtras?: AutomationRunVersionNumbers;
  }): Promise<AutomationRunHandlingResult> {
    const automationId = match.automation.id;
    if (unit.contact.automations_off_at !== null) {
      return this.ignoredStart({ unit, automationId, reason: 'contact_excluded' });
    }
    if (unit.contact.opted_out_at !== null) {
      if (!isRestart) return this.ignoredStart({ unit, automationId, reason: 'opted_out' });
      await this.dependencies.contactService.clearContactOptOut({
        databaseHandle: unit.databaseHandle,
        organizationId: unit.organizationId,
        contactId: unit.contact.id,
      });
    }
    const started = await this.startRun({
      unit,
      match,
      eventId,
      targets: { ...targets, cameInRef: targets.refCode ?? targets.adId ?? null },
      isReplaceAllowed: false,
      versionExtras,
    });
    if (started.kind === 'held') {
      return this.ignoredStart({ unit, automationId, reason: started.reason });
    }
    if (started.kind === 'gone') {
      return this.ignoredStart({ unit, automationId, reason: 'automation_not_live' });
    }
    return handlingResult({ outcome: 'run_started', runPublicIds: [started.run.public_id] });
  }

  /**
   * Starts a run (AU22–AU27): the automation locked live, the once key, the open key (the replace
   * rule for an allowed comment, P35), the run with its versions, its key, its event, the count, her
   * first run, `last_triggered_at`; then `beforeFirstStep` (the comment logs) and its first step.
   */
  private async startRun({
    unit,
    match,
    eventId,
    targets,
    isReplaceAllowed,
    versionExtras = {},
    beforeFirstStep,
  }: {
    unit: AutomationRunEventUnit;
    match: AutomationMatch<AutomationRow>;
    eventId: string;
    targets: {
      mediaId?: string | null;
      commentId?: string | null;
      storyId?: string | null;
      adId?: string | null;
      tag?: string | null;
      cameInRef?: string | null;
    };
    isReplaceAllowed: boolean;
    versionExtras?: AutomationRunVersionNumbers;
    beforeFirstStep?: (run: AutomationRunRow) => Promise<void>;
  }): Promise<
    | { kind: 'started'; run: AutomationRunRow; isReplacement: boolean }
    | { kind: 'held'; reason: AutomationRunIgnoredReason }
    | { kind: 'gone' }
  > {
    const { organizationId } = unit;
    const automation = await unit.automations.lockLiveForRunStart({
      organizationId,
      automationId: match.automation.id,
    });
    if (automation === null) return { kind: 'gone' };
    const onceKey = buildOnceKey({
      triggerType: match.triggerType,
      isOncePerPersonPerPost: unit.account.is_once_per_person_per_post_enabled,
      defaultReplyMode: automation.default_reply_mode,
      day: organizationDayOf({ at: unit.event.occurredAt, timeZone: unit.account.time_zone }),
      eventId,
      mediaId: targets.mediaId ?? null,
      storyId: targets.storyId ?? null,
      adId: targets.adId ?? null,
      tag: targets.tag ?? null,
    });
    const onceReason = onceReasonOf(match.triggerType);
    if (
      await unit.runs.hasDirectMessageForOnceKey({
        organizationId,
        automationId: automation.id,
        contactId: unit.contact.id,
        onceKey,
      })
    ) {
      return { kind: 'held', reason: onceReason };
    }
    const opening = await this.takeOpenKey({
      unit,
      automation,
      onceKey,
      onceReason,
      isReplaceAllowed,
    });
    if (opening.kind === 'held') return opening;
    const isReplacement = opening.isReplacement;
    const versionNumbers = this.pickVersions({ unit, automation, versionExtras });
    const run = await unit.runs.insert({
      organizationId,
      automationId: automation.id,
      contactId: unit.contact.id,
      triggerType: match.triggerType,
      triggerMediaId: targets.mediaId ?? null,
      triggerCommentId: targets.commentId ?? null,
      triggerStoryId: targets.storyId ?? null,
      triggerOccurredAt: unit.event.occurredAt,
      onceKey,
      versionNumbers,
      lastEventKey: unit.event.eventKey,
    });
    const isKeyTaken = await unit.openKeys.insert({
      organizationId,
      automationId: automation.id,
      contactId: unit.contact.id,
      runId: run.id,
      runStartedAt: run.started_at,
    });
    if (!isKeyTaken) {
      // Another start of the same pair committed its key first (AU37): this one never existed.
      await unit.runs.deleteJustInserted(runKeyOf({ organizationId, run }));
      return { kind: 'held', reason: 'run_in_progress' };
    }
    await unit.runEvents.insertMany([
      { ...runKeyOf({ organizationId, run }), eventType: 'status_changed', status: 'running' },
    ]);
    await this.dependencies.countService.increment({
      scope: unit.scope,
      increment: {
        organizationId,
        automationId: automation.id,
        automationRunId: run.id,
        counter: 'runs_started',
        versionKey: versionNumbers.hello === undefined ? null : `hello.${versionNumbers.hello}`,
      },
    });
    await this.dependencies.contactService.recordContactFirstRun({
      databaseHandle: unit.databaseHandle,
      organizationId,
      contactId: unit.contact.id,
      automationId: automation.id,
      cameInVia: match.triggerType,
      cameInRef: targets.cameInRef ?? null,
    });
    await unit.automations.markRunStarted({ organizationId, automationId: automation.id });
    await this.countOutcome({ unit, automationId: automation.id, outcome: 'triggered' });
    await beforeFirstStep?.(run);
    await this.proceed({ unit, run, automation, from: 'hello' });
    return { kind: 'started', run, isReplacement };
  }

  /**
   * The open key of the automation and person before a start (AU23, AU37, P35): none → the start may
   * go; her open run under the same once key → the once rule's name (`onceReason`, AR4); another
   * start while it is open →
   * `run_in_progress`, or for an allowed comment the open run is replaced (`replaced`, its waiting
   * messages skipped) and its key deleted, in this commit.
   */
  private async takeOpenKey({
    unit,
    automation,
    onceKey,
    onceReason,
    isReplaceAllowed,
  }: {
    unit: AutomationRunEventUnit;
    automation: AutomationRow;
    onceKey: string;
    /** The once rule's name of this start ({@link onceReasonOf}). */
    onceReason: AutomationRunIgnoredReason;
    isReplaceAllowed: boolean;
  }): Promise<
    { kind: 'free'; isReplacement: boolean } | { kind: 'held'; reason: AutomationRunIgnoredReason }
  > {
    const { organizationId } = unit;
    const openKey = await unit.openKeys.lockForAutomationAndContact({
      organizationId,
      automationId: automation.id,
      contactId: unit.contact.id,
    });
    if (openKey === null) return { kind: 'free', isReplacement: false };
    const openRun = await unit.runs.lockByKey({
      organizationId,
      runId: openKey.automation_run_id,
      runStartedAt: openKey.automation_run_started_at,
    });
    if (openRun !== null && openRun.once_key === onceKey) {
      return { kind: 'held', reason: onceReason };
    }
    if (!isReplaceAllowed) return { kind: 'held', reason: 'run_in_progress' };
    if (openRun !== null && (openRun.status === 'running' || openRun.status === 'waiting')) {
      await this.endRun({
        unit,
        selection: { kind: 'run', run: openRun },
        end: { status: 'cancelled', reason: 'replaced' },
      });
      await unit.port.skipWaitingMessages({
        databaseHandle: unit.databaseHandle,
        organizationId,
        by: 'run',
        id: openRun.id,
        reason: 'replaced',
      });
    } else {
      await unit.openKeys.deleteForRuns({
        organizationId,
        runs: [{ id: openKey.automation_run_id, started_at: openKey.automation_run_started_at }],
      });
    }
    return { kind: 'free', isReplacement: true };
  }

  /** The hello, follow and list-message versions of a new run, at random (PRO only beyond 1 — AU27, AM7). */
  private pickVersions({
    unit,
    automation,
    versionExtras,
  }: {
    unit: AutomationRunUnit;
    automation: AutomationRow;
    versionExtras: AutomationRunVersionNumbers;
  }): AutomationRunVersionNumbers {
    const versionNumbers: AutomationRunVersionNumbers = { ...versionExtras };
    const hello = helloStepOf(automation.steps);
    if (hello !== null) {
      versionNumbers.hello = pickVersionNumber({
        count: hello.versions.length,
        entitlement: unit.entitlement,
        drawInteger: this.drawInteger,
      });
    }
    const follow = followStepOf(automation.steps);
    if (follow !== null) {
      versionNumbers.follow = pickVersionNumber({
        count: follow.versions.length,
        entitlement: unit.entitlement,
        drawInteger: this.drawInteger,
      });
    }
    // One draw per list message with two or more versions (feat-automation-messages AM7, M-D6),
    // keyed by its message number; the pick is stored only, never counted per version (M-D15).
    const messages: Record<string, number> = {};
    messagesOf(automation.steps).forEach((message, index) => {
      const count = messageVersionCount(message);
      if (count < 2) return;
      messages[String(index + 1)] = pickVersionNumber({
        count,
        entitlement: unit.entitlement,
        drawInteger: this.drawInteger,
      });
    });
    if (Object.keys(messages).length > 0) versionNumbers.messages = messages;
    return versionNumbers;
  }

  // ── Steps ────────────────────────────────────────────────────────────────────────────────

  /**
   * Moves a run on from a stage (AU24): the first step that is on and needed saves its waiting message
   * and the run stays `running` at it; with nothing left, the tags and `completed`.
   */
  private async proceed({
    unit,
    run,
    automation,
    from,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    automation: AutomationRow;
    from: 'hello' | 'follow' | 'email' | 'phone' | 'messages';
  }): Promise<void> {
    const stages = ['hello', 'follow', 'email', 'phone', 'messages'] as const;
    for (const stage of stages.slice(stages.indexOf(from))) {
      if (await this.saveStage({ unit, run, automation, stage })) return;
    }
    await this.completeRun({ unit, run, automation });
  }

  /** One stage of {@link proceed}: saves its waiting message and answers `true`, or `false` when off or not needed. */
  private async saveStage({
    unit,
    run,
    automation,
    stage,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    automation: AutomationRow;
    stage: 'hello' | 'follow' | 'email' | 'phone' | 'messages';
  }): Promise<boolean> {
    const steps = automation.steps;
    const versions = run.version_numbers;
    switch (stage) {
      case 'hello': {
        const hello = helloStepOf(steps);
        if (hello === null) return false;
        await this.saveBlockingMessage({
          unit,
          run,
          automation,
          runStep: 'comment_reply',
          message: {
            step: 'hello',
            versionNumber: versions.hello ?? 1,
            stepPath: `steps.hello.versions.${(versions.hello ?? 1) - 1}`,
            waitMilliseconds: helloWaitMillisecondsOf({ hello, drawInteger: this.drawInteger }),
          },
        });
        return true;
      }
      case 'follow':
        // Meta is asked every run (fix-instagram-automation-test-run AR5, D5): the saved answer
        // can be stale, so it never skips the step.
        if (followStepOf(steps) === null) return false;
        await this.saveFollowCheck({ unit, run, automation });
        return true;
      case 'email':
      case 'phone':
        if (questionStepOf({ steps, part: stage, entitlement: unit.entitlement }) === null)
          return false;
        if ((stage === 'email' ? unit.contact.email : unit.contact.phone) !== null) return false;
        await this.askQuestion({ unit, run, automation, part: stage });
        return true;
      case 'messages':
        return this.saveNextListMessage({ unit, run, automation });
    }
  }

  /** The next message of the list, its wait as `not_before` (D29); `false` when the list is done. */
  private async saveNextListMessage({
    unit,
    run,
    automation,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    automation: AutomationRow;
  }): Promise<boolean> {
    const messageNumber = (run.last_message_number ?? 0) + 1;
    const message = messagesOf(automation.steps)[messageNumber - 1];
    if (message === undefined) return false;
    // The version drawn at the run's start (AM7); a message with one body is always version 1.
    const versionNumber = run.version_numbers.messages?.[String(messageNumber)] ?? 1;
    await this.saveBlockingMessage({
      unit,
      run,
      automation,
      runStep: 'messages',
      message: {
        step: 'messages',
        messageNumber,
        messageKind: message.kind,
        versionNumber,
        stepPath: `steps.messages.${messageNumber - 1}`,
        uploadPublicIds: uploadPublicIdsOf({ message, versionNumber }),
        notBefore:
          message.wait_minutes > 0
            ? new Date(unit.now.getTime() + message.wait_minutes * 60_000)
            : null,
      },
    });
    return true;
  }

  /** The follow check (plan §14.1): a read of her follow, which comes back as a result. */
  private async saveFollowCheck({
    unit,
    run,
    automation,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    automation: AutomationRow;
  }): Promise<void> {
    await this.saveBlockingMessage({
      unit,
      run,
      automation,
      runStep: 'follow_check',
      message: { step: 'follow_check', stepPath: 'steps.follow' },
    });
  }

  /**
   * The follow ask (plan §14.1) saved as the run's blocking message, counted in `version_numbers`
   * `follow_asks` — the number her follow tap is matched against, so a tap that overtakes the ask's
   * send result is told from a tap on an earlier ask (fix-loose-ends R5, P264).
   */
  private async saveFollowAsk({
    unit,
    run,
    automation,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    automation: AutomationRow;
  }): Promise<void> {
    const versions = run.version_numbers;
    const counted =
      (await unit.runs.update({
        ...runKeyOf({ organizationId: unit.organizationId, run }),
        changes: {
          version_numbers: { ...versions, follow_asks: (versions.follow_asks ?? 0) + 1 },
        },
      })) ?? run;
    await this.saveBlockingMessage({
      unit,
      run: counted,
      automation,
      runStep: 'follow_check',
      message: {
        step: 'follow',
        versionNumber: versions.follow ?? 1,
        stepPath: `steps.follow.versions.${(versions.follow ?? 1) - 1}`,
      },
    });
  }

  /** Asks for her email or phone with a wording other than the last (plan §5.8), counting the asks. */
  private async askQuestion({
    unit,
    run,
    automation,
    part,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    automation: AutomationRow;
    part: 'email' | 'phone';
  }): Promise<void> {
    const question = automation.steps[part];
    const versions = run.version_numbers;
    const wordingNumber = pickWordingNumber({
      count: question?.wordings.length ?? 1,
      lastWordingNumber: versions[part] ?? null,
      drawInteger: this.drawInteger,
    });
    const asksKey = part === 'email' ? 'email_asks' : 'phone_asks';
    const updated =
      (await unit.runs.update({
        ...runKeyOf({ organizationId: unit.organizationId, run }),
        changes: {
          version_numbers: {
            ...versions,
            [part]: wordingNumber,
            [asksKey]: (versions[asksKey] ?? 0) + 1,
          },
        },
      })) ?? run;
    await this.saveBlockingMessage({
      unit,
      run: updated,
      automation,
      runStep: part === 'email' ? 'email_collect' : 'phone_collect',
      message: {
        step: part,
        wordingNumber,
        stepPath: `steps.${part}.wordings.${wordingNumber - 1}`,
      },
    });
  }

  /**
   * Saves one step's waiting message through the channel's port (AU35) and keeps the run `running` at
   * that step; a message that can never go (`skipped` at the save) ends the run as its result would.
   */
  private async saveBlockingMessage({
    unit,
    run,
    automation,
    runStep,
    message,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    automation: AutomationRow;
    runStep: AutomationRunStep;
    message: AutomationWaitingMessage;
  }): Promise<void> {
    const isFirstDirectMessage =
      run.direct_message_sent_at === null && message.step !== 'follow_check';
    const saved = await this.saveMessage({
      unit,
      run,
      message: {
        ...message,
        // A comment's first DM answers her comment — the channel picks a private reply or a DM.
        answersEventId:
          isFirstDirectMessage &&
          (isCommentTrigger(run.trigger_type) || run.trigger_type === 'mention')
            ? run.trigger_instagram_comment_id
            : null,
      },
    });
    const moved =
      (await unit.runs.update({
        ...runKeyOf({ organizationId: unit.organizationId, run }),
        changes: {
          status: 'running',
          current_step: runStep,
          waiting_for: null,
          waiting_since_at: null,
          last_step_at: unit.now,
        },
      })) ?? run;
    if (run.status !== 'running') {
      await unit.runEvents.insertMany([
        {
          ...runKeyOf({ organizationId: unit.organizationId, run }),
          eventType: 'status_changed',
          status: 'running',
        },
      ]);
    }
    const logStep = COMMENT_LOG_STEP_OF_RUN_STEP[runStep];
    await this.updateCommentLog({
      unit,
      run,
      changes: {
        overall_status: 'started',
        current_step: logStep.step,
        waiting_for: null,
        [logStep.status]: 'waiting',
      },
    });
    if (saved.status === 'skipped') {
      await this.applyBlockingResult({
        unit,
        run: moved,
        automation,
        step: message.step as AutomationBlockingStep,
        result: 'skipped',
        reason: saved.reason,
      });
    }
  }

  /** One `saveWaitingMessage` call for a run (AU35): content by reference, never text. */
  private saveMessage({
    unit,
    run,
    message,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    message: AutomationWaitingMessage;
  }): Promise<SaveWaitingMessageResult> {
    return unit.port.saveWaitingMessage({
      databaseHandle: unit.databaseHandle,
      organizationId: unit.organizationId,
      channelAccountId: unit.channelAccountId,
      contactId: run.contact_id,
      source: {
        automationId: run.automation_id,
        automationRunId: run.id,
        automationRunStartedAt: run.started_at,
      },
      step: message.step,
      messageNumber: message.messageNumber ?? null,
      versionNumber: message.versionNumber ?? null,
      wordingNumber: message.wordingNumber ?? null,
      messageKind: message.messageKind ?? 'text',
      content: { stepPath: message.stepPath, uploadPublicIds: message.uploadPublicIds ?? [] },
      notBefore: message.notBefore ?? null,
      triggerOccurredAt: run.trigger_occurred_at,
      answersEventId: message.answersEventId ?? null,
      scope: unit.scope,
      answerDelay: answerDelayOf(unit),
      ...((message.waitMilliseconds ?? 0) > 0
        ? { waitMilliseconds: message.waitMilliseconds }
        : {}),
      isExtraDelayAllowed: can({ snapshot: unit.entitlement, key: 'extra_delay' }),
    });
  }

  /** The run's pending step once more after an `unknown` result — only on her next message or tap (AU25). */
  private async sendPendingStepAgain({
    unit,
    run,
    automation,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    automation: AutomationRow;
  }): Promise<void> {
    switch (run.current_step as AutomationRunStep) {
      case 'keyword_match':
      case 'comment_reply':
        await this.proceed({ unit, run, automation, from: 'hello' });
        return;
      case 'follow_check':
        await this.saveFollowAsk({ unit, run, automation });
        return;
      case 'email_collect':
        await this.askQuestion({ unit, run, automation, part: 'email' });
        return;
      case 'phone_collect':
        await this.askQuestion({ unit, run, automation, part: 'phone' });
        return;
      case 'messages':
        await this.proceed({ unit, run, automation, from: 'messages' });
        return;
    }
  }

  /** The tag step (D45) and `completed` (AU24): her tags with the automation as their source. */
  private async completeRun({
    unit,
    run,
    automation,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    automation: AutomationRow;
  }): Promise<void> {
    const tags = tagsOf(automation.steps);
    if (tags.length > 0) {
      const versions = run.version_numbers;
      const isTagStart = run.trigger_type === 'tag_added' || run.trigger_type === 'tag_removed';
      await this.dependencies.contactService.addContactTags({
        databaseHandle: unit.databaseHandle,
        organizationId: unit.organizationId,
        contactId: run.contact_id,
        tags,
        sourceAutomationId: automation.id,
        chainNumber: isTagStart ? (versions.tag_chain ?? 0) + 1 : 0,
      });
    }
    await this.endRun({ unit, selection: { kind: 'run', run }, end: { status: 'completed' } });
  }

  // ── Results (AU35) ───────────────────────────────────────────────────────────────────────

  /**
   * A public reply's or hide's result (fix-instagram-automation-test-run AR1): the comment log's
   * columns for any run that still exists — open, completed, cancelled, failed or expired. It never
   * moves the run. A `sent` hide also marks the run's trigger comment hidden in the channel's comment
   * inbox (AR6), in the same unit; a comment not in the inbox changes nothing.
   */
  private async applyCommentStepResult({
    unit,
    run,
    automation,
    step,
    input,
  }: {
    unit: Pick<AutomationRunRepositories, 'commentLogs' | 'databaseHandle'> & {
      organizationId: number;
    };
    run: AutomationRunRow;
    automation: AutomationRow;
    step: 'public_reply' | 'hide_comment';
    input: ChannelMessageResultInput;
  }): Promise<void> {
    await this.updateCommentLog({
      unit,
      run,
      changes: this.replyLogChanges({
        step,
        result: input.result,
        reason: input.reason,
        at: input.occurredAt,
        text: input.text ?? null,
      }),
    });
    if (step !== 'hide_comment' || input.result !== 'sent') return;
    if (run.trigger_instagram_comment_id === null) return;
    const commentInbox =
      this.dependencies.commentHidePorts?.[automation.channel as ChannelAccountChannel];
    await commentInbox?.recordAutomationHide({
      databaseHandle: unit.databaseHandle,
      organizationId: unit.organizationId,
      channelAccountId: input.channelAccountId,
      commentId: run.trigger_instagram_comment_id,
      hiddenAt: input.occurredAt,
    });
  }

  /**
   * A result for a run that is still open: the nudge or a blocking step. A `running` run takes the
   * result of the step it is held at; a run waiting for `any` after that step came back `unknown`
   * (D17) takes only its late proof — `sent` by Meta's id, the echo or her tap — and moves on as
   * from any `sent` (fix-late-send-proof B1); any other late result still does nothing.
   */
  private async applyResult({
    unit,
    run,
    automation,
    input,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    automation: AutomationRow;
    input: ChannelMessageResultInput;
  }): Promise<void> {
    if (input.step === 'nudge' || input.step === 'broadcast') return;
    const isProvedAfterUnknown =
      run.status === 'waiting' && run.waiting_for === 'any' && input.result === 'sent';
    if (
      (run.status !== 'running' && !isProvedAfterUnknown) ||
      !this.isPendingStep({ run, step: input.step, messageNumber: input.messageNumber })
    ) {
      return;
    }
    await this.applyBlockingResult({
      unit,
      run,
      automation,
      step: input.step,
      result: input.result,
      reason: input.reason,
    });
  }

  /** Whether a result names the step the run is held at (a repeat or a stale result does nothing). */
  private isPendingStep({
    run,
    step,
    messageNumber,
  }: {
    run: AutomationRunRow;
    step: ChannelMessageStep;
    messageNumber: number | null;
  }): boolean {
    switch (step) {
      case 'hello':
        return run.current_step === 'comment_reply';
      case 'follow':
      case 'follow_check':
        return run.current_step === 'follow_check';
      case 'email':
        return run.current_step === 'email_collect';
      case 'phone':
        return run.current_step === 'phone_collect';
      case 'messages':
        return (
          run.current_step === 'messages' && messageNumber === (run.last_message_number ?? 0) + 1
        );
      default:
        return false;
    }
  }

  /**
   * The comment-log columns of a public reply's or hide's result (fix-instagram-automation-test-run
   * AR2, AR3): `sent` writes the time (and a reply's text as it was sent); `skipped` keeps its
   * reason when the step's list has it (`AUTOMATION_PUBLIC_REPLY_SKIP_REASONS` /
   * `AUTOMATION_HIDE_SKIP_REASONS`, `plan_limit` included — D22), an expiry (`expired`,
   * `plan_downgrade`, `reply_too_old`) is `expired`, any other reason is a real failure (`failed`).
   */
  private replyLogChanges({
    step,
    result,
    reason,
    at,
    text = null,
  }: {
    step: 'public_reply' | 'hide_comment';
    result: ChannelMessageResultInput['result'];
    reason: string | null;
    at: Date;
    /** The reply as it was sent — `sent` only; `null` keeps the column. */
    text?: string | null;
  }): AutomationCommentLogChanges {
    const reasons = commentStepSkipReasonsOf(step);
    let status: AutomationCommentLogStepStatus = result;
    let skipReason: string | null = null;
    if (result === 'skipped') {
      if (isExpiryReason(reason) || reason === 'reply_too_old') status = 'expired';
      else if (reason !== null && reasons.includes(reason)) skipReason = reason;
      else status = 'failed';
    }
    if (step === 'hide_comment') {
      return {
        hide_status: status,
        hide_skip_reason: skipReason as AutomationHideSkipReason | null,
        ...(result === 'sent' ? { hidden_at: at } : {}),
      };
    }
    return {
      public_reply_status: status,
      public_reply_skip_reason: skipReason as AutomationPublicReplySkipReason | null,
      ...(result === 'sent' ? { public_reply_at: at } : {}),
      ...(result === 'sent' && text !== null ? { public_reply_text: text } : {}),
    };
  }

  /**
   * A blocking step's result: on, wait, `any`, failed or cancelled (AU24, AU25). A comment's first DM
   * `sent` — at once, or proved late after its `unknown` (fix-late-proof-public-reply B8) — makes the
   * public reply and hide; a later DM never does, and the run has left `any` before a second proof.
   */
  private async applyBlockingResult({
    unit,
    run,
    automation,
    step,
    result,
    reason,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    automation: AutomationRow;
    step: ChannelMessageStep;
    result: ChannelMessageResultInput['result'];
    reason: string | null;
  }): Promise<void> {
    if (step === 'follow_check') {
      await this.applyFollowCheckResult({ unit, run, automation, result, reason });
      return;
    }
    if (step === 'messages' && result === 'skipped' && reason === 'replied') {
      await this.moveOnAfterReplied({ unit, run, automation });
      return;
    }
    if (result === 'failed' || result === 'skipped') {
      await this.endStepFailedOrSkipped({ unit, run, step, result, reason });
      return;
    }
    const isFirstDirectMessage = run.direct_message_sent_at === null;
    // Its first DM came back `unknown` and is now proved `sent` (fix-late-proof-public-reply B8):
    // that `unknown` set `direct_message_sent_at` in the very unit that made the run wait for `any`,
    // so the two times are one — a later DM's `unknown` finds the first DM's earlier time.
    const isFirstDirectMessageProvedLate =
      result === 'sent' &&
      run.status === 'waiting' &&
      run.waiting_for === 'any' &&
      run.direct_message_sent_at !== null &&
      run.direct_message_sent_at.getTime() === run.waiting_since_at?.getTime();
    const moved =
      (await unit.runs.update({
        ...runKeyOf({ organizationId: unit.organizationId, run }),
        changes: {
          ...(isFirstDirectMessage ? { direct_message_sent_at: unit.now } : {}),
          ...(step === 'messages' && result === 'sent'
            ? { last_message_number: (run.last_message_number ?? 0) + 1 }
            : {}),
          last_step_at: unit.now,
        },
      })) ?? run;
    if (result === 'unknown' && !(await this.isInputKeptFor({ unit, run, step }))) {
      // Never sent again by itself: her next message or tap may send it once more (D17, AU25).
      const logStep = COMMENT_LOG_STEP_OF_RUN_STEP[run.current_step as AutomationRunStep];
      await this.waitFor({
        unit,
        run: moved,
        waitingFor: 'any',
        logChanges: { [logStep.status]: 'unknown' },
      });
      return;
    }
    if (
      (isFirstDirectMessage || isFirstDirectMessageProvedLate) &&
      isCommentTrigger(run.trigger_type)
    ) {
      await this.makePublicReplyAndHide({ unit, run: moved, automation });
    }
    await this.moveOnAfterSent({ unit, run: moved, automation, step });
  }

  /**
   * A follow check's result: two tries, both failed = "following" (D12); only "not following" asks.
   * Meta's real answer (`following` / `not_following`) is saved on her contact with the result's
   * time, in this unit (fix-instagram-automation-test-run AR5); a check that could not read the
   * follow saves nothing.
   */
  private async applyFollowCheckResult({
    unit,
    run,
    automation,
    result,
    reason,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    automation: AutomationRow;
    result: ChannelMessageResultInput['result'];
    reason: string | null;
  }): Promise<void> {
    if (result === 'sent' && (reason === 'following' || reason === 'not_following')) {
      await this.dependencies.contactService.recordContactProfile({
        databaseHandle: unit.databaseHandle,
        organizationId: unit.organizationId,
        contactId: unit.contact.id,
        profile: { isFollowingAccount: reason === 'following' },
        checkedAt: unit.now,
      });
    }
    if (result === 'sent' && reason === 'not_following') {
      await this.saveFollowAsk({ unit, run, automation });
      return;
    }
    await this.updateCommentLog({ unit, run, changes: { follow_status: 'done' } });
    // The check sent her nothing: the next step goes at once (plan §30.2 step 13).
    await this.proceed({ unit: { ...unit, answerDelay: 'none' }, run, automation, from: 'email' });
  }

  /**
   * A `no_reply` list message skipped `replied` (feat-automation-messages AS7): not a failure — the
   * run counts that message (`last_message_number` + 1) and goes on to the next, or completes.
   */
  private async moveOnAfterReplied({
    unit,
    run,
    automation,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    automation: AutomationRow;
  }): Promise<void> {
    const moved =
      (await unit.runs.update({
        ...runKeyOf({ organizationId: unit.organizationId, run }),
        changes: {
          last_message_number: (run.last_message_number ?? 0) + 1,
          last_step_at: unit.now,
        },
      })) ?? run;
    await this.proceed({ unit, run: moved, automation, from: 'messages' });
  }

  /** A blocking step `failed` (the run fails) or `skipped` (cancelled with its reason, else failed). */
  private async endStepFailedOrSkipped({
    unit,
    run,
    step,
    result,
    reason,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    step: ChannelMessageStep;
    result: 'failed' | 'skipped';
    reason: string | null;
  }): Promise<void> {
    const logStep = COMMENT_LOG_STEP_OF_RUN_STEP[run.current_step as AutomationRunStep];
    const cancelReason = result === 'skipped' ? cancelReasonOfSkip(reason) : null;
    await this.updateCommentLog({
      unit,
      run,
      changes: {
        [logStep.status]: result === 'skipped' && isExpiryReason(reason) ? 'expired' : result,
        ...(result === 'failed'
          ? {
              failed_step: logStep.step,
              error_type: 'instagram_api',
              error_reason: reason,
              error_message: describeFailure({ step, reason }),
              error_at: unit.now,
            }
          : {}),
      },
    });
    await this.endRun({
      unit,
      selection: { kind: 'run', run },
      end:
        cancelReason === null
          ? {
              status: 'failed',
              errorMessage: describeFailure({ step, reason: `${result}:${reason ?? ''}` }),
            }
          : { status: 'cancelled', reason: cancelReason },
    });
  }

  /** A blocking step `sent`: the hello waits for her tap (a nudge when she messaged first), a question for her answer (or goes on from her kept answer), a list message moves on. */
  private async moveOnAfterSent({
    unit,
    run,
    automation,
    step,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    automation: AutomationRow;
    step: ChannelMessageStep;
  }): Promise<void> {
    switch (step) {
      case 'hello':
        await this.afterHelloSent({ unit, run, automation });
        return;
      case 'follow':
        if (isFollowAskTapped(run.version_numbers)) {
          // Her tap came before this result (P264): the check goes now, once — no wait.
          await this.updateCommentLog({
            unit,
            run,
            changes: { follow_status: 'waiting', follow_at: unit.now },
          });
          await this.saveFollowCheck({ unit, run, automation });
          return;
        }
        await this.waitFor({
          unit,
          run,
          waitingFor: 'follow',
          logChanges: { follow_status: 'waiting', follow_at: unit.now },
        });
        return;
      case 'email':
      case 'phone':
        if (isQuestionAnswerKept({ versions: run.version_numbers, part: step })) {
          // Her answer came before this result (fix-early-question-answer): on now, once — no wait.
          await this.proceed({
            unit,
            run,
            automation,
            from: step === 'email' ? 'phone' : 'messages',
          });
          return;
        }
        await this.waitFor({
          unit,
          run,
          waitingFor: step,
          logChanges: step === 'email' ? { email_status: 'waiting' } : { phone_status: 'waiting' },
        });
        return;
      case 'messages':
        await this.updateCommentLog({
          unit,
          run,
          changes: { messages_status: 'sent', messages_at: unit.now },
        });
        await this.proceed({ unit, run, automation, from: 'messages' });
        return;
      default:
        return;
    }
  }

  /**
   * The hello `sent`: without a "next step" button the run goes on; with her tap already kept
   * (P263) it goes on from that tap; else it waits for her tap.
   */
  private async afterHelloSent({
    unit,
    run,
    automation,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    automation: AutomationRow;
  }): Promise<void> {
    const versions = run.version_numbers;
    const logChanges: AutomationCommentLogChanges = {
      opening_dm_status: 'sent',
      opening_dm_at: unit.now,
    };
    if (!helloHasNextButton({ steps: automation.steps, versionNumber: versions.hello ?? 1 })) {
      await this.updateCommentLog({ unit, run, changes: logChanges });
      await this.proceed({ unit, run, automation, from: 'follow' });
      return;
    }
    // Her tap came before this result (P263): the run takes it now, once — no wait, no nudge.
    const earlyTap = await this.findHelloTap({ unit, run });
    if (earlyTap !== null) {
      await this.updateCommentLog({ unit, run, changes: logChanges });
      await this.takeHelloAnswer({
        unit,
        run,
        automation,
        isTap: true,
        earlyTapAt: earlyTap.created_at,
      });
      return;
    }
    if (
      isSheMessagedFirst(run.trigger_type as AutomationTriggerType) &&
      automation.steps.hello?.nudge === true
    ) {
      await this.saveMessage({
        unit,
        run,
        message: {
          step: 'nudge',
          versionNumber: versions.hello ?? 1,
          stepPath: `steps.hello.versions.${(versions.hello ?? 1) - 1}`,
          notBefore: new Date(unit.now.getTime() + AUTOMATION_RUN_NUDGE_AFTER_MILLISECONDS),
        },
      });
    }
    await this.waitFor({ unit, run, waitingFor: 'opening_message_button', logChanges });
  }

  /**
   * After the first DM of a comment is `sent` (plan §7.2) — at once, or proved late after an `unknown`
   * (fix-late-proof-public-reply B8): the public reply (when on — a duplicate is
   * `skipped`; "Reply like a person" with its PRO switch draws 80 %) and then the hide (when on).
   * A Live comment gets neither.
   */
  private async makePublicReplyAndHide({
    unit,
    run,
    automation,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    automation: AutomationRow;
  }): Promise<void> {
    if (run.trigger_type === 'live_comment' || run.trigger_instagram_comment_id === null) return;
    const commentId = run.trigger_instagram_comment_id;
    const logChanges: AutomationCommentLogChanges = {};
    if (automation.is_public_reply_enabled && automation.public_reply_texts.length > 0) {
      Object.assign(logChanges, await this.makePublicReply({ unit, run, automation, commentId }));
    }
    if (automation.is_hide_comment_after_direct_message_enabled) {
      const saved = await this.saveMessage({
        unit,
        run,
        message: { step: 'hide_comment', stepPath: 'hide_comment', answersEventId: commentId },
      });
      Object.assign(
        logChanges,
        saved.status === 'waiting'
          ? { hide_status: 'waiting' }
          : this.replyLogChanges({
              step: 'hide_comment',
              result: 'skipped',
              reason: saved.reason,
              at: unit.now,
            }),
      );
    }
    await this.updateCommentLog({ unit, run, changes: logChanges });
  }

  /**
   * The public reply of {@link makePublicReplyAndHide}: skipped as a duplicate or by the 80 % draw,
   * else saved as a waiting message (with the automation's waiting-reply count) — the comment log
   * changes it makes.
   */
  private async makePublicReply({
    unit,
    run,
    automation,
    commentId,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    automation: AutomationRow;
    commentId: string;
  }): Promise<AutomationCommentLogChanges> {
    const skipReason = await this.publicReplySkipReason({ unit, run, automation, commentId });
    if (skipReason !== null) {
      return { public_reply_status: 'skipped', public_reply_skip_reason: skipReason };
    }
    const saved = await this.saveMessage({
      unit,
      run,
      message: {
        step: 'public_reply',
        stepPath: 'public_reply_texts',
        answersEventId: commentId,
      },
    });
    if (saved.status !== 'waiting') {
      return this.replyLogChanges({
        step: 'public_reply',
        result: 'skipped',
        reason: saved.reason,
        at: unit.now,
      });
    }
    await this.dependencies.replyStateService.addWaitingReply({
      scope: unit.scope,
      key: { organizationId: unit.organizationId, automationId: automation.id },
      channelAccountId: unit.channelAccountId,
    });
    return { public_reply_status: 'waiting' };
  }

  /**
   * Why the public reply is skipped: `duplicate` when another run's reply to the comment is waiting
   * or sent in the last two months, `random` when "Reply like a person" (with its PRO switch) draws
   * the skip, else `null`.
   */
  private async publicReplySkipReason({
    unit,
    run,
    automation,
    commentId,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    automation: AutomationRow;
    commentId: string;
  }): Promise<AutomationPublicReplySkipReason | null> {
    const logs = await unit.commentLogs.listForComment({
      organizationId: unit.organizationId,
      commentId,
      since: lastTwoMonthsStart(unit.now),
    });
    const isDuplicate = logs.some(
      (log) =>
        log.automation_run_id !== run.id &&
        (log.public_reply_status === 'waiting' || log.public_reply_status === 'sent'),
    );
    if (isDuplicate) return 'duplicate';
    const isLikePerson =
      automation.is_reply_like_person_enabled &&
      can({ snapshot: unit.entitlement, key: 'reply_like_person' });
    if (
      isLikePerson &&
      this.drawInteger(AUTOMATION_PUBLIC_REPLY_CHANCE_SCALE) >=
        AUTOMATION_PUBLIC_REPLY_CHANCE_PERCENT
    ) {
      return 'random';
    }
    return null;
  }

  // ── Run state ────────────────────────────────────────────────────────────────────────────

  /** The run waits for her (status `waiting`), its event and its log. */
  private async waitFor({
    unit,
    run,
    waitingFor,
    logChanges,
  }: {
    unit: AutomationRunUnit;
    run: AutomationRunRow;
    waitingFor: AutomationRunWaitingFor;
    logChanges: AutomationCommentLogChanges;
  }): Promise<void> {
    const key = runKeyOf({ organizationId: unit.organizationId, run });
    await unit.runs.update({
      ...key,
      changes: {
        status: 'waiting',
        waiting_for: waitingFor,
        waiting_since_at: unit.now,
        last_step_at: unit.now,
      },
    });
    if (run.status !== 'waiting') {
      await unit.runEvents.insertMany([{ ...key, eventType: 'status_changed', status: 'waiting' }]);
    }
    await this.updateCommentLog({
      unit,
      run,
      changes: { ...logChanges, overall_status: 'waiting', waiting_for: waitingFor },
    });
  }

  /**
   * The one end of a run (AU21; fix-dm-engine-hardening AU1, F31): the only place a run's ended
   * status is written. One locked run, or a bulk selection, in the caller's commit: the status, the
   * `status_changed` events, the comment logs, the open keys deleted (AU37) and the end hook.
   *
   * @remarks
   * Algorithm: one run → its status (with its time, reason or error), its event, its open key, the
   * end hook when her chat may still take a broadcast (completed, or cancelled by her wait, its
   * expiry or the automation's delete), its log, a log line. A bulk selection → one guarded
   * statement, then the keys, events and logs of the runs it ended, and — with
   * `SCALED_SWEEPS_ENABLED` — the end hook once per contact for the hook's reasons (before R13 the
   * bulk path never fired it). Lock order is the caller's: her contact, then the automations, then
   * the runs (D47); the automation delete holds its automation `FOR UPDATE` instead. Answers the runs
   * it ended.
   */
  private async endRun({
    unit,
    selection,
    end,
  }: {
    unit: AutomationRunEndUnit;
    selection: AutomationRunEndSelection;
    end: AutomationRunEnd;
  }): Promise<AutomationEndedRun[]> {
    if (selection.kind === 'run') {
      await this.endOneRun({ unit, run: selection.run, end });
      return [
        {
          id: selection.run.id,
          started_at: selection.run.started_at,
          automation_id: selection.run.automation_id,
          contact_id: selection.run.contact_id,
        },
      ];
    }
    if (end.status !== 'cancelled')
      throw new Error('automation run: a bulk end is always a cancel');
    const organizationId = unit.organizationId;
    let ended: AutomationEndedRun[];
    switch (selection.kind) {
      case 'automation':
        ended = await unit.runs.cancelOpenRunsOfAutomation({
          organizationId,
          automationId: selection.automationId,
        });
        break;
      case 'contact':
        ended = await unit.runs.cancelOpenRunsOfContact({
          organizationId,
          contactId: selection.contactId,
          reason: selection.reason,
        });
        break;
      default:
        ended = await unit.runs.cancelExpiredWaitingRuns({
          organizationId,
          runIds: selection.runIds,
          waitingSinceBefore: selection.waitingSinceBefore,
        });
    }
    await this.recordEndedRuns({ unit, ended, end });
    if (env.SCALED_SWEEPS_ENABLED && RUN_END_HOOK_CANCEL_REASONS.has(end.reason)) {
      await this.runEndHookOfEndedRuns({ unit, ended });
    }
    return ended;
  }

  /** One locked run's end ({@link endRun}): status, event, key, hook, log, log line. */
  private async endOneRun({
    unit,
    run,
    end,
  }: {
    unit: AutomationRunEndUnit;
    run: AutomationRunRow;
    end: AutomationRunEnd;
  }): Promise<void> {
    const key = runKeyOf({ organizationId: unit.organizationId, run });
    const changes: AutomationRunChanges = {
      status: end.status,
      waiting_for: null,
      waiting_since_at: null,
      last_step_at: unit.now,
      ...(end.status === 'completed' ? { completed_at: unit.now } : {}),
      ...(end.status === 'failed' ? { failed_at: unit.now, error_message: end.errorMessage } : {}),
      ...(end.status === 'cancelled' ? { cancelled_at: unit.now, cancel_reason: end.reason } : {}),
    };
    await unit.runs.writeEnd({ ...key, changes });
    await unit.runEvents.insertMany([{ ...key, eventType: 'status_changed', status: end.status }]);
    await unit.openKeys.deleteForRuns({
      organizationId: unit.organizationId,
      runs: [{ id: run.id, started_at: run.started_at }],
    });
    const isChatStillHers =
      end.status === 'completed' ||
      (end.status === 'cancelled' && RUN_END_HOOK_CANCEL_REASONS.has(end.reason));
    if (isChatStillHers && unit.databaseHandle !== undefined) {
      const channelAccountId =
        unit.channelAccountId ??
        (
          await unit.automations.findByIdIncludingDeleted({
            organizationId: unit.organizationId,
            automationId: run.automation_id,
          })
        )?.channel_account_id;
      if (channelAccountId !== undefined) {
        await this.dependencies.runEndedHook?.({
          databaseHandle: unit.databaseHandle,
          scope: unit.scope,
          organizationId: unit.organizationId,
          channelAccountId,
          contactId: run.contact_id,
        });
      }
    }
    await this.updateCommentLog({
      unit,
      run,
      // fix-comment-log-run-cancel R2: a cancel ends a waiting reply and hide as the bulk end does.
      changes:
        end.status === 'cancelled'
          ? cancelledCommentLogChanges(waitingStepEndsOfCancel(end.reason))
          : {
              overall_status: end.status,
              waiting_for: null,
              ...(end.status === 'failed' ? { error_at: unit.now } : {}),
            },
    });
    logger.info(
      {
        organizationPublicId: unit.scope?.organizationPublicId ?? null,
        runPublicId: run.public_id,
        status: end.status,
        cancelReason: end.status === 'cancelled' ? end.reason : null,
      },
      'app.automation_run.ended',
    );
  }

  /**
   * The end hook of a bulk end (fix-dm-engine-hardening AU1, F31): once per contact and account of
   * the ended runs, on the unit's handle — none without one.
   */
  private async runEndHookOfEndedRuns({
    unit,
    ended,
  }: {
    unit: AutomationRunEndUnit;
    ended: readonly AutomationEndedRun[];
  }): Promise<void> {
    const hook = this.dependencies.runEndedHook;
    if (unit.databaseHandle === undefined || hook === undefined || ended.length === 0) return;
    const { databaseHandle, scope } = unit;
    const accountOfAutomation = new Map<number, number | null>();
    const told = new Set<string>();
    for (const run of ended) {
      if (!accountOfAutomation.has(run.automation_id)) {
        const automation = await unit.automations.findByIdIncludingDeleted({
          organizationId: unit.organizationId,
          automationId: run.automation_id,
        });
        accountOfAutomation.set(run.automation_id, automation?.channel_account_id ?? null);
      }
      const channelAccountId = accountOfAutomation.get(run.automation_id) ?? null;
      const contactKey = `${channelAccountId}:${run.contact_id}`;
      if (channelAccountId === null || told.has(contactKey)) continue;
      told.add(contactKey);
      await hook({
        databaseHandle,
        scope,
        organizationId: unit.organizationId,
        channelAccountId,
        contactId: run.contact_id,
      });
    }
  }

  /** Writes a comment run's log changes (a comment way only); nothing to write is a no-op. */
  private async updateCommentLog({
    unit,
    run,
    changes,
  }: {
    unit: Pick<AutomationRunUnit, 'commentLogs' | 'organizationId'>;
    run: AutomationRunRow;
    changes: AutomationCommentLogChanges;
  }): Promise<void> {
    if (!isCommentTrigger(run.trigger_type) || Object.keys(changes).length === 0) return;
    await unit.commentLogs.updateForRun({
      ...runKeyOf({ organizationId: unit.organizationId, run }),
      changes,
    });
  }

  /**
   * Cancels her open runs with a reason (erase or pause): the lock order, then the cancel. Its
   * reasons never fire the end hook, so its unit carries no hook handle (the repositories are
   * already bound to the caller's handle).
   */
  private async cancelOpenRunsOfContact({
    repositories,
    organizationId,
    contactId,
    reason,
  }: {
    repositories: Omit<AutomationRunRepositories, 'databaseHandle'>;
    organizationId: number;
    contactId: number;
    reason: 'contact_deleted' | 'contact_excluded' | 'opted_out';
  }): Promise<void> {
    await repositories.automations.lockForRunChanges({
      organizationId,
      automationIds: await repositories.openKeys.listAutomationIdsOfContact({
        organizationId,
        contactId,
      }),
    });
    await this.endRun({
      unit: { ...repositories, organizationId, now: new Date() },
      selection: { kind: 'contact', contactId, reason },
      end: { status: 'cancelled', reason },
    });
  }

  /**
   * The keys, `status_changed` events and logs of runs a bulk statement just ended (every bulk end
   * is a cancel); a comment step still waiting ends by the cancel's reason (fix-comment-log-run-cancel R1).
   */
  private async recordEndedRuns({
    unit,
    ended,
    end,
  }: {
    unit: Pick<AutomationRunEndUnit, 'runEvents' | 'commentLogs' | 'openKeys' | 'organizationId'>;
    ended: readonly AutomationEndedRun[];
    end: Extract<AutomationRunEnd, { status: 'cancelled' }>;
  }): Promise<void> {
    if (ended.length === 0) return;
    const organizationId = unit.organizationId;
    await unit.openKeys.deleteForRuns({ organizationId, runs: ended });
    const events: AutomationRunEventValues[] = ended.map((run) => ({
      organizationId,
      runId: run.id,
      runStartedAt: run.started_at,
      eventType: 'status_changed',
      status: 'cancelled',
    }));
    await unit.runEvents.insertMany(events);
    await unit.commentLogs.markRunsCancelled({
      organizationId,
      runIds: ended.map((run) => run.id),
      waitingStepEnds: waitingStepEndsOfCancel(end.reason),
    });
  }
}

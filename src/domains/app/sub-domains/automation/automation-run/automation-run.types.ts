import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type { ContactRow } from '@/domains/app/sub-domains/contact/contact.repository.js';
import type { AutomationRunIgnoredReason } from './automation-run.constants.js';

/**
 * A run's `version_numbers` (AU21, AU27 — the plan's `version_nos`): the hello and follow-ask
 * versions picked at the start, the email and phone wording last sent, how many times each was asked
 * (`ASK_AGAIN_MAX`), the follow ask's count and the ask her tap answered (an early follow tap,
 * P264), and — for a run a tag started — its tag chain number (D45).
 */
export interface AutomationRunVersionNumbers {
  hello?: number;
  follow?: number;
  email?: number;
  phone?: number;
  email_asks?: number;
  phone_asks?: number;
  /** How many times the follow ask was saved (fix-loose-ends R5, P264). */
  follow_asks?: number;
  /** The `follow_asks` value her last follow tap answered — equal when the ask now out is tapped. */
  follow_tapped_ask?: number;
  /**
   * The `email_asks` value her early email answered — equal when the ask now out was answered before
   * its send result (fix-early-question-answer).
   */
  email_answered_ask?: number;
  /** The `phone_asks` value her early phone answered (as `email_answered_ask`). */
  phone_answered_ask?: number;
  /** The chain number of the tag event that started the run (3.B), so its own tags go one further. */
  tag_chain?: number;
  /**
   * The version drawn for each list message with two or more versions, by its message number
   * (`{ "2": 3 }` — feat-automation-messages AM7); a message not listed sends version 1.
   */
  messages?: Record<string, number>;
}

/**
 * The event a run-engine call handles (4.B.10, the inbound seam): its key (unique per account), its
 * own id (the "every time" once key, D65), the channel's own time and the last-attempt flag.
 */
export interface AutomationRunEvent {
  /** The stored event's key (`comment:<id>`, `message:<mid>`, `postback:<…>`). */
  eventKey: string;
  /** The event's own id as the channel sent it — the comment id, the message id, … (D65). */
  eventId: string;
  /** The event's own time — the 7-day clock (D9). */
  occurredAt: Date;
  /** `true` on the event's last processing attempt (kept for the intake's log lines). */
  isLastAttempt: boolean;
  /** The processing job's id, carried to log lines. */
  requestId?: string | undefined;
}

/**
 * What every run-engine entry point takes (4.B.10): the job's organization scope (relayed by the
 * channel's intake, never minted here), the event's channel account, the contact intake recorded,
 * and the event — channel-neutral inputs only (AU34).
 */
export interface AutomationRunTriggerInput {
  /** The job's organization scope, minted by the intake's worker and relayed here. */
  scope: OrganizationPrincipalDatabaseScope;
  /** `cha_…` — every match is limited to this account's automations. */
  channelAccountPublicId: string;
  /** The contact of the event (sub-domain 3's row). */
  contact: ContactRow;
  event: AutomationRunEvent;
}

/** The comment kinds `startCommentRun` takes (normalized — 4.B.10). */
export type AutomationCommentKind = 'comment' | 'live_comment' | 'ad_comment';

/** Input of `startCommentRun` — a comment, a Live comment or an ad comment (AU22, AU23, AU28). */
export interface AutomationCommentRunInput extends AutomationRunTriggerInput {
  kind: AutomationCommentKind;
  commentId: string;
  mediaId: string;
  /** The ad the commented post belongs to (`media.ad_id`), when it is an ad. */
  adId?: string | null;
  /** The comment this one replies under (`parent_id`, D64); `null` for a top-level comment. */
  parentCommentId?: string | null;
  /** The connected account's own comment (P24) — never starts anything. */
  isOwnComment?: boolean;
  /** When the commented post was published — the `between` scope (AU8). */
  mediaPublishedAt?: Date | null;
  /**
   * A boosted post's own id on its ad's comment (`media.original_media_id`, feat-automation-triggers
   * AT8, T-D10) — the post's comment automations answer it too; `null` or absent otherwise.
   */
  originalMediaId?: string | null;
  /** That post's stored publish time — `between` and `from_post` on it; `null` when not stored. */
  originalMediaPublishedAt?: Date | null;
  /** The comment's text (`null` when the channel sent none). */
  text: string | null;
  /** The commenter's username, when the event carried one. */
  commenterUsername: string | null;
}

/** The message kinds `handleDirectMessage` takes (normalized — 4.B.10). */
export type AutomationMessageEventKind =
  | 'message'
  | 'story_reply'
  | 'story_mention'
  | 'shared_post';

/** Input of `handleDirectMessage` — a DM, a story reply or mention, a shared post (plan §4.3). */
export interface AutomationDirectMessageInput extends AutomationRunTriggerInput {
  kind: AutomationMessageEventKind;
  /** The typed text (`null` for an attachment-only message). */
  text: string | null;
  /** `message.quick_reply.payload` — the email or phone the channel's own quick reply sent. */
  quickReplyPayload: string | null;
  /** An attachment's email (D18). */
  attachmentEmail: string | null;
  /** The story replied to or mentioned in. */
  storyId?: string | null;
  /**
   * The replied-to story's publish time from its stored row (feat-automation-triggers AT5): a
   * story-reply automation's `between` compares it; `null` or absent — not stored, never matches.
   */
  storyPublishedAt?: Date | null;
  /** The shared post. */
  sharedMediaId?: string | null;
  /** A plain message sharing a story (`story` / `ig_story`) — story repost first (AT10, T-D21). */
  isStoryShare?: boolean;
  /** Her first ever DM to the account (`first_message_at` was empty — plan §4.3 rule 3). */
  isFirstMessage?: boolean;
  /** The owner typed to her by hand in the last 6 hours — "no other automation answered" waits. */
  isOwnerChatting?: boolean;
}

/** The tap kinds `handleButtonClick` takes (normalized — 4.B.10). */
export type AutomationTapKind =
  | 'postback'
  | 'starter_question'
  | 'ref_link'
  | 'ad_message'
  | 'broadcast_tap';

/** Input of `handleButtonClick` — a tap on our button, a starter question, an ig.me link, an ad. */
export interface AutomationButtonClickInput extends AutomationRunTriggerInput {
  kind?: AutomationTapKind;
  /**
   * `aut_…` from a postback payload; for `broadcast_tap`, the automation a broadcast button's
   * "start automation" names (§ 7.A.10).
   */
  automationPublicId?: string | null;
  /** `run_…` from a postback payload. */
  runPublicId?: string | null;
  /** The starter question's text (`starter_question`). */
  starterQuestion?: string | null;
  /** The link's `ref` (`ref_link`). */
  refCode?: string | null;
  /** The ad's id (`ad_message`). */
  adId?: string | null;
  /**
   * The message an ig.me link or an ad's referral rode on (`ref_link`, `ad_message`) — her first
   * DM's text, quick reply and email, with the two message flags; when no automation takes the
   * referral it goes on as a message (`handleDirectMessage`'s match). `null` / absent — the
   * referral carried no message.
   */
  carriedMessage?: Pick<
    AutomationDirectMessageInput,
    'text' | 'quickReplyPayload' | 'attachmentEmail' | 'isFirstMessage' | 'isOwnerChatting'
  > | null;
}

/** Input of `startTagRun` — a tag added to or removed from her (3.B's tag event). */
export interface AutomationTagRunInput extends AutomationRunTriggerInput {
  change: 'added' | 'removed';
  tag: string;
  /** `app.contact_tag_events.id` — the once key (`tag:<tag>:<event id>`). */
  tagEventId: number;
  /** The event's chain number (3.B, D45). */
  chainNumber: number;
  /** The automation whose tag step made it — it never starts itself. */
  sourceAutomationId: number | null;
}

/**
 * Input of `startMentionRun` — an @mention of the account in another account's caption or comment,
 * as stored (feat-instagram-engage IM3, IM4). `event.eventId` is the mention's `igmn_` id — the once
 * key `mention:<igmn_…>`.
 */
export interface AutomationMentionRunInput extends AutomationRunTriggerInput {
  source: 'caption' | 'comment';
  /** Meta's id of the media the mention is on (the other account's). */
  mediaId: string;
  /** Meta's id of the comment — a `comment` mention only; the first DM answers it privately. */
  commentId: string | null;
}

/**
 * What one entry point did, for the intake's event status and logs:
 * - `run_started` — a run started;
 * - `run_continued` — a waiting run took the event (an answer, a tap) and moved on;
 * - `tap_kept` — her hello tap came before the hello's send result: kept on the run, applied once
 *   when the result lands (P263);
 * - `answer_kept` — her email or phone answer came before that question's send result: taken and
 *   kept on the run, the result goes on from it once (fix-early-question-answer);
 * - `run_replaced` — an allowed comment replaced her open run (P35);
 * - `answer_invalid` — an email or phone answer was not valid (asked again, or kept waiting);
 * - `comment_logged` — the chosen automation was held back and logged, no run;
 * - `ignored` — held back (once key, open run, paused, opted out, a tap we do not take, an
 *   automation deleted or turned off before its lock, an erased contact);
 * - `nothing_matched` — no automation of the account matched;
 * - `account_unavailable` — the account is gone or `revoked`, or not the contact's;
 * - `already_handled` — a retried event whose work was already done.
 */
export type AutomationRunHandlingOutcome =
  | 'run_started'
  | 'run_continued'
  | 'tap_kept'
  | 'answer_kept'
  | 'run_replaced'
  | 'answer_invalid'
  | 'comment_logged'
  | 'ignored'
  | 'nothing_matched'
  | 'account_unavailable'
  | 'already_handled';

/** The result of one run-engine entry point (4.B.10). */
export interface AutomationRunHandlingResult {
  outcome: AutomationRunHandlingOutcome;
  /** `run_…` of every run this call started or moved, in order. */
  runPublicIds: string[];
  /** Kept for the intake's contract: the engine no longer calls a channel, so always `null`. */
  failedErrorType: null;
  /**
   * Why the event started or moved no run (fix-instagram-automation-test-run AR4): set on an
   * `ignored` answer and on a comment logged without a run; `null` when a run started or moved, or
   * nothing matched. The intake stores it as the webhook event's `ignored_reason` (WH1).
   */
  ignoredReason: AutomationRunIgnoredReason | null;
}

/** The organization, the internal id and the start month every single-run statement names. */
export interface AutomationRunKey {
  /** `tenancy.organizations.id`. */
  organizationId: number;
  /** `app.automation_runs.id`. */
  runId: number;
  /** `app.automation_runs.started_at` — the run's month part (AU36). */
  runStartedAt: Date;
}

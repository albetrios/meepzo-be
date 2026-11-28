import { MILLISECONDS_PER_MINUTE } from '@/shared/constants/ttl.constants.js';
/**
 * The Instagram conversation's fixed lists and limits (feat-instagram-inbox routes-final § 2, CV1–CV4,
 * 2.A.3): one conversation per contact, its state, who holds it, who sent its newest message.
 */

/** Where a conversation stands (2.A.3): open, waiting on the team or on the contact, or closed. */
export const INSTAGRAM_CONVERSATION_STATES = [
  'open',
  'waiting_on_us',
  'waiting_on_contact',
  'closed',
] as const;

/** One value of {@link INSTAGRAM_CONVERSATION_STATES}. */
export type InstagramConversationState = (typeof INSTAGRAM_CONVERSATION_STATES)[number];

/**
 * Who holds a taken conversation (CV4): a team member, or the Instagram app when an echo our app did not
 * send arrives — either holds every automation DM to that contact on that account.
 */
export const INSTAGRAM_CONVERSATION_TAKEN_BY = ['team_member', 'instagram_app'] as const;

/** One value of {@link INSTAGRAM_CONVERSATION_TAKEN_BY}. */
export type InstagramConversationTakenBy = (typeof INSTAGRAM_CONVERSATION_TAKEN_BY)[number];

/**
 * Who sent a conversation message (I-D14): the contact, an automation, a broadcast, a team member, or
 * someone in the Instagram app — the conversation keeps the newest one's type.
 */
export const INSTAGRAM_CONVERSATION_SENDER_TYPES = [
  'contact',
  'automation',
  'broadcast',
  'team_member',
  'instagram_app',
] as const;

/** One value of {@link INSTAGRAM_CONVERSATION_SENDER_TYPES}. */
export type InstagramConversationSenderType = (typeof INSTAGRAM_CONVERSATION_SENDER_TYPES)[number];

/** The newest message's preview the list shows (2.A.3): at most this many characters. */
export const INSTAGRAM_CONVERSATION_PREVIEW_MAX_CHARACTERS = 200;

/**
 * A taken conversation is released after this many hours with no `team_member` message (CV4, I-D3) —
 * the hand-off's idle release.
 *
 * @remarks
 * Rationale: Meta's 24-hour messaging window; a member who stopped answering hands the contact back to
 * the automations after the same day. Consequences of change: decreasing → automations resume while a
 * member may still answer; increasing → a contact waits longer for automations nobody stopped on
 * purpose. Last reviewed: 2026-11-27.
 */
export const INSTAGRAM_CONVERSATION_IDLE_RELEASE_HOURS = 24;

/** Route 155's `assignee` keywords (2.A.8) — besides a member's `mem_…` id. */
export const INSTAGRAM_CONVERSATION_ASSIGNEE_KEYWORDS = ['me', 'none'] as const;

/** Route 155's `q`: a username of at least this many characters (2.A.8). */
export const INSTAGRAM_CONVERSATION_SEARCH_MIN_CHARACTERS = 2;

/** Route 155's `q`: a username of at most this many characters (2.A.8, Instagram's 30 with room). */
export const INSTAGRAM_CONVERSATION_SEARCH_MAX_CHARACTERS = 64;

/**
 * A conversation's window is "closing" when it is open and ends within this many hours (CV10) —
 * route 155's `is_window_closing` filter and the window-closing notification share it.
 *
 * @remarks
 * Rationale: two hours leaves a member time to answer before Meta's 24-hour window shuts.
 * Consequences of change: decreasing → fewer, later warnings; increasing → more conversations shown
 * as closing. Last reviewed: 2026-11-27.
 */
export const INSTAGRAM_CONVERSATION_WINDOW_CLOSING_HOURS = 2;

/** Route 159's `snoozed_until`: at most this many days ahead (2.A.8). */
export const INSTAGRAM_CONVERSATION_SNOOZE_MAX_DAYS = 30;

/**
 * Route 157's cursor older than this many hours answers `is_full_reload_needed` (CV7) instead of a
 * list.
 *
 * @remarks
 * Rationale: a client away that long reloads the list rather than replaying a day of changes.
 * Consequences of change: decreasing → more full reloads; increasing → longer change pages after an
 * absence. Last reviewed: 2026-11-27.
 */
export const INSTAGRAM_CONVERSATION_CHANGES_MAX_AGE_HOURS = 24;

/** Route 157's page: at most this many changed conversations per poll (the rest on the next poll). */
export const INSTAGRAM_CONVERSATION_CHANGES_PAGE_SIZE = 100;

/** The audit resource of the conversation writes (routes 159–161). */
export const INSTAGRAM_CONVERSATION_AUDIT_RESOURCE_TYPE = 'instagram_conversation';

/**
 * While her conversation is taken, a fast DM's ticket comes back after this long (WC-14, the
 * hand-off hold — ROUTE row R11); the slow and broadcast picks skip her messages instead.
 *
 * @remarks
 * Rationale: a hold lasts until a release or the 24-hour idle release, so a minute's retry would
 * spin; five minutes keeps a released contact's DM close to on time. Consequences of change:
 * decreasing → more refused claims while held; increasing → a released contact waits longer for
 * the automation's answer. Last reviewed: 2026-11-27.
 */
export const INSTAGRAM_CONVERSATION_HOLD_RETRY_MILLISECONDS = 5 * MILLISECONDS_PER_MINUTE;

/**
 * A team reply still `sending` this many minutes after it was saved is settled `failed`
 * (`worker_lost`) by the inbox upkeep (WC-12): the request that sent it ended before saving Meta's
 * answer.
 *
 * @remarks
 * Rationale: the direct send's Meta call times out in seconds, so five minutes is a crash, never a
 * slow answer; an echo of a reply that did reach her still arrives and is matched by Meta's id.
 * Consequences of change: decreasing → a slow send could be marked failed while it goes;
 * increasing → the team sees a spinner longer. Last reviewed: 2026-11-27.
 */
export const INSTAGRAM_TEAM_REPLY_STUCK_MINUTES = 5;

/**
 * How far route 157's `next_since` trails the newest change it returned (the changes poll's settle
 * horizon, feat-instagram-inbox pre-merge review): a write stamps its conversation's `updated_at`
 * with `clock_timestamp()` and commits a moment later, so a cursor that jumped to the newest stamp
 * could pass a change still committing. Rows inside the window come back again on the next poll —
 * a poll merges by id, so a repeat is harmless.
 *
 * @remarks
 * Rationale: the longest wait between a conversation's write and its commit is a later statement
 * of the same unit waiting on a lock — the worker lock timeout's default
 * (`DATABASE_WORKER_LOCK_TIMEOUT_MS`, 30 s; HTTP units stop at `DATABASE_LOCK_TIMEOUT_MS`, 3 s).
 * Consequences of change: decreasing → a change committing later than the window is skipped until a
 * full reload; increasing → each poll repeats more rows. Last reviewed: 2026-11-28.
 */
export const INSTAGRAM_CONVERSATION_CHANGES_SETTLE_SECONDS = 30;

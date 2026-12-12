import { RECORD_SHORT_TEXT_MAX_LENGTH } from '@/shared/constants/record-fields.constants.js';
import { CHANNEL_CAPABILITIES } from '@/domains/app/sub-domains/channel-account/channel-account-capabilities.constants.js';

/**
 * The most tags one contact holds (`chk_contacts_tags`, CT9): past it, a run's new tag is dropped and
 * logged (the run still completes); the owner's route 20 answers `422 contact_tag_limit`.
 */
export const CONTACT_TAGS_MAX_COUNT = 50;

/** The longest tag (CT9, plan:L1029; launch 255) — the tag step names its tags. */
export const CONTACT_TAG_MAX_LENGTH = 50;

/** The longest note the owner writes on a contact (CT5, `chk_contacts_note`; the plan's `_CHARS`, P6). */
export const CONTACT_NOTE_MAX_CHARACTERS = 2000;

/** The longest email a contact stores (CT9, `chk_contacts_email`; the plan's `EMAIL_MAX_LENGTH`). */
export const CONTACT_EMAIL_MAX_LENGTH = 254;

/**
 * The strict email shape `chk_contacts_email` holds (CT9, plan:L2976) — plus addresses accepted (P19).
 * A normalised (lower-case) email must match it.
 */
export const CONTACT_EMAIL_PATTERN = '^[a-z0-9._%+-]+@[a-z0-9.-]+\\.[a-z]{2,}$';

/** The shortest `q` the contact list searches (S6, P97) — a shorter one is a `400`. */
export const CONTACT_SEARCH_MIN_LENGTH = 3;

/** The search's own statement timeout (S6): a `q` page that runs longer is cancelled. */
export const CONTACT_SEARCH_STATEMENT_TIMEOUT_MS = 2000;

/** How many tags one route-20 change adds or removes at most (CT5). */
export const CONTACT_TAG_CHANGE_MAX_COUNT = 20;

/** How many contact ids one bulk action names at most (CT7, P66). */
export const CONTACT_BULK_ACTION_IDS_MAX_COUNT = 500;

/**
 * The most contacts one bulk action reaches; past it `422 contact_bulk_too_many` (CT7) — and the most
 * ids a bulk delete's snapshot (`app.contact_bulk_actions.selected_contact_ids`, feat-audience
 * AU-D34) holds. Mirrors `chk_contact_bulk_actions_selected_contact_ids` (migration
 * `20261209170000_app_contact_bulk_actions_selected_contact_ids.sql`, `cardinality(...) <= 100000`):
 * raising it needs a migration that replaces that CHECK, or every delete selecting more than the old
 * cap fails its insert.
 */
export const CONTACT_BULK_ACTION_MATCH_MAX_COUNT = 100_000;

/** The pieces the bulk tag and pause actions work in, one short commit each (CT7, plan's `TAG_BULK_PIECE`). */
export const CONTACT_BULK_ACTION_PIECE_SIZE = 500;

/** The bulk actions route 21 takes (CT7). */
export const CONTACT_ROUTE_BULK_ACTIONS = [
  'add_tag',
  'remove_tag',
  'pause_automations',
  'resume_automations',
] as const;

/**
 * Every bulk action a row and its jobs may carry: route 21's, plus `rename_tag` — started only by
 * the tag routes (rename, merge), never offered on route 21 (A4 CG6).
 */
export const CONTACT_BULK_ACTIONS = [...CONTACT_ROUTE_BULK_ACTIONS, 'rename_tag'] as const;

/** One of {@link CONTACT_BULK_ACTIONS}. */
export type ContactBulkAction = (typeof CONTACT_BULK_ACTIONS)[number];

/**
 * Every kind a bulk action row stores (feat-audience CB3, CB7, CBC4): route 21's four actions,
 * `rename_tag`, and `delete` — the bulk erase of `POST /app/contacts/bulk-deletions`, which route 21
 * never accepts. Mirrors `chk_contact_bulk_actions_action`.
 */
export const CONTACT_BULK_ACTION_KINDS = [...CONTACT_BULK_ACTIONS, 'delete'] as const;

/** One of {@link CONTACT_BULK_ACTION_KINDS}. */
export type ContactBulkActionKind = (typeof CONTACT_BULK_ACTION_KINDS)[number];

/**
 * The pieces a bulk delete works in (feat-audience CB5, AU-A21): 100 contacts locked `FOR UPDATE`
 * and erased in one commit — smaller than {@link CONTACT_BULK_ACTION_PIECE_SIZE}, as each erase runs
 * every registered erasure step.
 *
 * @remarks
 * Rationale: an erase writes many tables (her runs, messages, conversation, comments, recipients),
 * so 100 keeps one piece's locks and commit short. Consequences of change: larger → longer locks on
 * the contacts a running automation or route 20 waits for; smaller → more jobs per action. Last
 * reviewed: 2026-12-09.
 */
export const CONTACT_BULK_DELETE_PIECE_SIZE = 100;

/**
 * How long a bulk delete may wait for its first piece (15 minutes from its row's `started_at`): a
 * `running` delete row older than this with no piece committed — no cursor, nothing done — is ended
 * `failed` by the resume duty instead of re-queued, erasing nobody (feat-audience AU-D34).
 *
 * @remarks
 * Rationale: with `RESUME_SWEEPS_ENABLED` off, a first piece that cannot be queued ends its row
 * `failed` and the owner gets the error (`5xx`) — but if that `failed` write fails too, the row stays
 * `running` with no cursor; the day the flag is turned on, the duty would re-queue it and erase up to
 * 100,000 contacts whose owner was told the delete did not happen. 15 minutes is well past the
 * duty's own 2-minute cutoff (`CONTACT_BULK_ACTION_RESUME_AFTER_SECONDS`), so a normal recovery —
 * a lost first add with the flag on, re-added on the duty's next round — still resumes; a queue
 * outage or backlog that outlasts it fails a delete the owner was told is queued (fail closed: she
 * deletes again). Consequences of change: shorter → more such outages fail a queued delete; longer →
 * a longer window in which a delete whose owner got the error can still start. A delete that has
 * committed a piece is never failed by this: it resumes from its cursor. Last reviewed: 2026-12-09.
 */
export const CONTACT_BULK_DELETE_START_DEADLINE_SECONDS = 15 * 60;

/**
 * Days a finished bulk action's row (`app.contact_bulk_actions`) is kept after `finished_at`
 * (fix-dm-engine-hardening D23, WC-23) — the hourly clean-up removes older ones; a running one stays.
 */
export const CONTACT_BULK_ACTION_KEEP_DAYS = 90;

/** The tag list's page size: default and most (route 22, CT8). */
export const CONTACT_TAG_LIST_MAX_COUNT = 1000;

/** Route 24's page size (CT14): at most 100 entries. */
export const CONTACT_ACTIVITY_LIMIT_MAX = 100;

/** Route 24's page size without `limit` (3.A.8). */
export const CONTACT_ACTIVITY_LIMIT_DEFAULT = 50;

/**
 * How she came in (`came_in_via`, CT3): the way to start of her first run — every channel's
 * `trigger_type` values (AU8). Mirrors `chk_contacts_came_in_via`.
 */
export const CONTACT_CAME_IN_VIA_VALUES = [
  ...new Set(Object.values(CHANNEL_CAPABILITIES).flatMap((capability) => capability.triggerTypes)),
];

/**
 * Why the pause steps end her waiting messages and open runs (routes-final § 3.10): the owner's
 * pause (`contact_excluded`, D71) or her stop word (`opted_out`, D49).
 */
export type ContactPauseReason = 'contact_excluded' | 'opted_out';

/** Her 24-hour chat window as the contact object reads it (`is_chat_open`): 24 h less 15 minutes. */
export const CONTACT_CHAT_WINDOW_MS = (24 * 60 - 15) * 60 * 1000;

/**
 * The standard window of a conversation started from a Click-to-Direct ad (feat-automation-health
 * AW3): up to 7 days from her first message after the ad, less the same 15-minute margin.
 *
 * @remarks
 * Rationale: Meta's Instagram Login messaging page ("the window may last up to 7 days from that
 * message", checked 2026-12-01); the margin keeps a send that queues near the end inside it.
 * Consequences of change: longer → sends Meta refuses as outside the window. Last reviewed:
 * 2026-12-01.
 */
export const CONTACT_AD_CHAT_WINDOW_MS = (7 * 24 * 60 - 15) * 60 * 1000;

/** The longest full name the column holds (`varchar(255)`); a longer one is cut. */
export const CONTACT_FULL_NAME_MAX_LENGTH = RECORD_SHORT_TEXT_MAX_LENGTH;

/** The longest username the column holds (`varchar(64)`); Instagram's own limit is 30. */
export const CONTACT_USERNAME_MAX_LENGTH = 64;

/** The most tags the contact list's `tags` filter takes (routes-final § 2.8). */
export const CONTACT_LIST_TAGS_FILTER_MAX_COUNT = 10;

/**
 * The highest follower count a filter or condition names (feat-audience CT6) — the largest Postgres
 * `integer`, the type of `contacts.followers_count`, so every stored count is within reach.
 */
export const CONTACT_FOLLOWERS_COUNT_MAX = 2_147_483_647;

/**
 * The contact list's `assignee` values (feat-audience CT4): `me` — her conversation is taken by the
 * caller's active membership; `none` — nobody took it, or she has no conversation. A list and bulk
 * filter only, never a segment condition (AU-D8: `me` depends on who is looking).
 */
export const CONTACT_ASSIGNEE_VALUES = ['me', 'none'] as const;

/** One of {@link CONTACT_ASSIGNEE_VALUES}. */
export type ContactAssignee = (typeof CONTACT_ASSIGNEE_VALUES)[number];

/**
 * The event kinds that create or touch a contact (routes-final § 2.10): every one moves
 * `last_message_received_at`; every one but `comment` also moves `last_direct_message_received_at`
 * — the events that open Instagram's 24-hour messaging window (CT10).
 */
export const CONTACT_INTERACTION_KIND = {
  COMMENT: 'comment',
  DIRECT_MESSAGE: 'direct_message',
  STORY_REPLY: 'story_reply',
  BUTTON_CLICK: 'button_click',
} as const;

/** One of {@link CONTACT_INTERACTION_KIND}. */
export type ContactInteractionKind =
  (typeof CONTACT_INTERACTION_KIND)[keyof typeof CONTACT_INTERACTION_KIND];

/**
 * The contact list's sorts (CT6, CQ2): `last_message_received_at` is the default; the two times
 * default to newest first, `username` to A→Z, with the contacts without a username last either way.
 */
export const CONTACT_SORT_FIELDS = [
  'last_message_received_at',
  'first_seen_at',
  'username',
] as const;

/** One of {@link CONTACT_SORT_FIELDS}. */
export type ContactSortField = (typeof CONTACT_SORT_FIELDS)[number];

/** The sort a list without `sort` uses (CT6). */
export const CONTACT_DEFAULT_SORT: ContactSortField = 'last_message_received_at';

/** The audit resource type of every contact entry (CT10, K9). */
export const CONTACT_AUDIT_RESOURCE_TYPE = 'contact';

import { DAYS_PER_YEAR } from '@/shared/constants/ttl.constants.js';
import {
  CONTACT_CAME_IN_VIA_VALUES,
  CONTACT_FOLLOWERS_COUNT_MAX,
} from '@/domains/app/sub-domains/contact/contact.constants.js';

// The one condition language's vocabulary and caps (feat-audience routes-final § 2.B BS2, BSC1): a
// leaf file of values, so the contact list reads the cap and the description without importing the
// schemas, the SQL or the service (AU-A27).

/** The group operators of the condition tree (BC12). */
export const SEGMENT_GROUP_OPERATORS = ['and', 'or'] as const;

/** The most conditions one tree holds, in all its groups (BC12). */
export const SEGMENT_CONDITIONS_MAX_COUNT = 20;

/**
 * The longest condition tree, as JSON text (feat-audience AU-A11): every saved tree fits the contact
 * list's `conditions` query parameter, so a saved segment always opens on the list.
 */
export const CONDITIONS_MAX_CHARACTERS = 4000;

/** The most values one `tags` condition names (BC12). */
export const SEGMENT_TAG_VALUES_MAX_COUNT = 20;

/** The longest `commented` keyword (BC12). */
export const SEGMENT_COMMENT_KEYWORD_MAX_LENGTH = 100;

/** The longest `came_in` ref value — the column `contacts.came_in_ref` (`varchar(64)`). */
export const SEGMENT_CAME_IN_REF_MAX_LENGTH = 64;

/** The most days a condition looks back (BC12) — a year. */
export const SEGMENT_LOOKBACK_MAX_DAYS = DAYS_PER_YEAR;

/** The most hours `active.last_message_within_hours` looks back — a week. */
export const SEGMENT_LOOKBACK_MAX_HOURS = 168;

/** The highest `got_message` message number and `commented.at_least` (BC12). */
export const SEGMENT_MESSAGE_NUMBER_MAX = 20;

/** The most comments `commented.at_least` asks for. */
export const SEGMENT_COMMENT_AT_LEAST_MAX = 1000;

/**
 * How far back the `automation` condition's states read runs (BC12: "runs of the last 90 days");
 * the state `ran` reads every stored run (feat-audience § 1.A.10).
 */
export const SEGMENT_AUTOMATION_RUN_LOOKBACK_DAYS = 90;

/**
 * A broadcast in the last 24 hours always leaves her out of an audience (routes-final § 7.10 — the
 * hard cap on `contact_activities.last_broadcast_at`).
 */
export const SEGMENT_BROADCAST_COOLDOWN_HOURS = 24;

/**
 * The condition fields (feat-audience § 2.B.3): today's eight, then the seven twins of the contact
 * list's flat filters (R1), then `in_automation` (R2), then `has_unread` and `window_open` (R3),
 * then `followers` (R5), then `followed_by_account` (R8). A later row adds `property` — one member
 * of the union and one `case`. `assignee` is never a field (BS3, AU-D8: `me` depends on who is
 * looking).
 */
export const SEGMENT_CONDITION_FIELDS = [
  'tags',
  'automation',
  'came_in',
  'commented',
  'active',
  'details',
  'story_activity',
  'no_broadcast',
  'has_email',
  'has_phone',
  'follows_account',
  'opted_out',
  'automations_paused',
  'first_seen',
  'came_in_via',
  'in_automation',
  'has_unread',
  'window_open',
  'followers',
  'followed_by_account',
] as const;

/** One of {@link SEGMENT_CONDITION_FIELDS}. */
export type SegmentConditionField = (typeof SEGMENT_CONDITION_FIELDS)[number];

/** The yes/no twin fields: `{ field, value: true | false }` (feat-audience § 2.B.3, rows 9–13). */
export const SEGMENT_FLAG_CONDITION_FIELDS = [
  'has_email',
  'has_phone',
  'follows_account',
  'opted_out',
  'automations_paused',
] as const;

/** One of {@link SEGMENT_FLAG_CONDITION_FIELDS}. */
export type SegmentFlagConditionField = (typeof SEGMENT_FLAG_CONDITION_FIELDS)[number];

/**
 * How a `tags` condition matches its values (BC12) — also the contact list's `tags_match`
 * (feat-audience CT5), whose default is `all`.
 */
export const SEGMENT_TAG_MATCHES = ['any', 'all', 'none'] as const;

/** One of {@link SEGMENT_TAG_MATCHES}. */
export type SegmentTagMatch = (typeof SEGMENT_TAG_MATCHES)[number];

/**
 * The states of an `automation` condition (BC12): six over the runs of the last 90 days, and `ran` —
 * any stored run, no lookback (the list's `automation_id`, feat-audience R1).
 */
export const SEGMENT_AUTOMATION_STATES = [
  'started',
  'finished',
  'in_progress',
  'never',
  'tapped_hello',
  'got_message',
  'ran',
] as const;

/** The ways in of a `came_in` condition (BC12) — the grouped vocabulary. */
export const SEGMENT_CAME_IN_VIAS = [
  'first_automation',
  'ref',
  'starter_question',
  'ad',
  'story_mention',
  'first_message',
] as const;

/** The raw ways to start a `came_in_via` condition names — the contact list's `came_in_via` values. */
export const SEGMENT_CAME_IN_VIA_VALUES: readonly string[] = CONTACT_CAME_IN_VIA_VALUES;

/** What a `details` condition asks she has (BC12). */
export const SEGMENT_DETAILS_HAS = ['email', 'phone', 'neither', 'follows_account'] as const;

/**
 * The conditions as every route's description names them (BC12, feat-audience BSC1) — the segment
 * routes, the broadcast routes and the contact list.
 */
export const CONDITIONS_DESCRIPTION = `conditions is a group { op: ${SEGMENT_GROUP_OPERATORS.join(' | ')}, items } of conditions and groups of conditions — at most 2 levels, ${SEGMENT_CONDITIONS_MAX_COUNT} conditions in all and ${CONDITIONS_MAX_CHARACTERS.toLocaleString('en-US')} characters of JSON; each condition is one of tags (match ${SEGMENT_TAG_MATCHES.join(', ')} of values), automation (automation_id and state ${SEGMENT_AUTOMATION_STATES.filter((state) => state !== 'ran').join(', ')} — got_message with message_number — over runs of the last ${SEGMENT_AUTOMATION_RUN_LOOKBACK_DAYS} days, or ran: any stored run), came_in (via ${SEGMENT_CAME_IN_VIAS.join(', ')}; first_automation with value an automation id, ref with an optional value), commented (post a media id or any, optional days, keyword, at_least), active (one of last_message_within_hours, last_message_within_days, first_seen_within_days), details (has ${SEGMENT_DETAILS_HAS.join(', ')}), story_activity (days), no_broadcast (days), ${SEGMENT_FLAG_CONDITION_FIELDS.join(', ')} (value true or false; follows_account never checked matches neither), first_seen (from and / or to, from before to, to exclusive), came_in_via (values: one or more of ${SEGMENT_CAME_IN_VIA_VALUES.join(', ')}), in_automation (value true: in an automation run still open — running or waiting; false: in none), has_unread (value true: their conversation has unread messages; false: none unread, or no conversation), window_open (value true: their chat window is open now; false: closed, or they never wrote), followers (min and / or max, whole numbers 0–${CONTACT_FOLLOWERS_COUNT_MAX.toLocaleString('en-US')}, both inclusive, min not above max; a contact whose follower count is unknown never matches) and followed_by_account (value true: the account follows them; false: it does not; a contact whose profile was never read matches neither). An unknown field or key answers 400; an automation id that is not this account's answers 400.`;

import { DAYS_PER_YEAR } from '@/shared/constants/ttl.constants.js';
import {
  CONTACT_CAME_IN_VIA_VALUES,
  CONTACT_FOLLOWERS_COUNT_MAX,
} from '@/domains/app/sub-domains/contact/contact.constants.js';
import {
  CONTACT_PROPERTY_OPTIONS_MAX_COUNT,
  CONTACT_PROPERTY_TEXT_MAX_LENGTH,
  type ContactPropertyType,
} from '@/domains/app/sub-domains/contact/contact-property/contact-property.constants.js';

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
 * then `followers` (R5), then `followed_by_account` (R8), then `property` — a custom property's
 * value, only inside `conditions` (R7, BSC6). `assignee` is never a field (BS3, AU-D8: `me` depends
 * on who is looking).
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
  'property',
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

/** Every `property` operator, of any type — the shape check's list; the type check is the service's. */
export const SEGMENT_PROPERTY_OPERATORS = [
  'is',
  'is_not',
  'contains',
  'is_set',
  'is_not_set',
  'equals',
  'not_equals',
  'greater_than',
  'at_least',
  'less_than',
  'at_most',
  'between',
  'on',
  'before',
  'after',
  'within_last_days',
  'is_any_of',
  'is_none_of',
] as const;

/** One of {@link SEGMENT_PROPERTY_OPERATORS}. */
export type SegmentPropertyOperator = (typeof SEGMENT_PROPERTY_OPERATORS)[number];

/**
 * The `property` condition's operators by the property's type (feat-audience § 1.B.10, § 2.B.3 row
 * 21, AU-D20). Every negative (`is_not`, `not_equals`, `is_none_of`, `is_not_set`) is the exact
 * complement of its positive, so it includes contacts with no value.
 */
export const SEGMENT_PROPERTY_OPERATORS_BY_TYPE = {
  text: ['is', 'is_not', 'contains', 'is_set', 'is_not_set'],
  number: [
    'equals',
    'not_equals',
    'greater_than',
    'at_least',
    'less_than',
    'at_most',
    'between',
    'is_set',
    'is_not_set',
  ],
  yes_no: ['is', 'is_set', 'is_not_set'],
  date: ['on', 'before', 'after', 'between', 'within_last_days', 'is_set', 'is_not_set'],
  one_of: ['is_any_of', 'is_none_of', 'is_set', 'is_not_set'],
} as const satisfies Readonly<Record<ContactPropertyType, readonly SegmentPropertyOperator[]>>;

/** The longest `text` · `contains` value, once trimmed (feat-audience § 1.B.10). */
export const SEGMENT_PROPERTY_CONTAINS_MAX_LENGTH = 100;

/** The most days a `date` · `within_last_days` condition looks back (feat-audience § 1.B.10) — ten years. */
export const SEGMENT_PROPERTY_WITHIN_LAST_DAYS_MAX = 3650;

/** The most option values a `one_of` · `is_any_of` / `is_none_of` condition lists — the options cap. */
export const SEGMENT_PROPERTY_VALUES_MAX_COUNT = CONTACT_PROPERTY_OPTIONS_MAX_COUNT;

/**
 * The conditions as every route's description names them (BC12, feat-audience BSC1) — the segment
 * routes, the broadcast routes and the contact list.
 */
export const CONDITIONS_DESCRIPTION = `conditions is a group { op: ${SEGMENT_GROUP_OPERATORS.join(' | ')}, items } of conditions and groups of conditions — at most 2 levels, ${SEGMENT_CONDITIONS_MAX_COUNT} conditions in all and ${CONDITIONS_MAX_CHARACTERS.toLocaleString('en-US')} characters of JSON; each condition is one of tags (match ${SEGMENT_TAG_MATCHES.join(', ')} of values), automation (automation_id and state ${SEGMENT_AUTOMATION_STATES.filter((state) => state !== 'ran').join(', ')} — got_message with message_number — over runs of the last ${SEGMENT_AUTOMATION_RUN_LOOKBACK_DAYS} days, or ran: any stored run), came_in (via ${SEGMENT_CAME_IN_VIAS.join(', ')}; first_automation with value an automation id, ref with an optional value), commented (post a media id or any, optional days, keyword, at_least), active (one of last_message_within_hours, last_message_within_days, first_seen_within_days), details (has ${SEGMENT_DETAILS_HAS.join(', ')}), story_activity (days), no_broadcast (days), ${SEGMENT_FLAG_CONDITION_FIELDS.join(', ')} (value true or false; follows_account never checked matches neither), first_seen (from and / or to, from before to, to exclusive), came_in_via (values: one or more of ${SEGMENT_CAME_IN_VIA_VALUES.join(', ')}), in_automation (value true: in an automation run still open — running or waiting; false: in none), has_unread (value true: their conversation has unread messages; false: none unread, or no conversation), window_open (value true: their chat window is open now; false: closed, or they never wrote), followers (min and / or max, whole numbers 0–${CONTACT_FOLLOWERS_COUNT_MAX.toLocaleString('en-US')}, both inclusive, min not above max; a contact whose follower count is unknown never matches), followed_by_account (value true: the account follows them; false: it does not; a contact whose profile was never read matches neither) and property (property_id — one of the account's custom properties, cprop_… — and an operator by its type: text ${SEGMENT_PROPERTY_OPERATORS_BY_TYPE.text.join(', ')} with value — 1–${CONTACT_PROPERTY_TEXT_MAX_LENGTH} characters, is exact, contains 1–${SEGMENT_PROPERTY_CONTAINS_MAX_LENGTH} in any case; number ${SEGMENT_PROPERTY_OPERATORS_BY_TYPE.number.join(', ')} with value, between with min and max, inclusive; yes_no ${SEGMENT_PROPERTY_OPERATORS_BY_TYPE.yes_no.join(', ')} with value true or false; date ${SEGMENT_PROPERTY_OPERATORS_BY_TYPE.date.join(', ')} with value YYYY-MM-DD, between with from and to, inclusive, within_last_days with days 1–${SEGMENT_PROPERTY_WITHIN_LAST_DAYS_MAX.toLocaleString('en-US')} up to today; one_of ${SEGMENT_PROPERTY_OPERATORS_BY_TYPE.one_of.join(', ')} with values, 1–${SEGMENT_PROPERTY_VALUES_MAX_COUNT} of its option values; is_set and is_not_set take nothing more; every negative — is_not, not_equals, is_none_of, is_not_set — includes contacts with no value). An unknown field or key answers 400; an automation id or a property id that is not this account's answers 400, and so does an operator or a value that does not fit the property's type.`;

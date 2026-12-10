import { RECORD_SHORT_TEXT_MAX_LENGTH } from '@/shared/constants/record-fields.constants.js';
import { MILLISECONDS_PER_HOUR } from '@/shared/constants/ttl.constants.js';

/**
 * Every value of `app.automations.status` (feat-instagram-dm-sending routes-final § 4 AU3, D28):
 * `draft` (needs only a name), `live` (answers events), `paused` (stopped by its owner). Changed by
 * actions only — go live (route 32), pause (route 33). Mirrors `chk_automations_status`.
 */
export const AUTOMATION_STATUSES = ['draft', 'live', 'paused'] as const;

/** One value of {@link AUTOMATION_STATUSES}. */
export type AutomationStatus = (typeof AUTOMATION_STATUSES)[number];

/**
 * The 16 ways to start an automation (AU8, D37; `mention`, feat-instagram-engage IM3), each with its Flowdm group (plan §4.1 — a saved
 * automation's way to start changes only inside its group, AU12). Mirrors
 * `chk_automations_trigger_type`.
 */
export const AUTOMATION_TRIGGER_TYPE_GROUPS = {
  comment: 'comment',
  live_comment: 'comment',
  story_reply: 'story',
  story_mention: 'story',
  story_repost: 'story',
  // An @mention in another account's caption or comment (feat-instagram-engage IM3): the plan's
  // `story` family, as `story_mention`.
  mention: 'story',
  dm_keyword: 'message',
  first_message: 'message',
  shared_post: 'message',
  starter_question: 'message',
  ref_link: 'message',
  default_reply: 'message',
  ad_comment: 'ad',
  ad_message: 'ad',
  tag_added: 'tag',
  tag_removed: 'tag',
} as const;

/** Every value of `app.automations.trigger_type` (AU8). */
export const AUTOMATION_TRIGGER_TYPES = Object.keys(AUTOMATION_TRIGGER_TYPE_GROUPS) as [
  keyof typeof AUTOMATION_TRIGGER_TYPE_GROUPS,
  ...(keyof typeof AUTOMATION_TRIGGER_TYPE_GROUPS)[],
];

/** One value of {@link AUTOMATION_TRIGGER_TYPES}. */
export type AutomationTriggerType = keyof typeof AUTOMATION_TRIGGER_TYPE_GROUPS;

/** The ways to start on a comment — the private reply allows one message until she answers (go-live check 12). */
export const AUTOMATION_COMMENT_TRIGGER_TYPES: readonly AutomationTriggerType[] = [
  'comment',
  'live_comment',
  'ad_comment',
];

/**
 * The ways to start whose matcher takes an empty keyword list as "any" (`isMatchWithoutKeywords`):
 * the comment kinds, a story reply and a shared post — never `dm_keyword`, which needs keywords.
 * One of these with no keywords clashes with every live automation of its type (change-automation-lifecycle AL6).
 */
export const AUTOMATION_ANY_KEYWORD_TRIGGER_TYPES: readonly AutomationTriggerType[] = [
  ...AUTOMATION_COMMENT_TRIGGER_TYPES,
  'story_reply',
  'shared_post',
];

/**
 * Every value of `app.automations.keyword_match` (feat-automation-triggers AT4, T-D7): `contains` —
 * a keyword appears in the text; `exact` — the whole text is a keyword (case, outer punctuation
 * and spacing ignored, T-D12); `similar` — `contains`, or one letter off on words of
 * five or more letters (the rule before this iteration);
 * `any` — every text, keywords ignored. Mirrors `chk_automations_keyword_match`.
 */
export const AUTOMATION_KEYWORD_MATCHES = ['contains', 'exact', 'similar', 'any'] as const;

/** One value of {@link AUTOMATION_KEYWORD_MATCHES}. */
export type AutomationKeywordMatchMode = (typeof AUTOMATION_KEYWORD_MATCHES)[number];

/** The match mode a new automation starts with (T-D7). */
export const AUTOMATION_DEFAULT_KEYWORD_MATCH: AutomationKeywordMatchMode = 'contains';

/**
 * The ways to start whose matcher reads keywords and so `keyword_match` (T-D15): the comment
 * kinds, a keyword DM, a story reply and a shared post. Every other type stores the default and
 * ignores it.
 */
export const AUTOMATION_KEYWORD_MATCH_TRIGGER_TYPES: readonly AutomationTriggerType[] = [
  ...AUTOMATION_COMMENT_TRIGGER_TYPES,
  'dm_keyword',
  'story_reply',
  'shared_post',
];

/**
 * The shortest window go-live accepts (feat-automation-triggers AT6, `window_too_short`): for the
 * active window and for `between`.
 */
export const AUTOMATION_WINDOW_MIN_MILLISECONDS = MILLISECONDS_PER_HOUR;

/** Where an automation stands against its active window (AT5): read-time only, never stored. */
export const AUTOMATION_WINDOW_STATES = ['upcoming', 'active', 'ended'] as const;

/** One value of {@link AUTOMATION_WINDOW_STATES}. */
export type AutomationWindowState = (typeof AUTOMATION_WINDOW_STATES)[number];

/** The most `keyword_shared` warnings one save or go-live returns (AL6) — an account holds few live automations. */
export const AUTOMATION_KEYWORD_SHARED_WARNINGS_MAX_COUNT = 10;

/**
 * Seconds after a status change (go-live, pause) before the next one is allowed — a double tap or a
 * second tab answers `409 automation_recently_changed` (change-automation-lifecycle AL4, L-D10).
 * Measured on the database clock against `state_changed_at`, under the row lock.
 */
export const AUTOMATION_STATE_CHANGE_COOLDOWN_SECONDS = 10;

/** The ways to start where she messaged first — the only ones a hello `nudge` fits (plan §18.5, D30). */
export const AUTOMATION_SHE_MESSAGED_FIRST_TRIGGER_TYPES: readonly AutomationTriggerType[] = [
  'story_reply',
  'story_mention',
  'story_repost',
  'dm_keyword',
  'first_message',
  'shared_post',
  'starter_question',
  'ref_link',
  'default_reply',
  'ad_message',
];

/** The ways to start only one live automation of an account may use (go-live check 10, D44). */
export const AUTOMATION_CATCH_ALL_TRIGGER_TYPES: readonly AutomationTriggerType[] = [
  'first_message',
  'default_reply',
];

/**
 * Every value of `app.automations.target_scope` (AU8, D39): any post or story, one `specific` one,
 * the `next` post published after go-live, posts published `between` two dates, or one post and
 * every post published after it (`from_post`, feat-automation-triggers AT7). Mirrors
 * `chk_automations_target_scope`.
 */
export const AUTOMATION_TARGET_SCOPES = [
  'any',
  'specific',
  'next',
  'between',
  'from_post',
  // feat-automation-messages AM9: Live comments — every Live, or the next Live (then locked to it).
  'any_live',
  'next_live',
] as const;

/** One value of {@link AUTOMATION_TARGET_SCOPES}. */
export type AutomationTargetScope = (typeof AUTOMATION_TARGET_SCOPES)[number];

/** The scopes each way to start may use at go-live (`chk_automations_live_target`, plan §18.5). */
export const AUTOMATION_TARGET_SCOPES_BY_TRIGGER_TYPE: Readonly<
  Partial<Record<AutomationTriggerType, readonly AutomationTargetScope[]>>
> = {
  comment: ['any', 'specific', 'next', 'between', 'from_post'],
  // feat-automation-triggers AT5: stories published between two dates.
  story_reply: ['any', 'specific', 'between'],
  shared_post: ['any', 'specific'],
  // feat-automation-messages AM9: every Live (the default) or the next Live, then locked to it.
  live_comment: ['any_live', 'next_live'],
};

/**
 * The scopes that wait for the next post or Live after go-live and then lock to it (AU20,
 * feat-automation-messages AM9): `next` (a post) and `next_live` (a Live) — the same
 * `next_post_status` lock (`chk_automations_live_next_post`).
 */
export const AUTOMATION_NEXT_TARGET_SCOPES: readonly AutomationTargetScope[] = [
  'next',
  'next_live',
];

/**
 * The scope a way to start reads and writes for a stored or given one (feat-automation-messages
 * AM9, M-D24): a `live_comment` reads `any` — the previous release's value, which the database
 * still accepts for one release — as `any_live`, and a way to start other than `live_comment` reads
 * `any_live` as `any`; every other scope is kept.
 */
export function effectiveAutomationTargetScope({
  triggerType,
  targetScope,
}: {
  triggerType: string;
  targetScope: AutomationTargetScope;
}): AutomationTargetScope {
  if (triggerType === 'live_comment') return targetScope === 'any' ? 'any_live' : targetScope;
  return targetScope === 'any_live' ? 'any' : targetScope;
}

/**
 * The scope an automation row shows (feat-automation-messages M-D24): a stored `any` on a Live
 * comment reads as `any_live` — {@link effectiveAutomationTargetScope} over the row's own columns.
 */
export function storedAutomationTargetScopeOf(automation: {
  trigger_type: string;
  target_scope: string;
}): AutomationTargetScope {
  return effectiveAutomationTargetScope({
    triggerType: automation.trigger_type,
    targetScope: automation.target_scope as AutomationTargetScope,
  });
}

/**
 * Every value of `app.automations.next_post_status` (AU20, P12): `waiting` for the first post
 * published after go-live, `linked` to it — no end date, so never `expired`. Mirrors
 * `chk_automations_next_post_status`.
 */
export const AUTOMATION_NEXT_POST_STATUSES = ['waiting', 'linked'] as const;

/** One value of {@link AUTOMATION_NEXT_POST_STATUSES}. */
export type AutomationNextPostStatus = (typeof AUTOMATION_NEXT_POST_STATUSES)[number];

/** The other events an automation may also start from (D38 — replaces the launch's DM switch). */
export const AUTOMATION_ALSO_START_FROM_VALUES = ['story_reply', 'dm'] as const;

/** One value of {@link AUTOMATION_ALSO_START_FROM_VALUES}. */
export type AutomationAlsoStartFrom = (typeof AUTOMATION_ALSO_START_FROM_VALUES)[number];

/** Which "also start from" each way to start allows at go-live (`chk_automations_live_also_start_from`). */
export const AUTOMATION_ALSO_START_FROM_BY_TRIGGER_TYPE: Readonly<
  Partial<Record<AutomationTriggerType, readonly AutomationAlsoStartFrom[]>>
> = {
  comment: ['story_reply', 'dm'],
  story_reply: ['dm'],
  dm_keyword: ['story_reply'],
};

/** Every value of `app.automations.default_reply_mode` (D44). */
export const AUTOMATION_DEFAULT_REPLY_MODES = ['once_a_day', 'every_time'] as const;

/** One value of {@link AUTOMATION_DEFAULT_REPLY_MODES}. */
export type AutomationDefaultReplyMode = (typeof AUTOMATION_DEFAULT_REPLY_MODES)[number];

/**
 * The "Reply like a person" public replies per hour an owner may pick (D32, `REPLY_LIKE_PERSON_LIMITS`);
 * `0` = {@link AUTOMATION_PUBLIC_REPLY_HOUR_LIMIT_NO_CAP} (change-automation-lifecycle AL7). Mirrors
 * `chk_automations_public_reply_hour_limit`.
 */
export const AUTOMATION_PUBLIC_REPLY_HOUR_LIMITS = [0, 10, 20, 30, 60, 100] as const;

/**
 * The hour limit that means "no per-automation cap" (change-automation-lifecycle AL7, L-D12): the reply lane
 * skips the automation's own box, while the account-wide gap and the slow-down at Meta's 80 % usage still
 * apply.
 */
export const AUTOMATION_PUBLIC_REPLY_HOUR_LIMIT_NO_CAP = 0;

/** The hour limit an empty `public_reply_hour_limit` means (`REPLY_LIKE_PERSON_LIMIT_DEFAULT`). */
export const AUTOMATION_PUBLIC_REPLY_HOUR_LIMIT_DEFAULT = 60;

/** The fewest public reply lines "Reply like a person" needs at go-live (`PUBLIC_REPLY_LINES_MIN_ON`, D52). */
export const AUTOMATION_PUBLIC_REPLY_LINES_WITH_REPLY_LIKE_PERSON_MIN_COUNT = 3;

/** Every value of `app.automations.stopped_reason` — the automatic stops (sub-domains 5–6, AU3). */
export const AUTOMATION_STOPPED_REASONS = ['bad_text', 'post_deleted'] as const;

/** The pause modes of route 33 (AU14): keep the waiting messages, or cancel them. */
export const AUTOMATION_PAUSE_MODES = ['keep', 'cancel'] as const;

/** One value of {@link AUTOMATION_PAUSE_MODES}. */
export type AutomationPauseMode = (typeof AUTOMATION_PAUSE_MODES)[number];

/** The seven message kinds of the message list (plan §18.5 `messages[]`). */
export const AUTOMATION_MESSAGE_KINDS = [
  'text',
  'image',
  'cards',
  'quick_replies',
  'audio',
  'file',
  'post',
] as const;

/** One value of {@link AUTOMATION_MESSAGE_KINDS}. */
export type AutomationMessageKind = (typeof AUTOMATION_MESSAGE_KINDS)[number];

/**
 * When a list message goes (feat-automation-messages AM5, M-D9): `always`, or `no_reply` — only
 * when she has not replied (a DM, story reply or tap) since the previous message; else it is
 * skipped `replied` and the run moves on. Absent = `always`.
 */
export const AUTOMATION_MESSAGE_CONDITIONS = ['always', 'no_reply'] as const;

/** One value of {@link AUTOMATION_MESSAGE_CONDITIONS}. */
export type AutomationMessageCondition = (typeof AUTOMATION_MESSAGE_CONDITIONS)[number];

/** The longest automation name (`varchar(255)`, go-live check 1). */
export const AUTOMATION_NAME_MAX_LENGTH = RECORD_SHORT_TEXT_MAX_LENGTH;

/** The most keywords one automation holds (`chk_automations_keywords`). */
export const AUTOMATION_KEYWORDS_MAX_COUNT = 50;

/** The longest keyword. */
export const AUTOMATION_KEYWORD_MAX_LENGTH = 100;

/** The most tags the tag step holds (`steps.tags.list`). */
export const AUTOMATION_TAGS_MAX_COUNT = 20;

/**
 * When the tag step tags her (`steps.tags.when`, change-automation-lifecycle AL8, L-D20): `sent` — once
 * the automation's message went. One value today; the list leaves room for more.
 */
export const AUTOMATION_TAGS_WHEN_VALUES = ['sent'] as const;

/** The `steps.tags.when` a save writes and an older automation without it is answered with (AL8). */
export const AUTOMATION_TAGS_WHEN_DEFAULT =
  'sent' satisfies (typeof AUTOMATION_TAGS_WHEN_VALUES)[number];

/** The longest tag (also `trigger_tag`, `varchar(50)`). */
export const AUTOMATION_TAG_MAX_LENGTH = 50;

/**
 * Where a `mention` automation starts from (feat-instagram-engage IM3, E-D4): `caption` · `comment`,
 * 1–2, default both. Mirrors `chk_automations_mention_sources`.
 */
export const AUTOMATION_MENTION_SOURCES = ['caption', 'comment'] as const;

/** One value of {@link AUTOMATION_MENTION_SOURCES}. */
export type AutomationMentionSource = (typeof AUTOMATION_MENTION_SOURCES)[number];

/** The most public reply lines (`PUBLIC_REPLY_TEXTS_MAX`, `chk_automations_public_reply_texts`). */
export const AUTOMATION_PUBLIC_REPLY_TEXTS_MAX_COUNT = 20;

/** The longest public reply line. */
export const AUTOMATION_PUBLIC_REPLY_TEXT_MAX_LENGTH = 300;

/** The longest `ref_code` (`REF_CODE_MAX_CHARS`, D43). */
export const AUTOMATION_REF_CODE_MAX_LENGTH = 64;

/** A `ref_code`: letters, digits, `_`, `=` and `-` (plan §18.5, `chk_automations_ref_code`). */
export const AUTOMATION_REF_CODE_PATTERN = '^[A-Za-z0-9_=-]{1,64}$';

/** The most starter questions one automation and one account hold (`STARTER_QUESTIONS_MAX`, D42). */
export const AUTOMATION_STARTER_QUESTIONS_MAX_COUNT = 4;

/** The longest starter question (`STARTER_QUESTION_MAX_CHARS`). */
export const AUTOMATION_STARTER_QUESTION_MAX_LENGTH = 80;

/** The largest `steps` object, in bytes of its JSON text (`AUTOMATION_STEPS_MAX_BYTES`, 64 KB). */
export const AUTOMATION_STEPS_MAX_BYTES = 65_536;

/** The most versions of the hello, the follow ask or a list message (`MESSAGE_VERSIONS_MAX`, AM4). */
export const AUTOMATION_MESSAGE_VERSIONS_MAX_COUNT = 3;

/** The longest text that carries buttons — Meta's button template (`BUTTON_TEXT_MAX_CHARS`). */
export const AUTOMATION_BUTTON_TEXT_MAX_LENGTH = 640;

/** The most hello buttons (`HELLO_BUTTONS_MAX`). */
export const AUTOMATION_HELLO_BUTTONS_MAX_COUNT = 3;

/** The longest button title (`BUTTON_TITLE_MAX_CHARS`). */
export const AUTOMATION_BUTTON_TITLE_MAX_LENGTH = 20;

/** The longest `https://` link a button carries. */
export const AUTOMATION_LINK_URL_MAX_LENGTH = 2048;

/** The most wordings of the email or phone ask (`QUESTION_WORDINGS_MAX`). */
export const AUTOMATION_QUESTION_WORDINGS_MAX_COUNT = 10;

/** The longest message text without buttons, in UTF-8 bytes (`MESSAGE_TEXT_MAX_BYTES`). */
export const AUTOMATION_MESSAGE_TEXT_MAX_BYTES = 1000;

/** The most messages of the message list (`AUTOMATION_MESSAGES_MAX`). */
export const AUTOMATION_MESSAGES_MAX_COUNT = 10;

/** The longest wait before a message, in minutes (`MESSAGE_WAIT_MAX_HOURS` 23 × 60). */
export const AUTOMATION_MESSAGE_WAIT_MAX_MINUTES = 1380;

/**
 * Every value of `steps.hello.wait` (feat-automation-messages AM6, M-D10): `now` — no wait of its
 * own; `human` — a random 30–90 s; `slow` — 5 min. The account's extra delay still applies on top.
 */
export const AUTOMATION_HELLO_WAITS = ['now', 'human', 'slow'] as const;

/** One value of {@link AUTOMATION_HELLO_WAITS}. */
export type AutomationHelloWait = (typeof AUTOMATION_HELLO_WAITS)[number];

/** The hello wait of a hello that names none (AM6, K4 — as before this iteration). */
export const AUTOMATION_HELLO_WAIT_DEFAULT: AutomationHelloWait = 'now';

/** The shortest `human` hello wait, in seconds (M-D10). */
export const AUTOMATION_HELLO_WAIT_HUMAN_MIN_SECONDS = 30;

/** The longest `human` hello wait, in seconds (M-D10). */
export const AUTOMATION_HELLO_WAIT_HUMAN_MAX_SECONDS = 90;

/** The `slow` hello wait, in seconds — 5 min (M-D10). */
export const AUTOMATION_HELLO_WAIT_SLOW_SECONDS = 300;

/** The most link buttons of a text message (`LINK_BUTTONS_MAX`). */
export const AUTOMATION_LINK_BUTTONS_MAX_COUNT = 3;

/** The most cards of a cards message (`CARDS_MAX`). */
export const AUTOMATION_CARDS_MAX_COUNT = 10;

/** The longest card title and card line (`CARD_TITLE_MAX_CHARS`, `CARD_SUBTITLE_MAX_CHARS`). */
export const AUTOMATION_CARD_TEXT_MAX_LENGTH = 80;

/** The most quick replies (`QUICK_REPLIES_MAX`). */
export const AUTOMATION_QUICK_REPLIES_MAX_COUNT = 13;

/** The longest quick reply (`QUICK_REPLY_MAX_CHARS`). */
export const AUTOMATION_QUICK_REPLY_MAX_LENGTH = 20;

/** The count slots of `app.automation_counts` (AU19): slot = the run's id mod 16. */
export const AUTOMATION_COUNT_SLOTS = 16;

/** How old `last_triggered_at` must be before a run start moves it (`LAST_TRIGGERED_UPDATE_SECONDS`, AU19). */
export const AUTOMATION_LAST_TRIGGERED_UPDATE_SECONDS = 60;

/** The longest keyword-test text (route 35, AU17). */
export const AUTOMATION_KEYWORD_TEST_TEXT_MAX_LENGTH = 1000;

/** Where a keyword-test text comes from (route 35, AU17). */
export const AUTOMATION_KEYWORD_TEST_SOURCES = ['comment', 'dm', 'story_reply'] as const;

/** One value of {@link AUTOMATION_KEYWORD_TEST_SOURCES}. */
export type AutomationKeywordTestSource = (typeof AUTOMATION_KEYWORD_TEST_SOURCES)[number];

/** The random tail a duplicate's or a free `ref_code` gets (AU15). */
export const AUTOMATION_REF_CODE_SUFFIX_LENGTH = 4;

/** The name suffix of a duplicate (AU15). */
export const AUTOMATION_DUPLICATE_NAME_SUFFIX = ' (copy)';

/** The automation list's sorts (AU10): `created_at` is the default; the run-count sort is gone. */
export const AUTOMATION_SORT_FIELDS = ['created_at', 'name', 'last_triggered_at'] as const;

/** One of {@link AUTOMATION_SORT_FIELDS}. */
export type AutomationSortField = (typeof AUTOMATION_SORT_FIELDS)[number];

/** The sort a list without `sort` uses (AU10). */
export const AUTOMATION_DEFAULT_SORT: AutomationSortField = 'created_at';

/** The audit resource type of every automation action (AU7, K9). */
export const AUTOMATION_AUDIT_RESOURCE_TYPE = 'automation';

/** The channel every automation has now (`chk_automations_channel`, D27). */
export const AUTOMATION_CHANNELS = ['instagram'] as const;

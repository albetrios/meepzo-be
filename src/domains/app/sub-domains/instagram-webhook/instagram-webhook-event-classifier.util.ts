import { createHash } from 'node:crypto';
import { env } from '@/shared/config/env.config.js';
import {
  INSTAGRAM_WEBHOOK_UNSEND_KEY_PREFIX,
  type InstagramWebhookEventKind,
  type InstagramWebhookEventSkipReason,
} from './instagram-webhook-event/instagram-webhook-event.constants.js';
import { INSTAGRAM_WEBHOOK_EVENT_KEY_MAX_LENGTH } from './instagram-webhook.constants.js';
import {
  INSTAGRAM_HANDOFF_REASONS,
  INSTAGRAM_ID_REGEX,
  type InstagramHandoffReason,
} from '@/shared/constants/instagram.constants.js';

/** A JSON object as Meta sent it. */
type MetaObject = Record<string, unknown>;

/**
 * A Meta time at or above this is milliseconds (`messaging[].timestamp`), below it seconds
 * (`entry.time` of a `changes[]` delivery): 1e11 seconds is the year 5138, 1e11 ms is 1973.
 */
const META_MILLISECOND_TIME_THRESHOLD = 100_000_000_000;

/**
 * The Instagram id of the account a delivery entry is for (WH9): the Instagram user id — the entry's
 * `id` and, under Unified Login, the id send URLs take too (2.A IA8), so activity by it is the
 * account's own.
 */
export interface InstagramWebhookAccountIds {
  instagramUserId: string;
}

/** Where an item sat in its entry: a `changes[]` item or a `messaging[]` item. */
export type InstagramWebhookItemSource = 'changes' | 'messaging';

/** One item of a delivery entry, a JSON object — one event (WH9). */
export interface InstagramWebhookEntryItem {
  source: InstagramWebhookItemSource;
  item: MetaObject;
}

/**
 * What the classifier makes of one item (feat-instagram-dm-sending routes-final § 5.A.10): its
 * kind, its key (unique per account), the kind's own skip reason, the person on the other side,
 * Meta's time and the item as received.
 */
export interface ClassifiedInstagramWebhookEvent {
  eventKind: InstagramWebhookEventKind;
  /** At most 512 characters; unique per Instagram account, never across accounts. */
  eventKey: string;
  /** `own_comment` · `edit` · `unsupported`, or `null` for an event to handle. */
  kindSkipReason: InstagramWebhookEventSkipReason | null;
  /** The sender (an echo: the recipient), digits only; `null` when the item names nobody else. */
  contactInstagramUserId: string | null;
  /** The item's `timestamp`, else the entry's `time`; `null` when neither reads as a time. */
  occurredAt: Date | null;
  /**
   * The item as the receiver hands it — as Meta sent it, its text already cleaned for Postgres
   * (D53); for a `messages` change, the whole change item.
   */
  payload: MetaObject;
  /**
   * An `echo`'s `mid` — only on an echo: the receiver drops it when the own-message lookup knows
   * it as one of our sent messages (WH9 step 3, WHQ1).
   */
  echoMessageId?: string;
  /**
   * A Meta Business Agent hand-off notice's reason (feat-never-silent RG3) — only on a hand-off
   * notice: the receiver records the account's routing fact, the event itself stays skipped.
   */
  handoffReason?: InstagramHandoffReason;
}

/** `value` as a JSON object, or `null` (an array, a scalar, nothing). */
function asMetaObject(value: unknown): MetaObject | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as MetaObject)
    : null;
}

/** A non-empty string, or a finite number as text — an opaque Meta identifier; else `null`. */
function readIdentifier(value: unknown): string | null {
  if (typeof value === 'string') return value.length > 0 ? value : null;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

/** The SHA-256 (hex) of a string as it is, of anything else as its JSON. */
function sha256Hex(value: unknown): string {
  const text = typeof value === 'string' ? value : (JSON.stringify(value ?? null) ?? 'null');
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * An Instagram id as the events table stores it — digits, at most 64 (a digit string, or a JSON
 * number that is still exact) — else `null`.
 */
export function readInstagramWebhookUserId(value: unknown): string | null {
  if (typeof value === 'string') return INSTAGRAM_ID_REGEX.test(value) ? value : null;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  return null;
}

/**
 * A Meta time — Unix seconds or milliseconds, a number or a digit string — as a `Date`; `null`
 * when it is missing or out of range.
 */
export function readInstagramWebhookTime(value: unknown): Date | null {
  let numeric = Number.NaN;
  if (typeof value === 'number') numeric = value;
  else if (typeof value === 'string' && /^\d{1,16}$/.test(value)) numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  const milliseconds =
    numeric < META_MILLISECOND_TIME_THRESHOLD ? numeric * 1000 : Math.trunc(numeric);
  const time = new Date(milliseconds);
  return Number.isNaN(time.getTime()) ? null : time;
}

/**
 * An event key from its prefix and parts, `<prefix>:<part>:…` — at most 512 characters; a longer
 * one becomes `<prefix>:sha256:<64 hex>` of its parts (5.A.10).
 */
export function buildInstagramWebhookEventKey({
  prefix,
  parts,
}: {
  prefix: string;
  parts: readonly string[];
}): string {
  const key = [prefix, ...parts].join(':');
  if (key.length <= INSTAGRAM_WEBHOOK_EVENT_KEY_MAX_LENGTH) return key;
  return `${prefix}:sha256:${sha256Hex(parts.join(':'))}`;
}

/**
 * Splits one delivery entry into its items (WH9): each `changes[]` item and each `messaging[]` item
 * is one event. An item that is not a JSON object cannot be stored (the payload column holds an
 * object) and is counted in `droppedItemCount` instead.
 */
export function listInstagramWebhookEntryItems({
  changes,
  messaging,
}: {
  changes?: readonly unknown[] | undefined;
  messaging?: readonly unknown[] | undefined;
}): { items: InstagramWebhookEntryItem[]; droppedItemCount: number } {
  const items: InstagramWebhookEntryItem[] = [];
  let droppedItemCount = 0;
  const sources: Array<[InstagramWebhookItemSource, readonly unknown[] | undefined]> = [
    ['changes', changes],
    ['messaging', messaging],
  ];
  for (const [source, list] of sources) {
    for (const candidate of list ?? []) {
      const item = asMetaObject(candidate);
      if (item === null) droppedItemCount += 1;
      else items.push({ source, item });
    }
  }
  return { items, droppedItemCount };
}

/** Whether an Instagram id is the account's own (WH9). */
function isAccountItself({
  instagramId,
  accountIds,
}: {
  instagramId: string | null;
  accountIds: InstagramWebhookAccountIds;
}): boolean {
  return instagramId !== null && instagramId === accountIds.instagramUserId;
}

/** The `id` of a nested `{ id }` object (`sender`, `recipient`, `from`) as an Instagram id. */
function readNestedUserId({ object, key }: { object: MetaObject; key: string }): string | null {
  return readInstagramWebhookUserId(asMetaObject(object[key])?.id);
}

/** The shared input of the item classifiers. */
interface ItemClassification {
  accountIds: InstagramWebhookAccountIds;
  /** The entry's `time`, the fallback for `occurredAt`. */
  entryTime: unknown;
}

/** What one `messaging[]` rule of 5.A.10 decides: the kind, the key's prefix and parts, the reason. */
interface MessagingRule {
  eventKind: InstagramWebhookEventKind;
  prefix: string;
  parts: readonly string[];
  kindSkipReason: InstagramWebhookEventSkipReason | null;
  /** Only an echo names someone else than the sender (its recipient). */
  contactIsRecipient?: boolean;
  /** An echo's `mid` (see {@link ClassifiedInstagramWebhookEvent.echoMessageId}). */
  echoMessageId?: string;
  /** A hand-off notice's reason (see {@link ClassifiedInstagramWebhookEvent.handoffReason}). */
  handoffReason?: InstagramHandoffReason;
}

/** Meta's `handoff_reason` as the account keeps it: a known value, else `other` (RG3). */
function readHandoffReason(value: unknown): InstagramHandoffReason {
  const known = INSTAGRAM_HANDOFF_REASONS.find((reason) => reason === value);
  return known ?? 'other';
}

/** The `type` of each of a message's attachments (`story_mention`, `share`, `ig_post`, `image`, …). */
function readAttachmentTypes(message: MetaObject): string[] {
  const attachments = Array.isArray(message.attachments) ? message.attachments : [];
  return attachments
    .map((attachment) => asMetaObject(attachment)?.type)
    .filter((type): type is string => typeof type === 'string');
}

/**
 * The message attachment types that share a post or a reel (5.A.10, Meta's messaging examples):
 * `share` (the legacy post share), `ig_post`, and a shared reel's `ig_reel` / `reel`.
 */
export const INSTAGRAM_SHARED_POST_ATTACHMENT_TYPES: readonly string[] = [
  'share',
  'ig_post',
  'ig_reel',
  'reel',
];

/**
 * The message attachment types that share someone's story into the DMs (feat-automation-triggers
 * AT10, T-D20): `story` and `ig_story`. Meta sends no "repost" webhook — this share is the closest
 * signal; it carries no story id the account owns, so a story-repost automation's scope is `any`.
 */
export const INSTAGRAM_STORY_SHARE_ATTACHMENT_TYPES: readonly string[] = ['story', 'ig_story'];

/** A reaction's `action` when she takes it back (Meta's `message_reactions` example). */
const INSTAGRAM_REACTION_REMOVED_ACTION = 'unreact';

/** The payload prefix of a starter-question tap (5.A.10 `ice_breaker`, WH8). */
const STARTER_QUESTION_PAYLOAD_PREFIX = 'starter:';

/**
 * The 5.A.10 rule of a link or ad referral — `referral:<sender>:<time>:<SHA-256 of ref and
 * source>` — for a `messaging_referral` item or a message carrying a `referral`; `null` without one
 * or without a sender.
 */
function referralRule({
  referral,
  item,
  senderId,
}: {
  referral: MetaObject | null;
  item: MetaObject;
  senderId: string | null;
}): MessagingRule | null {
  if (referral === null || senderId === null) return null;
  return {
    eventKind: 'referral',
    prefix: 'referral',
    parts: [
      senderId,
      readIdentifier(item.timestamp) ?? '',
      sha256Hex({ ref: referral.ref ?? null, source: referral.source ?? null }),
    ],
    kindSkipReason: null,
  };
}

/** The 5.A.10 rule a message item (`message` with its `mid`) falls under, or `null` without one. */
function messageRule({
  item,
  senderId,
  accountIds,
}: {
  item: MetaObject;
  senderId: string | null;
  accountIds: InstagramWebhookAccountIds;
}): MessagingRule | null {
  const message = asMetaObject(item.message);
  const messageId = readIdentifier(message?.mid);
  if (message === null || messageId === null) return null;
  // A Meta Business Agent handoff notice (`admin_text`, `handoff_reason`): business-facing, never
  // her message nor one the owner typed — skipped before the echo rule.
  if (message.admin_text !== undefined || message.handoff_reason !== undefined) {
    return {
      eventKind: 'unknown',
      prefix: 'handoff',
      parts: [messageId],
      kindSkipReason: 'unsupported',
      handoffReason: readHandoffReason(message.handoff_reason),
    };
  }
  // The account's own DM — an echo (`is_echo`, `is_self`, or sent by the account): saved
  // `received` for the owner's quiet time (WH10) unless the receiver finds it is ours (WH9 step 3).
  if (
    message.is_echo === true ||
    message.is_self === true ||
    isAccountItself({ instagramId: senderId, accountIds })
  ) {
    return {
      eventKind: 'echo',
      prefix: 'echo',
      parts: [messageId],
      kindSkipReason: null,
      contactIsRecipient: true,
      echoMessageId: messageId,
    };
  }
  // Her unsend: saved `received` — the team inbox erases the message either way (R11, WC-2).
  if (message.is_deleted === true) {
    // She took the message back (fix-dm-engine-hardening WH5): with the flag on it is taken in — it
    // ends what the message started, and its key is the marker for a message that arrives later;
    // with it off it is the inbox's `unsent` message change alone.
    if (env.SCALED_SWEEPS_ENABLED) {
      return {
        eventKind: 'unsend',
        prefix: INSTAGRAM_WEBHOOK_UNSEND_KEY_PREFIX,
        parts: [messageId],
        kindSkipReason: null,
      };
    }
    return {
      eventKind: 'unsent',
      prefix: 'deleted',
      parts: [messageId],
      kindSkipReason: null,
    };
  }
  // Media Instagram cannot hand over (`is_unsupported`): no text, nothing an automation can read.
  if (message.is_unsupported === true) {
    return {
      eventKind: 'unknown',
      prefix: 'unsupported',
      parts: [messageId],
      kindSkipReason: 'unsupported',
    };
  }
  const referral = referralRule({
    referral: asMetaObject(message.referral) ?? asMetaObject(item.referral),
    item,
    senderId,
  });
  if (referral !== null) return referral;
  const storyId = readIdentifier(asMetaObject(asMetaObject(message.reply_to)?.story)?.id);
  const attachmentTypes = readAttachmentTypes(message);
  let eventKind: InstagramWebhookEventKind = 'message';
  if (storyId !== null) eventKind = 'story_reply';
  else if (attachmentTypes.includes('story_mention')) eventKind = 'story_mention';
  else if (attachmentTypes.some((type) => INSTAGRAM_SHARED_POST_ATTACHMENT_TYPES.includes(type))) {
    eventKind = 'shared_post';
  }
  return { eventKind, prefix: 'message', parts: [messageId], kindSkipReason: null };
}

/**
 * The 5.A.10 rule of a button click: `postback:<mid>`, or without `mid` (a gap of the drop) keyed
 * by sender, time and its payload's hash; a payload starting `starter:` is a starter-question tap
 * (`ice_breaker`, WH8); `null` when it is no postback, or names nobody.
 */
function postbackRule({
  item,
  senderId,
}: {
  item: MetaObject;
  senderId: string | null;
}): MessagingRule | null {
  const postback = asMetaObject(item.postback);
  if (postback === null) return null;
  const eventKind: InstagramWebhookEventKind =
    typeof postback.payload === 'string' &&
    postback.payload.startsWith(STARTER_QUESTION_PAYLOAD_PREFIX)
      ? 'ice_breaker'
      : 'postback';
  const postbackId = readIdentifier(postback.mid);
  if (postbackId !== null) {
    return { eventKind, prefix: 'postback', parts: [postbackId], kindSkipReason: null };
  }
  if (senderId === null) return null;
  return {
    eventKind,
    prefix: 'postback',
    parts: [senderId, readIdentifier(item.timestamp) ?? '', sha256Hex(postback.payload)],
    kindSkipReason: null,
  };
}

/**
 * A read receipt's rule (`messaging_seen`, CV9 — feat-instagram-inbox R11): saved `received` as
 * `seen`, keyed on the newest message she read, for the team inbox; `null` for any other item. A
 * receipt without `read.mid` is never saved (WH8).
 */
function readReceiptRule(item: MetaObject): MessagingRule | 'not_saved' | null {
  const read = asMetaObject(item.read);
  if (read === null) return null;
  const readMessageId = readIdentifier(read.mid);
  if (readMessageId === null) return 'not_saved';
  return { eventKind: 'seen', prefix: 'seen', parts: [readMessageId], kindSkipReason: null };
}

/**
 * The rule of a reaction (`received` — it refreshes her window only, 5.A.10) or an edit (`received`
 * for the team inbox, feat-instagram-inbox R11); `null` for anything else.
 */
function reactionOrEditRule(item: MetaObject): MessagingRule | null {
  const reaction = asMetaObject(item.reaction);
  const reactionMessageId = readIdentifier(reaction?.mid);
  if (reaction !== null && reactionMessageId !== null) {
    const action = readIdentifier(reaction.action) ?? '';
    return {
      eventKind: 'reaction',
      prefix: 'reaction',
      parts: [reactionMessageId, action, readIdentifier(item.timestamp) ?? ''],
      // Taking a reaction back (`unreact`) is no activity of hers: it never refreshes her window.
      kindSkipReason: action === INSTAGRAM_REACTION_REMOVED_ACTION ? 'unsupported' : null,
    };
  }
  const messageEdit = asMetaObject(item.message_edit);
  const editedMessageId = readIdentifier(messageEdit?.mid);
  if (messageEdit !== null && editedMessageId !== null) {
    // Saved `received` for the team inbox, which replaces the text (R11, WC-2) — never an
    // automation's start.
    return {
      eventKind: 'edit',
      prefix: 'edit',
      parts: [editedMessageId, readIdentifier(messageEdit.num_edit) ?? ''],
      kindSkipReason: null,
    };
  }
  return null;
}

/**
 * A `messaging[]` item — or the `value` of a `messages` change (D18), whose `payload` is then the
 * whole change item (5.A.10's `messaging[]` rows).
 */
function classifyMessagingItem({
  item,
  payload,
  accountIds,
  entryTime,
}: ItemClassification & {
  item: MetaObject;
  payload: MetaObject;
}): ClassifiedInstagramWebhookEvent | null {
  const receipt = readReceiptRule(item);
  if (receipt === 'not_saved') return null;
  const senderId = readNestedUserId({ object: item, key: 'sender' });
  const rule: MessagingRule = receipt ??
    messageRule({ item, senderId, accountIds }) ??
    postbackRule({ item, senderId }) ??
    referralRule({ referral: asMetaObject(item.referral), item, senderId }) ??
    reactionOrEditRule(item) ?? {
      // Anything else — an opt-in, a story repost, an item missing the id its kind keys on.
      eventKind: 'unknown',
      prefix: 'messaging',
      parts: [sha256Hex(item)],
      kindSkipReason: 'unsupported',
    };
  let contactInstagramUserId = senderId;
  if (rule.contactIsRecipient === true) {
    const recipientId = readNestedUserId({ object: item, key: 'recipient' });
    contactInstagramUserId = isAccountItself({ instagramId: recipientId, accountIds })
      ? null
      : recipientId;
  }
  return {
    eventKind: rule.eventKind,
    eventKey: buildInstagramWebhookEventKey({ prefix: rule.prefix, parts: rule.parts }),
    kindSkipReason: rule.kindSkipReason,
    contactInstagramUserId,
    occurredAt: readInstagramWebhookTime(item.timestamp) ?? readInstagramWebhookTime(entryTime),
    payload,
    ...(rule.echoMessageId === undefined ? {} : { echoMessageId: rule.echoMessageId }),
    ...(rule.handoffReason === undefined ? {} : { handoffReason: rule.handoffReason }),
  };
}

/**
 * A comment change's comment id: `value.id` (Business Login for Instagram), else `value.comment_id`
 * (the Unified Login / Facebook Login for Business example of Meta's docs); `null` without either.
 */
export function readInstagramWebhookCommentId(value: MetaObject | null): string | null {
  return readIdentifier(value?.id) ?? readIdentifier(value?.comment_id);
}

/** The two comment fields of 5.A.10 and the kind each is saved as. */
const COMMENT_CHANGE_KINDS: Readonly<Record<string, InstagramWebhookEventKind>> = {
  comments: 'comment',
  live_comments: 'live_comment',
};

/** What a saved `mention` event names (feat-instagram-engage IM2): its source, media and comment. */
export interface InstagramWebhookMention {
  source: 'caption' | 'comment';
  instagramMediaId: string;
  /** Exactly for a `comment` mention. */
  instagramCommentId: string | null;
}

/**
 * Reads a saved `mention` event's payload (the `mentions` change item, WC-3): `null` without a media
 * id. Pure; never reads text — Meta sends none.
 */
export function readInstagramWebhookMention(payload: unknown): InstagramWebhookMention | null {
  const ids = readMentionIds(asMetaObject(asMetaObject(payload)?.value));
  if (ids === null) return null;
  return {
    source: ids.commentId === null ? 'caption' : 'comment',
    instagramMediaId: ids.mediaId,
    instagramCommentId: ids.commentId,
  };
}

/**
 * A `mentions` change's ids as Instagram ids (digits, at most 64 — they go into the text read's
 * Graph `fields` and the table's id CHECKs): `null` without a valid media id, or with a comment id
 * that is not one (the change is then not a mention).
 */
function readMentionIds(
  value: MetaObject | null,
): { mediaId: string; commentId: string | null } | null {
  const mediaId = readInstagramWebhookUserId(value?.media_id);
  if (mediaId === null) return null;
  const rawCommentId = value?.comment_id;
  if (rawCommentId === undefined || rawCommentId === null) return { mediaId, commentId: null };
  const commentId = readInstagramWebhookUserId(rawCommentId);
  return commentId === null ? null : { mediaId, commentId };
}

/**
 * A `mentions` change (feat-instagram-engage IM1, IM2): the account @mentioned in another account's
 * caption (`value.media_id`) or comment (`value.media_id` + `value.comment_id`) —
 * `mention:<media_id>[:<comment_id>]`; `null` without a valid media id or with an invalid comment
 * id. Meta names nobody: the writer comes from the text read at intake, so the event carries no
 * contact.
 */
function classifyMentionChange({
  value,
  item,
  occurredAt,
}: {
  value: MetaObject | null;
  item: MetaObject;
  occurredAt: Date | null;
}): ClassifiedInstagramWebhookEvent | null {
  const ids = readMentionIds(value);
  if (ids === null) return null;
  const { mediaId, commentId } = ids;
  return {
    eventKind: 'mention',
    eventKey: buildInstagramWebhookEventKey({
      prefix: 'mention',
      parts: commentId === null ? [mediaId] : [mediaId, commentId],
    }),
    kindSkipReason: null,
    contactInstagramUserId: null,
    occurredAt,
    payload: item,
  };
}

/** What a saved `story_insight` event names (feat-instagram-insights IN4): the story and its numbers. */
export interface InstagramWebhookStoryInsight {
  instagramStoryId: string;
  /** Every numeric field of the change's `value` but `media_id` — whole numbers ≥ 0, as sent. */
  metrics: Record<string, number>;
}

/** The numeric fields of a `story_insights` value but its id — whole numbers ≥ 0 only. */
function readStoryInsightMetrics(value: MetaObject): Record<string, number> {
  const metrics: Record<string, number> = {};
  for (const [name, metric] of Object.entries(value)) {
    if (name === 'media_id') continue;
    if (typeof metric === 'number' && Number.isSafeInteger(metric) && metric >= 0) {
      metrics[name] = metric;
    }
  }
  return metrics;
}

/**
 * Reads a saved `story_insight` event's payload (the `story_insights` change item, WC-3): `null`
 * without a valid story id. Pure. ⚠️ The payload is unverified against Meta (owner test NO1).
 */
export function readInstagramWebhookStoryInsight(
  payload: unknown,
): InstagramWebhookStoryInsight | null {
  const value = asMetaObject(asMetaObject(payload)?.value);
  const instagramStoryId = readInstagramWebhookUserId(value?.media_id);
  if (value === null || instagramStoryId === null) return null;
  return { instagramStoryId, metrics: readStoryInsightMetrics(value) };
}

/**
 * A `story_insights` change (feat-instagram-insights IN4): an ended story's final numbers —
 * `story_insight:<media_id>` `received`, no contact; `null` without a valid story id (the change then
 * falls to `unknown`).
 */
function classifyStoryInsightChange({
  value,
  item,
  occurredAt,
}: {
  value: MetaObject | null;
  item: MetaObject;
  occurredAt: Date | null;
}): ClassifiedInstagramWebhookEvent | null {
  const instagramStoryId = readInstagramWebhookUserId(value?.media_id);
  if (instagramStoryId === null) return null;
  return {
    eventKind: 'story_insight',
    eventKey: buildInstagramWebhookEventKey({ prefix: 'story_insight', parts: [instagramStoryId] }),
    kindSkipReason: null,
    contactInstagramUserId: null,
    occurredAt,
    payload: item,
  };
}

/**
 * A `comments` or `live_comments` change with a comment id → its event (skipped `own_comment` when the
 * account wrote it, WH8, P24); `null` for any other field or a change without its comment id.
 */
function classifyCommentChange({
  field,
  value,
  item,
  accountIds,
  occurredAt,
}: {
  field: string;
  value: MetaObject | null;
  item: MetaObject;
  accountIds: ItemClassification['accountIds'];
  occurredAt: Date | null;
}): ClassifiedInstagramWebhookEvent | null {
  const commentKind = Object.hasOwn(COMMENT_CHANGE_KINDS, field)
    ? COMMENT_CHANGE_KINDS[field]
    : undefined;
  if (value === null || commentKind === undefined) return null;
  const commentId = readInstagramWebhookCommentId(value);
  if (commentId === null) return null;
  const fromId = readNestedUserId({ object: value, key: 'from' });
  // The account's own comment — its public reply comes back as a comment change (WH8, P24).
  const isOwnComment = isAccountItself({ instagramId: fromId, accountIds });
  return {
    eventKind: commentKind,
    eventKey: buildInstagramWebhookEventKey({ prefix: commentKind, parts: [commentId] }),
    kindSkipReason: isOwnComment ? 'own_comment' : null,
    contactInstagramUserId: isOwnComment ? null : fromId,
    occurredAt,
    payload: item,
  };
}

/**
 * A `changes[]` item: a comment or a Live comment, a `messages` change (a DM, D18), a `mentions`
 * change, a `story_insights` change, or any other field.
 */
function classifyChangeItem({
  item,
  accountIds,
  entryTime,
}: ItemClassification & { item: MetaObject }): ClassifiedInstagramWebhookEvent | null {
  const field = typeof item.field === 'string' ? item.field : '';
  const value = asMetaObject(item.value);
  if (field === 'messages' && value !== null) {
    return classifyMessagingItem({ item: value, payload: item, accountIds, entryTime });
  }
  const occurredAt =
    readInstagramWebhookTime(value?.timestamp) ?? readInstagramWebhookTime(entryTime);
  if (field === 'mentions') {
    const mention = classifyMentionChange({ value, item, occurredAt });
    if (mention !== null) return mention;
  }
  if (field === 'story_insights') {
    const storyInsight = classifyStoryInsightChange({ value, item, occurredAt });
    if (storyInsight !== null) return storyInsight;
  }
  const comment = classifyCommentChange({ field, value, item, accountIds, occurredAt });
  if (comment !== null) return comment;
  return {
    eventKind: 'unknown',
    eventKey: buildInstagramWebhookEventKey({
      prefix: 'change',
      parts: [field, sha256Hex(item.value)],
    }),
    kindSkipReason: 'unsupported',
    contactInstagramUserId: null,
    occurredAt,
    payload: item,
  };
}

/**
 * Gives one delivery item its kind, key, skip reason, contact and time (feat-instagram-dm-sending
 * routes-final § 5.A.10, WH8, WHC5) — the one pure classifier the receiver saves events by; `null`
 * for a read receipt without the message id it read, which is never saved.
 *
 * @remarks
 * - **Algorithm:** a `changes[]` item — `comments` → `comment:<value.id>` (`value.comment_id` under
 *   Unified Login), `live_comments` → `live_comment:<value.id>` (either skipped `own_comment` when `from.id` is the account itself,
 *   P24), `messages` → read as a `messaging[]` item (D18), `mentions` → `mention:<media_id>` or
 *   `mention:<media_id>:<comment_id>` `received`, no contact (feat-instagram-engage IM1; without a
 *   media id it falls to the next rule), `story_insights` → `story_insight:<media_id>` `received`, no
 *   contact (feat-instagram-insights IN4; without a media id it falls to the next rule), any other field →
 *   `change:<field>:<SHA-256 of value>`, skipped `unsupported`. A `messaging[]` item — a read
 *   receipt → `seen:<read.mid>` `received` (feat-instagram-inbox R11; without `read.mid` → `null`); a message (a handoff notice — `admin_text` / `handoff_reason` →
 *   `handoff:<mid>` skipped `unsupported`; `is_echo`, `is_self` or sent by the account → `echo:<mid>`
 *   `received`, carrying `echoMessageId` for the own-message drop; `is_deleted` → `unsent`
 *   `deleted:<mid>` `received` (R11) and `is_unsupported` → `unsupported:<mid>` skipped `unsupported`; a `referral` →
 *   `referral` (her text rides on it to the dispatch); `reply_to.story.id` → `story_reply`; a
 *   `story_mention` attachment → `story_mention`; a `share` / `ig_post` / `ig_reel` / `reel` attachment →
 *   `shared_post`;
 *   else `message` — all but the referral keyed `message:<mid>`), a postback (`ice_breaker` when its
 *   payload starts `starter:`, else `postback`; `postback:<mid>`, or without `mid`
 *   `postback:<sender>:<timestamp>:<SHA-256 of payload>`), a `messaging_referral` →
 *   `referral:<sender>:<timestamp>:<SHA-256 of ref and source>`, a reaction →
 *   `reaction:<mid>:<action>:<timestamp>` `received` (an `unreact` skipped `unsupported`), `edit:<mid>:<num_edit>` `received` (R11),
 *   anything else (a story repost, an opt-in) `messaging:<SHA-256 of item>` skipped `unsupported`.
 *   Keys longer than 512 characters become `<prefix>:sha256:<hash of parts>`.
 * - **Failure modes:** none — every object item but a receipt without its id gets a kind; an item missing the
 *   id its kind keys on falls to `unknown` / `unsupported`.
 * - **Side effects:** none; pure. It never reads or logs message text — only ids, flags and hashes.
 * - **Notes:** keys are unique per account, never across accounts (the key table's key includes the
 *   account) — so two connected accounts messaging each other save an echo on one and a message on
 *   the other. Whether an echo is one of our own sent messages, and the switch-off skip reason, are
 *   the receiver's (WH9, WH3), not the classifier's.
 */
export function classifyInstagramWebhookItem({
  source,
  item,
  accountIds,
  entryTime,
}: InstagramWebhookEntryItem & ItemClassification): ClassifiedInstagramWebhookEvent | null {
  return source === 'changes'
    ? classifyChangeItem({ item, accountIds, entryTime })
    : classifyMessagingItem({ item, payload: item, accountIds, entryTime });
}

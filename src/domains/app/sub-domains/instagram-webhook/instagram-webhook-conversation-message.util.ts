import { INSTAGRAM_OPAQUE_ID_MAX_LENGTH } from '@/shared/constants/instagram.constants.js';
import {
  INSTAGRAM_CONVERSATION_MESSAGE_ATTACHMENTS_MAX,
  INSTAGRAM_CONVERSATION_MESSAGE_TEXT_MAX_CHARACTERS,
  type InstagramConversationMessageKind,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.constants.js';
import type { InstagramConversationMessageAttachment } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.schema.js';
import type { InboundInstagramConversationMessage } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.types.js';

/** A JSON object as Meta sent it. */
type MetaObject = Record<string, unknown>;

/** The longest Meta file link kept (a CDN URL); a longer one is dropped, never stored cut. */
const META_URL_MAX_LENGTH = 2048;

/** The conversation message kind of each Meta attachment type a plain message carries. */
const KIND_OF_ATTACHMENT_TYPE: Readonly<Record<string, InstagramConversationMessageKind>> = {
  image: 'image',
  video: 'video',
  audio: 'audio',
  file: 'file',
  share: 'shared_post',
  ig_reel: 'shared_post',
  reel: 'shared_post',
  ig_post: 'shared_post',
  story_mention: 'story_mention',
};

/** The saved event kinds whose item is a message of hers (the messaging item's `message`). */
const MESSAGE_EVENT_KINDS: Readonly<Record<string, InstagramConversationMessageKind | null>> = {
  message: null,
  story_reply: 'story_reply',
  story_mention: 'story_mention',
  shared_post: 'shared_post',
  referral: 'referral',
};

/** `value` as a JSON object, or `null`. */
function asMetaObject(value: unknown): MetaObject | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as MetaObject)
    : null;
}

/** An opaque Meta id (C-D16): a non-empty string or number within the column, else `null`. */
function readOpaqueId(value: unknown): string | null {
  const id = typeof value === 'number' && Number.isFinite(value) ? String(value) : value;
  return typeof id === 'string' && id.length > 0 && id.length <= INSTAGRAM_OPAQUE_ID_MAX_LENGTH
    ? id
    : null;
}

/** Her text, cut to the column's characters (whole characters), or `null` when empty. */
function readMessageText(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  const characters = Array.from(value);
  return characters.length <= INSTAGRAM_CONVERSATION_MESSAGE_TEXT_MAX_CHARACTERS
    ? value
    : characters.slice(0, INSTAGRAM_CONVERSATION_MESSAGE_TEXT_MAX_CHARACTERS).join('');
}

/** The messaging item: the payload itself, or a `messages` change's `value` (D18). */
function readMessagingItem(payload: MetaObject): MetaObject {
  const changeValue = payload.field === 'messages' ? asMetaObject(payload.value) : null;
  return changeValue ?? payload;
}

/** A message's files: Meta's type and link (at most the column's 10; links over 2 KB dropped). */
function readAttachments(message: MetaObject): InstagramConversationMessageAttachment[] {
  const attachments = Array.isArray(message.attachments) ? message.attachments : [];
  return attachments.slice(0, INSTAGRAM_CONVERSATION_MESSAGE_ATTACHMENTS_MAX).flatMap((value) => {
    const attachment = asMetaObject(value);
    if (attachment === null || typeof attachment.type !== 'string') return [];
    const url = asMetaObject(attachment.payload)?.url;
    return [
      {
        type: attachment.type.slice(0, 32),
        upload_id: null,
        meta_url: typeof url === 'string' && url.length <= META_URL_MAX_LENGTH ? url : null,
        meta_url_expires_at: null,
      },
    ];
  });
}

/** A plain message's kind from its first file, else `text`. */
function kindOfPlainMessage(
  attachments: InstagramConversationMessageAttachment[],
): InstagramConversationMessageKind {
  const first = attachments[0];
  if (first === undefined) return 'text';
  return KIND_OF_ATTACHMENT_TYPE[first.type] ?? 'file';
}

/**
 * Reads the conversation message one saved inbound event carries (feat-instagram-inbox CVC2 — the
 * intake's write, ROUTE row R8): her message (Meta's `mid`, text, files, the message it answers),
 * a button or starter-question tap (`button_tap` with the button's title), or a reaction (the emoji
 * and the message it reacts to). `null` for an event that is no message of hers (a comment, an
 * echo, a `messaging_referral` without a message).
 *
 * @remarks
 * - **Algorithm:** the messaging item (a `messages` change's `value`, D18), then by saved kind.
 * - **Failure modes:** none — a value that does not fit is dropped (bounded in code, the CHECKs
 *   are the backstop): a text past 2,200 characters is cut, an id past 1,024 or a link past 2 KB is
 *   left out.
 * - **Side effects:** none; pure. Never logs — the payload holds personal data (K2).
 * - **Notes:** ⚠️ the reaction's emoji field (`emoji`, else `reaction`) is owner test I1.
 */
export function readInstagramWebhookConversationMessage({
  eventKind,
  payload,
}: {
  eventKind: string;
  payload: unknown;
}): InboundInstagramConversationMessage | null {
  const object = asMetaObject(payload);
  if (object === null) return null;
  const item = readMessagingItem(object);
  if (eventKind === 'postback' || eventKind === 'ice_breaker') {
    const postback = asMetaObject(item.postback);
    if (postback === null) return null;
    return {
      metaMessageId: readOpaqueId(postback.mid),
      kind: 'button_tap',
      text: readMessageText(postback.title),
      attachments: [],
      replyToMetaMessageId: null,
      reaction: null,
    };
  }
  if (eventKind === 'reaction') {
    const reaction = asMetaObject(item.reaction);
    const target = readOpaqueId(reaction?.mid);
    const emoji = reaction?.emoji ?? reaction?.reaction;
    if (target === null || typeof emoji !== 'string' || emoji.length === 0) return null;
    return {
      metaMessageId: null,
      kind: 'reaction',
      text: null,
      attachments: [],
      replyToMetaMessageId: null,
      reaction: { emoji: emoji.slice(0, 32), target_meta_message_id: target },
    };
  }
  if (!Object.hasOwn(MESSAGE_EVENT_KINDS, eventKind)) return null;
  const message = asMetaObject(item.message);
  if (message === null) return null;
  const attachments = readAttachments(message);
  return {
    metaMessageId: readOpaqueId(message.mid),
    kind: MESSAGE_EVENT_KINDS[eventKind] ?? kindOfPlainMessage(attachments),
    text: readMessageText(message.text),
    attachments,
    replyToMetaMessageId: readOpaqueId(asMetaObject(message.reply_to)?.mid),
    reaction: null,
  };
}

/**
 * The text of a stored echo (the account's own message to her), or `null` — the Instagram-app
 * message the intake writes when the echo is not ours (CV4).
 *
 * @remarks
 * Algorithm: the messaging item's `message.text`, cut as {@link readInstagramWebhookConversationMessage}
 * cuts it. Failure modes: none. Side effects: none; pure, never logs.
 */
export function readInstagramWebhookEchoText(payload: unknown): string | null {
  const object = asMetaObject(payload);
  if (object === null) return null;
  return readMessageText(asMetaObject(readMessagingItem(object).message)?.text);
}

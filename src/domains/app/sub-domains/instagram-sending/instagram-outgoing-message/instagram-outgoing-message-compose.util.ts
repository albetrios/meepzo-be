import type {
  AutomationMessageVersion,
  AutomationSteps,
} from '@/domains/app/sub-domains/automation/automation-steps.dto.js';
import { messageVersionOf } from '@/domains/app/sub-domains/automation/automation-message-version.util.js';
import { AUTOMATION_MESSAGE_KEYS } from '@/domains/app/sub-domains/automation/automation-run/automation-run.constants.js';
import {
  AUTOMATION_BUTTON_TEXT_MAX_LENGTH,
  AUTOMATION_CARD_TEXT_MAX_LENGTH,
  AUTOMATION_MESSAGE_TEXT_MAX_BYTES,
} from '@/domains/app/sub-domains/automation/automation.constants.js';
import type { InstagramOutgoingMessage } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import {
  TRACKED_LINK_TARGET_URL_MAX_LENGTH,
  TRACKED_LINK_TARGET_URL_PATTERN,
} from '@/domains/app/sub-domains/tracked-link/tracked-link.constants.js';
import type {
  InstagramConversationMessageSentButton,
  InstagramConversationMessageSentCard,
  InstagramConversationMessageSentContent,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.schema.js';
import type { InstagramOutgoingMessageRow } from './instagram-outgoing-message.repository.js';

/**
 * Whether a list or broadcast message is skipped `replied` (feat-automation-messages AS6, M-D9): the
 * message carries `condition: no_reply` and her last DM, story reply or tap
 * (`contact_activity.last_direct_message_received_at`) is newer than the waiting row — saved the
 * moment the previous message came back `sent`, as the nudge's `answered` check reads it.
 *
 * @remarks
 * Pure. Any other message type, a message no longer in the list (the composer skips it
 * `cancelled_by_owner`), `always`, or no DM newer than the row → `false`. A reaction or "seen"
 * never moves `last_direct_message_received_at`, so it never skips.
 */
export function isSkippedAsReplied({
  message,
  steps,
  lastDirectMessageReceivedAt,
}: {
  message: Pick<InstagramOutgoingMessageRow, 'message_type' | 'message_number' | 'created_at'>;
  /** The automation's `steps` now; a broadcast's `{ messages }`. */
  steps: Pick<AutomationSteps, 'messages'>;
  lastDirectMessageReceivedAt: Date | null;
}): boolean {
  if (message.message_type !== 'message' && message.message_type !== 'broadcast') return false;
  const listMessage = steps.messages?.[indexOf(message.message_number)];
  return (
    listMessage?.condition === 'no_reply' &&
    lastDirectMessageReceivedAt !== null &&
    lastDirectMessageReceivedAt.getTime() > message.created_at.getTime()
  );
}

/** The account's profile address a follow ask's first button opens. */
const INSTAGRAM_PROFILE_URL = 'https://www.instagram.com/';

/** The `{name}` placeholder of a text (plan §5.6, D30). */
const NAME_PLACEHOLDER = /\{name\}/g;

/** What one waiting message is composed from, read at the last moment (plan §24.4). */
export interface InstagramComposeInput {
  message: Pick<
    InstagramOutgoingMessageRow,
    'message_type' | 'message_number' | 'message_kind' | 'version_number' | 'wording_number'
  >;
  /** The automation's `steps` now (a live edit is sent as edited); a broadcast's `{ messages }`. */
  steps: AutomationSteps;
  /** Her name, else her username, else `null` (`{name}` is then left out). */
  contactName: string | null;
  /**
   * The sending account's stored Instagram username (`app.instagram_accounts.username` of the
   * message's own channel account), as stored — the follow ask's profile button
   * `https://www.instagram.com/<username>`; never its display name (`@<username>`, a label).
   * `null` only once a revoked account's profile is erased (fix-profile-button-link F-D11, F-D12).
   */
  accountUsername: string | null;
  /** The "sends your next step" postback (`<aut_…>::<run_…>`; a broadcast's `<brc_…>::<igm_…>`). */
  buttonPayload: string;
  /** The account's newest post id, for a `post` message of `newest`; `null` when unknown. */
  newestMediaId: string | null;
  /** The English default texts (`AUTOMATION_MESSAGE_KEYS`) — `i18next` in the worker. */
  translate: (key: string) => string;
  /**
   * Each usable card picture's link by its upload public id — the upload's presigned GET, read by the
   * compose service before this pure step (feat-automation-messages AS5, M-D22). A card whose
   * `image_upload_id` is missing here goes without its picture; none given — no card has one.
   */
  cardImageUrls?: ReadonlyMap<string, string> | undefined;
  /**
   * The URL sent for an owner-typed link (A4 TL5): given its slot (`button_<n>`, `card_<n>`, 1-based)
   * and the owner's URL, the URL to put in the message — the tracked link `<base>/l/<code>`, or the
   * URL itself. Absent — every URL goes as the owner typed it. Never called for the follow ask's
   * profile button (our own link).
   */
  linkFor?: ((link: InstagramComposedLink) => string) | undefined;
}

/** An owner-typed URL of a composed message and its slot (A4 TL5). */
export interface InstagramComposedLink {
  slot: string;
  url: string;
}

const TRACKABLE_URL_REGULAR_EXPRESSION = new RegExp(TRACKED_LINK_TARGET_URL_PATTERN, 'i');

/** The URL to send for an owner link: through `linkFor` when given, else unchanged. */
function ownerLink({
  input,
  slot,
  url,
}: {
  input: InstagramComposeInput;
  slot: string;
  url: string;
}): string {
  return input.linkFor === undefined ? url : input.linkFor({ slot, url });
}

/**
 * The redirect target stored for an owner-typed URL, or `null` when it is not tracked: it must parse
 * as an `http(s)` URL, and the stored form is the parsed `href` — percent-encoded ASCII, so the
 * redirect's `Location` header always accepts it (a raw non-ASCII or CR/LF URL would make every
 * open fail) — at most 2,048 characters and matching the table's CHECK.
 */
function trackableTargetUrl(url: string): string | null {
  if (!URL.canParse(url)) return null;
  const parsed = new URL(url);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const targetUrl = parsed.href;
  return targetUrl.length <= TRACKED_LINK_TARGET_URL_MAX_LENGTH &&
    TRACKABLE_URL_REGULAR_EXPRESSION.test(targetUrl)
    ? targetUrl
    : null;
}

/**
 * The owner-typed URLs a message would send that can be tracked (A4 TL5): `http(s)` URLs that parse,
 * stored in their encoded form, at most 2,048 characters — text buttons, the hello's link buttons,
 * the cards' links — by slot.
 *
 * @remarks
 * Pure: composes the message once with a recording `linkFor` (the URLs unchanged). A skipped message
 * or one with no such URL → `[]`. Any other URL (`mailto:`, `tel:`, an Instagram deep link, one
 * that does not parse) is left out, so it is sent untouched.
 */
export function listTrackableInstagramLinks(input: InstagramComposeInput): InstagramComposedLink[] {
  const found: InstagramComposedLink[] = [];
  composeInstagramMessage({
    ...input,
    linkFor: (link) => {
      const targetUrl = trackableTargetUrl(link.url);
      if (targetUrl !== null) found.push({ ...link, url: targetUrl });
      return link.url;
    },
  });
  return found;
}

/**
 * A composed message: `skip` (its step is gone from the automation — the reason), or the call's
 * `message` built for the file's Meta id when it has one (`uploadPublicId`), and what it sends beyond
 * the text (`content`, A4 IX1–IX2 — the inbox's `sent_content`).
 */
export type InstagramComposedMessage =
  | { kind: 'skip'; reason: 'cancelled_by_owner' }
  | {
      kind: 'send';
      uploadPublicId: string | null;
      build: (attachmentId: string | null) => InstagramOutgoingMessage;
      /**
       * The buttons, quick replies or cards sent, with the version drawn and the owner's original
       * URLs (never `/l/…`); `null` for a text-only, question, file or post message.
       */
      content: InstagramConversationMessageSentContent | null;
    };

/**
 * The most a filled text may hold where Meta refuses more: UTF-8 bytes (a plain text, 1,000) and
 * UTF-16 characters (a button template's text, 640; a card's title or line, 80).
 */
export interface InstagramTextLimit {
  maxBytes?: number;
  maxLength?: number;
}

/** Fills `{name}` in one text, cut to `limit` (a plain text's by default). */
type FillText = (input: { text: string; limit?: InstagramTextLimit }) => string;

/** A plain text's limit (`AUTOMATION_MESSAGE_TEXT_MAX_BYTES`). */
const PLAIN_TEXT_LIMIT: InstagramTextLimit = { maxBytes: AUTOMATION_MESSAGE_TEXT_MAX_BYTES };

/** A button template's text limit — both, as a hello without buttons is checked by length too. */
const BUTTON_TEXT_LIMIT: InstagramTextLimit = {
  maxBytes: AUTOMATION_MESSAGE_TEXT_MAX_BYTES,
  maxLength: AUTOMATION_BUTTON_TEXT_MAX_LENGTH,
};

/** A card's title or line limit. */
const CARD_TEXT_LIMIT: InstagramTextLimit = { maxLength: AUTOMATION_CARD_TEXT_MAX_LENGTH };

/** User-perceived characters, so a cut never splits an emoji or a letter and its marks. */
const GRAPHEME_SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** The longest start of `name` — whole graphemes — of at most `maxBytes` and `maxLength`. */
function cutName({
  name,
  maxBytes,
  maxLength,
}: {
  name: string;
  maxBytes: number;
  maxLength: number;
}): string {
  let cut = '';
  for (const { segment } of GRAPHEME_SEGMENTER.segment(name)) {
    const next = cut + segment;
    if (Buffer.byteLength(next, 'utf8') > maxBytes || next.length > maxLength) break;
    cut = next;
  }
  return cut.trimEnd();
}

/**
 * Fills `{name}` (plan §5.6 table: her name, else her username; neither — the word is left out,
 * with the space or punctuation around it tidied), cut to fit `limit`.
 *
 * @remarks
 * Pure. The go-live check counts `{name}` as its 6 written characters, so a saved text at the limit
 * plus a long name would be refused by Meta (`bad_text` — 5 in a row stop the automation): with a
 * `limit`, each `{name}` gets an equal share of the room left and her name is cut to it at a
 * grapheme boundary; a name with no whole grapheme in the room is left out as for no name.
 */
export function fillInstagramName({
  text,
  name,
  limit = {},
}: {
  text: string;
  name: string | null;
  limit?: InstagramTextLimit;
}): string {
  const placeholderCount = text.match(NAME_PLACEHOLDER)?.length ?? 0;
  let filledName = name ?? '';
  if (placeholderCount > 0 && filledName.length > 0) {
    const withoutName = text.replace(NAME_PLACEHOLDER, '');
    const share = ({ max, used }: { max: number | undefined; used: number }) =>
      max === undefined ? Number.POSITIVE_INFINITY : Math.floor((max - used) / placeholderCount);
    filledName = cutName({
      name: filledName,
      maxBytes: share({ max: limit.maxBytes, used: Buffer.byteLength(withoutName, 'utf8') }),
      maxLength: share({ max: limit.maxLength, used: withoutName.length }),
    });
  }
  if (filledName.length > 0) return text.replace(NAME_PLACEHOLDER, filledName);
  return text
    .replace(NAME_PLACEHOLDER, '')
    .replace(/ {2,}/g, ' ')
    .replace(/ ([,!?.])/g, '$1')
    .trim();
}

/** A text message, or a button template when it has buttons. */
function textWithButtons({
  text,
  buttons,
}: {
  text: string;
  buttons: readonly Readonly<Record<string, unknown>>[];
}): InstagramOutgoingMessage {
  if (buttons.length === 0) return { text };
  return {
    attachment: {
      type: 'template',
      payload: { template_type: 'button', text, buttons },
    },
  };
}

/** A fixed message (no file), with what it sends beyond the text (`null` — nothing). */
function fixed({
  message,
  content = null,
}: {
  message: InstagramOutgoingMessage;
  content?: InstagramConversationMessageSentContent | null;
}): InstagramComposedMessage {
  return { kind: 'send', uploadPublicId: null, build: () => message, content };
}

/**
 * The `sent_content` of a message with buttons (A4 IX2): the drawn version and the buttons, each
 * with its title and, for a link, the owner's URL; `null` when there are none.
 */
function buttonsContent({
  versionNumber,
  buttons,
}: {
  versionNumber: number | null;
  buttons: InstagramConversationMessageSentButton[];
}): InstagramConversationMessageSentContent | null {
  return buttons.length === 0 ? null : { version_number: versionNumber, buttons };
}

/**
 * The email or phone question as plain text (fix-meta-unified-login F2): Meta disabled the
 * `user_email` / `user_phone_number` quick replies for Instagram messaging on 5 Oct 2026, so the
 * question goes without a button and her typed answer is read as before.
 */
function question(text: string): InstagramComposedMessage {
  return fixed({ message: { text } });
}

/** The version a message was saved with (1-based; none → the first). */
function indexOf(number: number | null): number {
  return Math.max((number ?? 1) - 1, 0);
}

/**
 * Builds the Meta `message` of one waiting message from its automation's steps (feat-instagram-dm-
 * sending routes-final § 6.B.10 — the text read at the last moment; plan §5.6, §18.5, §28.1 step
 * 10): the hello (and its nudge) as text with up to 3 buttons, the follow ask, the email and phone
 * questions with Instagram's button (and the plain-text fallback), and each message-list kind — a
 * text with link buttons, quick replies, cards (each picture by its passed link), a file by its upload (image, voice note, PDF; a
 * text's picture is its own `image` row), or a post (`MEDIA_SHARE`). `{name}` is filled in, her
 * name cut to keep each text within Meta's limit for it; an empty question wording takes the
 * default text.
 *
 * @remarks
 * Pure. A step or message no longer in the automation → `skip` · `cancelled_by_owner` (a live edit
 * cancels its waiting rows in its commit, AU12 — this is the race after the claim). A broadcast
 * message (R45) is composed as a list message from the broadcast's `messages`.
 */
export function composeInstagramMessage(input: InstagramComposeInput): InstagramComposedMessage {
  const { message, steps } = input;
  const fill: FillText = ({ text, limit = PLAIN_TEXT_LIMIT }) =>
    fillInstagramName({ text, name: input.contactName, limit });
  const nextButton = (title: string) => ({
    type: 'postback',
    title,
    payload: input.buttonPayload,
  });
  switch (message.message_type) {
    case 'opening_message':
    case 'nudge': {
      const version = steps.hello?.versions[indexOf(message.version_number)];
      if (version === undefined) return { kind: 'skip', reason: 'cancelled_by_owner' };
      return fixed({
        message: textWithButtons({
          text: fill({ text: version.text, limit: BUTTON_TEXT_LIMIT }),
          buttons: version.buttons.map((button, index) =>
            button.action === 'link'
              ? {
                  type: 'web_url',
                  title: button.title,
                  url: ownerLink({ input, slot: `button_${index + 1}`, url: button.url ?? '' }),
                }
              : nextButton(button.title),
          ),
        }),
        content: buttonsContent({
          versionNumber: message.version_number,
          buttons: version.buttons.map((button) =>
            button.action === 'link'
              ? { title: button.title, kind: 'url', url: button.url ?? '' }
              : { title: button.title, kind: 'tap' },
          ),
        }),
      });
    }
    case 'follow_request': {
      const version = steps.follow?.versions[indexOf(message.version_number)];
      if (version === undefined) return { kind: 'skip', reason: 'cancelled_by_owner' };
      const profileUrl = `${INSTAGRAM_PROFILE_URL}${input.accountUsername ?? ''}`;
      return fixed({
        message: textWithButtons({
          text: fill({ text: version.text, limit: BUTTON_TEXT_LIMIT }),
          buttons: [
            { type: 'web_url', title: version.profile_button_title, url: profileUrl },
            nextButton(version.following_button_title),
          ],
        }),
        content: buttonsContent({
          versionNumber: message.version_number,
          buttons: [
            { title: version.profile_button_title, kind: 'url', url: profileUrl },
            { title: version.following_button_title, kind: 'tap' },
          ],
        }),
      });
    }
    case 'email_question':
    case 'phone_question': {
      return composeQuestionMessage({
        input,
        isEmail: message.message_type === 'email_question',
        fill,
      });
    }
    case 'invalid_email':
      return question(input.translate(AUTOMATION_MESSAGE_KEYS.invalidEmail));
    case 'message':
    case 'broadcast': {
      // A broadcast's messages are the automation's message-list shape (BC8): the caller passes
      // them as `steps.messages` (ROUTE row R45).
      const stepMessage = steps.messages?.[indexOf(message.message_number)];
      if (stepMessage === undefined) return { kind: 'skip', reason: 'cancelled_by_owner' };
      // The row's version (feat-automation-messages AS4); one a live edit removed is skipped.
      const listMessage = messageVersionOf({
        message: stepMessage,
        versionNumber: message.version_number ?? 1,
      });
      if (listMessage === null) return { kind: 'skip', reason: 'cancelled_by_owner' };
      return composeListMessage({ input, listMessage, fill });
    }
    default:
      return { kind: 'skip', reason: 'cancelled_by_owner' };
  }
}

/** The email or phone question: its wording (filled), else the default text for that question. */
function composeQuestionMessage({
  input,
  isEmail,
  fill,
}: {
  input: InstagramComposeInput;
  isEmail: boolean;
  fill: FillText;
}): InstagramComposedMessage {
  const step = isEmail ? input.steps.email : input.steps.phone;
  const wording = step?.wordings[indexOf(input.message.wording_number)];
  if (wording !== undefined && wording.trim().length > 0) {
    return question(fill({ text: wording }));
  }
  const defaultKey = isEmail
    ? AUTOMATION_MESSAGE_KEYS.emailQuestion
    : AUTOMATION_MESSAGE_KEYS.phoneQuestion;
  return question(input.translate(defaultKey));
}

/**
 * A cards message (Meta's generic template — each picture by its passed link, AS5; a card's link as
 * its one button), and what it sent (IX2): the titles and lines as filled, the owner's own links.
 */
function composeCardsMessage({
  input,
  cards,
  fill,
}: {
  input: InstagramComposeInput;
  cards: Extract<AutomationMessageVersion, { kind: 'cards' }>['cards'];
  fill: FillText;
}): InstagramComposedMessage {
  const buttonTitle = (title: string | undefined) =>
    title ?? input.translate(AUTOMATION_MESSAGE_KEYS.linkButtonTitle);
  const sentCards: InstagramConversationMessageSentCard[] = cards.map((card) => ({
    title: fill({ text: card.title, limit: CARD_TEXT_LIMIT }),
    ...(card.subtitle === undefined
      ? {}
      : { subtitle: fill({ text: card.subtitle, limit: CARD_TEXT_LIMIT }) }),
    ...(card.image_upload_id === undefined ? {} : { image_upload_id: card.image_upload_id }),
    ...(card.url === undefined
      ? {}
      : {
          url: card.url,
          buttons: [{ title: buttonTitle(card.button_title), kind: 'url', url: card.url }],
        }),
  }));
  return fixed({
    message: {
      attachment: {
        type: 'template',
        payload: {
          template_type: 'generic',
          elements: cards.map((card, cardIndex) => {
            // The picture by its link (Meta's generic template takes `image_url` only, AS5).
            const imageUrl =
              card.image_upload_id === undefined
                ? undefined
                : input.cardImageUrls?.get(card.image_upload_id);
            return {
              title: fill({ text: card.title, limit: CARD_TEXT_LIMIT }),
              ...(imageUrl === undefined ? {} : { image_url: imageUrl }),
              ...(card.subtitle === undefined
                ? {}
                : { subtitle: fill({ text: card.subtitle, limit: CARD_TEXT_LIMIT }) }),
              ...(card.url === undefined
                ? {}
                : {
                    buttons: [
                      {
                        type: 'web_url',
                        title: buttonTitle(card.button_title),
                        url: ownerLink({ input, slot: `card_${cardIndex + 1}`, url: card.url }),
                      },
                    ],
                  }),
            };
          }),
        },
      },
    },
    content:
      sentCards.length === 0
        ? null
        : { version_number: input.message.version_number, cards: sentCards },
  });
}

/** One version of a list message by its row's kind (plan §18.5; a text's picture is its `image` row). */
function composeListMessage({
  input,
  listMessage,
  fill,
}: {
  input: InstagramComposeInput;
  listMessage: AutomationMessageVersion;
  fill: FillText;
}): InstagramComposedMessage {
  const kind = input.message.message_kind;
  const file = ({
    type,
    uploadPublicId,
  }: {
    type: 'image' | 'audio' | 'file';
    uploadPublicId: string | undefined;
  }) =>
    uploadPublicId === undefined
      ? ({ kind: 'skip', reason: 'cancelled_by_owner' } as const)
      : ({
          kind: 'send',
          uploadPublicId,
          build: (attachmentId: string | null) => ({
            attachment: { type, payload: { attachment_id: attachmentId ?? '' } },
          }),
          content: null,
        } as const);
  const versionNumber = input.message.version_number;
  const linkButtonTitle = (title: string | undefined) =>
    title !== undefined && title.length > 0
      ? title
      : input.translate(AUTOMATION_MESSAGE_KEYS.linkButtonTitle);
  switch (listMessage.kind) {
    case 'text': {
      if (kind === 'image')
        return file({ type: 'image', uploadPublicId: listMessage.image_upload_id });
      const buttons = listMessage.buttons ?? [];
      return fixed({
        message: textWithButtons({
          text: fill({
            text: listMessage.text,
            limit: buttons.length > 0 ? BUTTON_TEXT_LIMIT : PLAIN_TEXT_LIMIT,
          }),
          buttons: buttons.map((button, index) => ({
            type: 'web_url',
            title: linkButtonTitle(button.title),
            url: ownerLink({ input, slot: `button_${index + 1}`, url: button.url }),
          })),
        }),
        content: buttonsContent({
          versionNumber,
          buttons: buttons.map((button) => ({
            title: linkButtonTitle(button.title),
            kind: 'url',
            url: button.url,
          })),
        }),
      });
    }
    case 'quick_replies':
      return fixed({
        message: {
          text: fill({ text: listMessage.text }),
          quick_replies: listMessage.replies.map((title) => ({
            content_type: 'text',
            title,
            payload: input.buttonPayload,
          })),
        },
        content:
          listMessage.replies.length === 0
            ? null
            : {
                version_number: versionNumber,
                quick_replies: listMessage.replies.map((title) => ({ title })),
              },
      });
    case 'cards':
      return composeCardsMessage({ input, cards: listMessage.cards, fill });
    case 'image':
    case 'audio':
    case 'file':
      return file({ type: listMessage.kind, uploadPublicId: listMessage.upload_id });
    case 'post': {
      const mediaId =
        listMessage.media_id === 'newest' ? input.newestMediaId : listMessage.media_id;
      if (mediaId === null) return { kind: 'skip', reason: 'cancelled_by_owner' };
      return fixed({ message: { attachment: { type: 'MEDIA_SHARE', payload: { id: mediaId } } } });
    }
    default:
      return { kind: 'skip', reason: 'cancelled_by_owner' };
  }
}

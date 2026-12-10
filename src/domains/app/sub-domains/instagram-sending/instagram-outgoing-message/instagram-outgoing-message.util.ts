import { isContactChatWindowOpen } from '@/domains/app/sub-domains/contact/contact-chat-window.util.js';
import { createHash } from 'node:crypto';
import type {
  ChannelMessageResult,
  ChannelMessageStep,
  SaveWaitingMessageInput,
} from '@/domains/app/app.channel-ports.js';
import type { InstagramSendLane } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js';
import {
  INSTAGRAM_DIRECT_MESSAGE_TYPES,
  INSTAGRAM_MESSAGE_TYPE_OF_STEP,
  type InstagramOutgoingMessageChannel,
  type InstagramOutgoingMessageFinalStatus,
  type InstagramOutgoingMessageType,
} from './instagram-outgoing-message.constants.js';

/** Where a waiting message goes (SN22): its type, lane, delivery channel and whether it counts. */
export interface InstagramOutgoingMessagePlace {
  kind: 'place';
  messageType: InstagramOutgoingMessageType;
  lane: InstagramSendLane;
  channel: InstagramOutgoingMessageChannel | null;
  isCountedAsDirectMessage: boolean;
}

/** A message that can never go (AU35's `skipped` answer): her window is closed for a DM. */
export interface InstagramOutgoingMessageNoPlace {
  kind: 'skip';
  reason: 'window_closed';
}

/**
 * Whether her standard window is open at `now` (D8): her last DM, story reply or tap + 24 h − 15 min,
 * or her ad-started first message + 7 days − 15 min (feat-automation-health AW3 — the contact's one
 * rule, `isContactChatWindowOpen`).
 */
export function isInstagramChatWindowOpen({
  lastDirectMessageReceivedAt,
  adConversationStartedAt,
  now,
}: {
  lastDirectMessageReceivedAt: Date | null;
  /** Her ad-started first message (`contact_activities.ad_conversation_started_at`). */
  adConversationStartedAt: Date | null;
  now: Date;
}): boolean {
  return isContactChatWindowOpen({ lastDirectMessageReceivedAt, adConversationStartedAt, now });
}

/**
 * The lane rule (SN22, plan §19.1 checks 1–3): a public reply or hide waits in the reply lane; a
 * follow check (a read) in the fast lane without a channel; a broadcast in its lane; a comment's
 * first DM (it answers the comment) is a private reply — in the fast lane for a Live comment (D40),
 * a plain DM in the fast lane when her window is already open, else in the slow lane; every other
 * DM goes fast and direct while her window is open, and can never go once it is closed.
 *
 * @remarks
 * Pure — the service reads her window and the run's way to start; the type follows the step
 * ({@link INSTAGRAM_MESSAGE_TYPE_OF_STEP}), `is_counted_as_direct_message` the type (D34).
 */
export function chooseInstagramOutgoingMessagePlace({
  step,
  triggerType,
  answersEventId,
  isWindowOpen,
}: {
  step: ChannelMessageStep;
  triggerType: string | null;
  answersEventId: SaveWaitingMessageInput['answersEventId'];
  isWindowOpen: boolean;
}): InstagramOutgoingMessagePlace | InstagramOutgoingMessageNoPlace {
  const messageType = INSTAGRAM_MESSAGE_TYPE_OF_STEP[step];
  const isCountedAsDirectMessage = INSTAGRAM_DIRECT_MESSAGE_TYPES.includes(messageType);
  const place = ({
    lane,
    channel,
  }: {
    lane: InstagramSendLane;
    channel: InstagramOutgoingMessageChannel | null;
  }): InstagramOutgoingMessagePlace => ({
    kind: 'place',
    messageType,
    lane,
    channel,
    isCountedAsDirectMessage,
  });
  switch (step) {
    case 'public_reply':
      return place({ lane: 'reply', channel: 'comment_reply' });
    case 'hide_comment':
      return place({ lane: 'reply', channel: 'comment_hide' });
    case 'follow_check':
      return place({ lane: 'fast', channel: null });
    case 'broadcast':
      return place({ lane: 'broadcast', channel: 'direct' });
    default:
      break;
  }
  if (answersEventId !== null) {
    if (triggerType === 'live_comment') return place({ lane: 'fast', channel: 'private_reply' });
    return isWindowOpen
      ? place({ lane: 'fast', channel: 'direct' })
      : place({ lane: 'slow', channel: 'private_reply' });
  }
  return isWindowOpen
    ? place({ lane: 'fast', channel: 'direct' })
    : { kind: 'skip', reason: 'window_closed' };
}

/**
 * Whether a message is her opening DM for the 24-hour person rule (D8, SN4): a hello in any channel,
 * or any DM that goes as a private reply to her comment — a run's first DM answers the comment
 * whatever its step, so an automation with no hello opens with its follow ask, question or message
 * (fix-private-reply-person-gap).
 *
 * @remarks
 * Pure — the result save moves `last_opening_message_at` for such a message `sent` or `unknown`.
 */
export function isInstagramOpeningDirectMessage({
  messageType,
  channel,
}: {
  messageType: string;
  /** The row's delivery channel (`InstagramOutgoingMessageChannel`, read as text). */
  channel: string | null;
}): boolean {
  return messageType === 'opening_message' || channel === 'private_reply';
}

/** The list-message steps whose text may carry a picture (a run's message list, a broadcast's). */
const TEXT_PICTURE_STEPS: readonly ChannelMessageStep[] = ['messages', 'broadcast'];

/**
 * The picture a text message sends as its own `image` row just before it (feat-automation-messages
 * AS8, M-D20 — F2): a list or broadcast `text` whose drawn version carries `image_upload_id` (the
 * caller's `content.uploadPublicIds`, AU35) and goes as a plain DM; `null` otherwise.
 *
 * @remarks
 * Pure. A text that answers her comment (`private_reply`) gets no picture row: Meta takes one
 * private reply per comment, and the text is the answer.
 */
export function textPictureUploadIdOf({
  step,
  messageKind,
  uploadPublicIds,
  channel,
}: {
  step: ChannelMessageStep;
  messageKind: string;
  uploadPublicIds: readonly string[];
  channel: InstagramOutgoingMessageChannel | null;
}): string | null {
  if (!TEXT_PICTURE_STEPS.includes(step) || messageKind !== 'text' || channel !== 'direct') {
    return null;
  }
  return uploadPublicIds[0] ?? null;
}

/**
 * Whether a row may be a text's picture row (AS8): an `image` of a list or broadcast message — the
 * repository then checks for its `text` beside it (same run or recipient and message number).
 */
export function isTextPictureCandidate({
  messageType,
  messageKind,
}: {
  messageType: string;
  messageKind: string;
}): boolean {
  return messageKind === 'image' && (messageType === 'message' || messageType === 'broadcast');
}

/** The step a message type was saved for — the result goes back to the engine by step (AU35). */
export function instagramOutgoingMessageStepOf(
  messageType: InstagramOutgoingMessageType,
): ChannelMessageStep {
  if (messageType === 'invalid_email') return 'email';
  const entry = Object.entries(INSTAGRAM_MESSAGE_TYPE_OF_STEP).find(
    ([, type]) => type === messageType,
  );
  return entry![0] as ChannelMessageStep;
}

/** A final status as the engine's result (AU35): `expired` arrives as `skipped` with its reason. */
export function channelResultOf(status: InstagramOutgoingMessageFinalStatus): ChannelMessageResult {
  return status === 'expired' ? 'skipped' : status;
}

/**
 * The account's extra delay before her first answer (PRO, plan §30.12 rule 2): min + (max − min) ×
 * (r1 + r2) ÷ 2 seconds in whole milliseconds — `0` when either bound is empty (off).
 *
 * @remarks
 * Pure: the two random numbers (each 0–1) are the caller's.
 */
export function drawInstagramExtraDelayMilliseconds({
  minimumSeconds,
  maximumSeconds,
  firstRandom,
  secondRandom,
}: {
  minimumSeconds: number | null;
  maximumSeconds: number | null;
  firstRandom: number;
  secondRandom: number;
}): number {
  if (minimumSeconds === null || maximumSeconds === null) return 0;
  const seconds =
    minimumSeconds + ((maximumSeconds - minimumSeconds) * (firstRandom + secondRandom)) / 2;
  return Math.round(seconds * 1000);
}

/**
 * The fields of one sent payload the duplicate nets compare (fix-dm-engine-hardening SNM4, A3): the
 * person it went to, its text and its attachment's type — the fields both our send and Meta's echo
 * of it carry.
 */
export interface InstagramPayloadFingerprintFields {
  /** Her Instagram-scoped id: the send's recipient, the echo's `recipient.id`. */
  recipientInstagramUserId: string;
  /** The message's `text`; `null` when it has none (a file, a card, a button template). */
  text: string | null;
  /** The attachment's type (`image`, `template`, …); `null` when it has none. */
  attachmentType: string | null;
}

/**
 * The payload fingerprint of a send or an echo (fix-dm-engine-hardening SNM4, A3 AMBER): SHA-256
 * hex of the recipient, the text and the lower-cased attachment type.
 *
 * @remarks
 * Pure. The fields are the ones Meta's echo reproduces: our attachment id is never echoed (the echo
 * carries Meta's own CDN URL), so only the attachment's **type** is used. A3 stays open for buttons,
 * templates and shared posts — when Meta echoes them with other fields the fingerprints differ and
 * the nets simply see no match (never a false duplicate). A quick reply refused and sent again as
 * plain text keeps its first form's fingerprint.
 */
export function fingerprintInstagramPayload(fields: InstagramPayloadFingerprintFields): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        fields.recipientInstagramUserId,
        fields.text,
        fields.attachmentType === null ? null : fields.attachmentType.toLowerCase(),
      ]),
    )
    .digest('hex');
}

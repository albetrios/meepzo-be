import { INSTAGRAM_TEXT_MAX_CHARACTERS } from '@/shared/constants/instagram.constants.js';
import { UPLOAD_PURPOSE_CONFIG, UPLOAD_PURPOSES } from '@/domains/upload/upload.constants.js';
import { DAYS_PER_YEAR } from '@/shared/constants/ttl.constants.js';
/**
 * The conversation message's fixed lists and limits (feat-instagram-inbox routes-final § 2.B.3, I-D14):
 * every message both ways, its kind, a team reply's send status, kept 12 months.
 */

/** What a conversation message is (I-D14). */
export const INSTAGRAM_CONVERSATION_MESSAGE_KINDS = [
  'text',
  'image',
  'video',
  'audio',
  'file',
  'story_reply',
  'story_mention',
  'shared_post',
  'button_tap',
  'reaction',
  'referral',
] as const;

/** One value of {@link INSTAGRAM_CONVERSATION_MESSAGE_KINDS}. */
export type InstagramConversationMessageKind =
  (typeof INSTAGRAM_CONVERSATION_MESSAGE_KINDS)[number];

/**
 * The kinds that are not a new message from the contact, so never counted (fix-mark-read-reactions
 * M-D8): at the intake they add nothing to `unread_count`, move no state, send no new-message
 * notice and count no reply; route 162's recount with `up_to_message_id` leaves them out too. One
 * list for both, so the badge means the same however it was set. Today: a reaction.
 */
export const INSTAGRAM_CONVERSATION_UNCOUNTED_MESSAGE_KINDS: readonly InstagramConversationMessageKind[] =
  ['reaction'];

/** A team reply's send status (CV5): saved `sending`, then `sent` or `failed` — team replies only. */
export const INSTAGRAM_CONVERSATION_MESSAGE_SEND_STATUSES = ['sending', 'sent', 'failed'] as const;

/** One value of {@link INSTAGRAM_CONVERSATION_MESSAGE_SEND_STATUSES}. */
export type InstagramConversationMessageSendStatus =
  (typeof INSTAGRAM_CONVERSATION_MESSAGE_SEND_STATUSES)[number];

/** A message's text: at most this many characters (Meta's DM limit, 2.B.3). */
export const INSTAGRAM_CONVERSATION_MESSAGE_TEXT_MAX_CHARACTERS = INSTAGRAM_TEXT_MAX_CHARACTERS;

/** A message's files: at most this many (2.B.3). */
export const INSTAGRAM_CONVERSATION_MESSAGE_ATTACHMENTS_MAX = 10;

/** A failure reason's length cap — our own reason code, never Meta's text (K2). */
export const INSTAGRAM_CONVERSATION_MESSAGE_FAILURE_REASON_MAX_LENGTH = 50;

/**
 * The largest `sent_content` (what we sent: buttons, quick replies, cards), in bytes of its JSON text
 * (feat-notifications-links-tags-and-inbox routes-final IX2: 16 KB).
 *
 * @remarks
 * Rationale: the most a composed message can carry (Meta's caps on buttons, quick replies and cards, with
 * their titles and original URLs) fits well under 16 KB; the cap keeps one inbox row small. Consequences of
 * change: decreasing → a large card message could fail its result save; increasing → larger inbox rows.
 * Mirrored in the `chk_instagram_conversation_messages_sent_content` check. Last reviewed: 2026-12-11.
 */
export const INSTAGRAM_CONVERSATION_MESSAGE_SENT_CONTENT_MAX_BYTES = 16_384;

/**
 * The longest `tap_payload` kept from a button, starter or quick-reply tap (routes-final IX5, L-D23) —
 * Meta's own cap on a postback and a quick-reply payload (1000 characters).
 */
export const INSTAGRAM_CONVERSATION_MESSAGE_TAP_PAYLOAD_MAX_LENGTH = 1000;

/**
 * Days a conversation message part is kept after the end of its month (2.B.3, I-D5): the upkeep drops
 * the month part after this many days.
 *
 * @remarks
 * Rationale: the team inbox keeps a year of history (the user's I-D5). Consequences of change:
 * decreasing → older threads disappear sooner; increasing → more storage, and the upkeep refuses more
 * than 400 days. Last reviewed: 2026-11-27.
 */
export const INSTAGRAM_CONVERSATION_MESSAGE_KEEP_DAYS = DAYS_PER_YEAR;

/**
 * The reactions a team member may send to her message (route 166) — ⚠️ Meta's set for Instagram
 * is owner test I1 (feat-instagram-inbox): `love` is the one Meta documents for the Instagram
 * Messaging API.
 */
export const INSTAGRAM_MESSAGE_REACTIONS = ['love'] as const;

/**
 * The hosts a DM file's Meta link may point at — the copy job (WC-6) downloads from no other
 * (`https`, a host ending in one of these).
 *
 * @remarks
 * Rationale: the link comes from a signed webhook, but a server-side download still names its
 * hosts. ⚠️ Unverified: Meta's CDN hosts for Instagram DM files (owner test I2). Consequences of
 * change: a host Meta uses that is missing here leaves the file on Meta's link (shown while it
 * lives); adding hosts widens what the server fetches. Last reviewed: 2026-11-27.
 */
export const INSTAGRAM_INBOUND_FILE_HOST_SUFFIXES = [
  '.fbcdn.net',
  '.fbsbx.com',
  '.cdninstagram.com',
] as const;

/**
 * The largest DM file the copy job downloads — the `instagram-inbound-media` upload purpose's
 * highest per-type cap (video, voice notes, documents); the upload service checks each type's own.
 *
 * @remarks
 * Rationale: stop reading past the purpose's cap instead of buffering an unbounded body.
 * Consequences of change: must stay ≥ the purpose's highest cap, or such files are never copied.
 * Last reviewed: 2026-11-27.
 */
export const INSTAGRAM_INBOUND_FILE_MAX_BYTES =
  UPLOAD_PURPOSE_CONFIG[UPLOAD_PURPOSES.INSTAGRAM_INBOUND_MEDIA].maxSize;

/**
 * The inbox upkeep re-adds a file copy not done this many minutes after the message arrived
 * (WC-6's lost-enqueue sweep).
 *
 * @remarks
 * Rationale: the copy job runs seconds after the intake's commit; ten minutes is a lost job or a
 * failed one. Consequences of change: decreasing → a slow copy may be added twice (the job id
 * makes it one); increasing → a lost copy waits longer. Last reviewed: 2026-11-27.
 */
export const INSTAGRAM_INBOUND_FILE_COPY_LATE_MINUTES = 10;

/**
 * The copy is given up this many hours after the message arrived: Meta's link is gone by then and
 * the thread shows no file link.
 *
 * @remarks
 * Rationale: Meta's DM file links expire within about a day (⚠️ unverified, owner test I2).
 * Consequences of change: decreasing → fewer retries of a flaky download; increasing → more tries
 * on dead links. Last reviewed: 2026-11-27.
 */
export const INSTAGRAM_INBOUND_FILE_COPY_GIVE_UP_HOURS = 24;

/**
 * At most this many DM file copies run at once in one worker process (feat-instagram-inbox WC-6):
 * each holds its file (up to {@link INSTAGRAM_INBOUND_FILE_MAX_BYTES}) in memory until it is stored.
 *
 * @remarks
 * Rationale: 3 × 25 MB stays far below the worker's 512 MB memory warning, while the shared
 * `instagram-tasks` worker runs up to 20 tasks. Consequences of change: increasing → more memory per
 * burst of video DMs; decreasing → copies wait longer (Meta's link stays shown meanwhile). Last
 * reviewed: 2026-11-28.
 */
export const INSTAGRAM_INBOUND_FILE_COPY_CONCURRENCY = 3;

/** How long a copy that found no free place waits before it is tried again (no try spent). */
export const INSTAGRAM_INBOUND_FILE_COPY_RETURN_DELAY_MILLISECONDS = 15_000;

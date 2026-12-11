import type { InstagramConversationSenderType } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.constants.js';
import { readInstagramTapPayload } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event-dispatch.util.js';
import type { InstagramConversationMessageNamedRow } from './instagram-conversation-message.repository.js';
import type {
  InstagramConversationMessageAttachmentOutput,
  InstagramConversationMessageOutput,
  InstagramConversationMessageTapNames,
  InstagramConversationMessageTapOutput,
} from './instagram-conversation-message.types.js';

/** No names — every tap shows no automation and no broadcast. */
const NO_TAP_NAMES: InstagramConversationMessageTapNames = {
  automations: new Map(),
  broadcasts: new Map(),
};

/**
 * Her tap (A4 IX5): a `button_tap` message (a button, or a starter question when its payload is
 * `starter:…`) or a message that kept a quick reply's payload — `null` for anything else. The
 * automation or broadcast comes from our own payload ({@link readInstagramTapPayload}, the
 * dispatcher's parser) and shows only when its name is known; a tap stored before the payload was
 * kept shows its title only.
 */
function tapOutput({
  row,
  tap_names,
}: {
  row: InstagramConversationMessageNamedRow;
  tap_names: InstagramConversationMessageTapNames;
}): InstagramConversationMessageTapOutput | null {
  const isButtonTap = row.kind === 'button_tap';
  if (!isButtonTap && row.tap_payload === null) return null;
  const reading = row.tap_payload === null ? null : readInstagramTapPayload(row.tap_payload);
  let source: InstagramConversationMessageTapOutput['source'] = 'quick_reply';
  if (reading !== null && reading.starterQuestion !== null) source = 'starter';
  else if (isButtonTap) source = 'button';
  const automationPublicId = reading?.automationButton?.automationPublicId ?? null;
  const automationName =
    automationPublicId === null ? undefined : tap_names.automations.get(automationPublicId);
  const broadcastPublicId = reading?.broadcastButton?.broadcastPublicId ?? null;
  const broadcastName =
    broadcastPublicId === null ? undefined : tap_names.broadcasts.get(broadcastPublicId);
  return {
    source,
    title: row.is_unsent ? null : row.text,
    automation:
      automationPublicId === null || automationName === undefined
        ? null
        : { id: automationPublicId, name: automationName },
    broadcast:
      broadcastPublicId === null || broadcastName === undefined
        ? null
        : { id: broadcastPublicId, name: broadcastName },
  };
}

/** An optional time as ISO 8601, or `null`. */
function isoOrNull(value: Date | null): string | null {
  return value?.toISOString() ?? null;
}

/**
 * A file's link at `now` (2.B.6): our copy's short-lived link once the copy job stored it (ROUTE
 * row R11), else Meta's link while it lives; an unsent message shows none.
 */
function attachmentOutputs({
  row,
  now,
  copy_links,
}: {
  row: InstagramConversationMessageNamedRow;
  now: Date;
  copy_links: ReadonlyMap<string, string>;
}): InstagramConversationMessageAttachmentOutput[] {
  if (row.is_unsent) return [];
  return row.attachments.map((attachment) => {
    const copyLink =
      attachment.upload_id === null ? undefined : copy_links.get(attachment.upload_id);
    if (copyLink !== undefined) return { type: attachment.type, url: copyLink };
    const expiresAt =
      attachment.meta_url_expires_at === null ? null : new Date(attachment.meta_url_expires_at);
    const isMetaLinkLive =
      attachment.meta_url !== null &&
      (expiresAt === null || Number.isNaN(expiresAt.getTime()) || expiresAt > now);
    return { type: attachment.type, url: isMetaLinkLive ? attachment.meta_url : null };
  });
}

/** The member's display name from their first and last names, or `null`. */
function memberName(row: InstagramConversationMessageNamedRow): string | null {
  const name = [row.sent_by_first_name, row.sent_by_last_name]
    .filter((part): part is string => part !== null && part.length > 0)
    .join(' ');
  return name.length > 0 ? name : null;
}

/**
 * Maps one message row to the Instagram conversation message object (feat-instagram-inbox
 * routes-final § 2.B.6). Pure; never fails. An unsent message keeps its row with no text and no
 * files; a deleted automation or broadcast keeps its copy id but shows no name (`null`).
 *
 * @remarks
 * A4 IX1–IX5: `sent_content` is the stored content as it is (null for every message but our sends
 * with buttons, quick replies or cards); `tap` is typed from the stored payload, the raw payload is
 * never returned.
 */
export function serializeInstagramConversationMessage({
  row,
  now,
  copy_links = new Map(),
  tap_names = NO_TAP_NAMES,
}: {
  row: InstagramConversationMessageNamedRow;
  now: Date;
  /** Our copies' read links by `upl_…` (route 164, R11); empty → Meta's links only. */
  copy_links?: ReadonlyMap<string, string>;
  /** The automation and broadcast names the page's taps show (IX5); empty → none named. */
  tap_names?: InstagramConversationMessageTapNames;
}): InstagramConversationMessageOutput {
  return {
    id: row.public_id,
    sender_type: row.sender_type as InstagramConversationSenderType,
    kind: row.kind,
    text: row.is_unsent ? null : row.text,
    attachments: attachmentOutputs({ row, now, copy_links }),
    reply_to_message_id: row.reply_to_public_id,
    reaction: row.reaction === null ? null : { emoji: row.reaction.emoji },
    automation:
      row.automation_public_id === null || row.automation_name === null
        ? null
        : { id: row.automation_public_id, name: row.automation_name },
    broadcast:
      row.broadcast_public_id === null || row.broadcast_name === null
        ? null
        : { id: row.broadcast_public_id, name: row.broadcast_name },
    sent_by:
      row.sent_by_membership_public_id === null
        ? null
        : { member_id: row.sent_by_membership_public_id, name: memberName(row) },
    send_status: row.send_status,
    failure_reason: row.failure_reason,
    is_edited: row.is_edited,
    is_unsent: row.is_unsent,
    sent_content: row.sent_content ?? null,
    tap: tapOutput({ row, tap_names }),
    seen_at: isoOrNull(row.seen_at),
    sent_at: row.sent_at.toISOString(),
  };
}

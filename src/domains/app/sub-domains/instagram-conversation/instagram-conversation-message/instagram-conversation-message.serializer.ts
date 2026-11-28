import type { InstagramConversationSenderType } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.constants.js';
import type { InstagramConversationMessageNamedRow } from './instagram-conversation-message.repository.js';
import type {
  InstagramConversationMessageAttachmentOutput,
  InstagramConversationMessageOutput,
} from './instagram-conversation-message.types.js';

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
 */
export function serializeInstagramConversationMessage({
  row,
  now,
  copy_links = new Map(),
}: {
  row: InstagramConversationMessageNamedRow;
  now: Date;
  /** Our copies' read links by `upl_…` (route 164, R11); empty → Meta's links only. */
  copy_links?: ReadonlyMap<string, string>;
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
    seen_at: isoOrNull(row.seen_at),
    sent_at: row.sent_at.toISOString(),
  };
}

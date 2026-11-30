import type { InstagramCommentViewRow } from './instagram-comment.repository.js';

/** A comment row with its replier's `usr_…` id resolved (`null` for none, an API key or a purged user). */
export type InstagramCommentNamedRow = InstagramCommentViewRow & {
  replied_by_user_public_id: string | null;
};
import type { InstagramCommentOutput } from './instagram-comment.types.js';

/**
 * The answered state route 175 shows: `unconfirmed` while a team reply Meta may hold waits for its
 * settle (change-instagram-ux-polish CM2), else `team` once the team replied, else `automation` when
 * the comment log holds a sent public reply, else `none` (K1 — neither `unconfirmed` nor the
 * automation state is stored).
 */
function replyStateOf(
  row: Pick<InstagramCommentViewRow, 'reply_state' | 'automation_reply' | 'unconfirmed_reply_at'>,
): InstagramCommentOutput['reply_state'] {
  if (row.unconfirmed_reply_at !== null) return 'unconfirmed';
  if (row.reply_state === 'team') return 'team';
  return row.automation_reply === null ? 'none' : 'automation';
}

/**
 * Maps one comment row to the Instagram comment object (feat-instagram-engage routes-final § 1.6;
 * change-instagram-ux-polish § 4.6). Pure; never fails. `reply_state` is `unconfirmed` while a team
 * reply Meta may hold is settling (`unconfirmed_reply` then carries its text and time, else `null`),
 * else `team` once the team replied (even when an automation did too, § 1.10), else `automation`
 * when the comment log holds a sent public reply, else `none`;
 * `replied_by_user_id` is the replying member's `usr_…` id, resolved by the service (`null` for an API
 * key or a purged user).
 */
export function serializeInstagramComment(row: InstagramCommentNamedRow): InstagramCommentOutput {
  const automationReply = row.automation_reply;
  return {
    id: row.public_id,
    channel_account_id: row.channel_account_public_id,
    media: {
      id: row.instagram_media_id,
      permalink: row.media_permalink,
      thumbnail_url: row.media_thumbnail_url,
    },
    parent_id: row.parent_instagram_comment_id,
    commenter: { username: row.commenter_username, contact_id: row.contact_public_id },
    text: row.text,
    commented_at: row.commented_at.toISOString(),
    is_hidden: row.is_hidden,
    reply_state: replyStateOf(row),
    replied_at: row.replied_at?.toISOString() ?? null,
    replied_by_user_id: row.replied_by_user_public_id,
    automation_reply:
      automationReply === null
        ? null
        : { status: 'sent', text: automationReply.text, at: automationReply.at },
    unconfirmed_reply:
      row.unconfirmed_reply_at === null
        ? null
        : { text: row.unconfirmed_reply_text, at: row.unconfirmed_reply_at.toISOString() },
  };
}

/**
 * A write's answer (routes 176–178): the comment without its post's thumbnail — Meta's signed CDN
 * link's key is a secret field to the idempotency cache (by name, whatever its value), so an answer carrying
 * it would never be cached
 * and a replayed key would call Meta again. The list (route 175) keeps the thumbnail.
 */
export function withoutMediaThumbnail(comment: InstagramCommentOutput): InstagramCommentOutput {
  if (comment.media === null) return comment;
  const { thumbnail_url: _thumbnail, ...media } = comment.media;
  return { ...comment, media };
}

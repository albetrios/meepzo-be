import type { InstagramTaggedMediaGraphItem } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import type { InstagramMentionSource } from './instagram-mention.constants.js';
import type { InstagramMentionViewRow } from './instagram-mention.repository.js';
import type {
  InstagramMentionOutput,
  InstagramTaggedMediaOutput,
} from './instagram-mention.types.js';

/** Maps one stored mention to the Instagram mention object (route 180, routes-final § 2.6). Pure. */
export function serializeInstagramMention(row: InstagramMentionViewRow): InstagramMentionOutput {
  return {
    id: row.public_id,
    channel_account_id: row.channel_account_public_id,
    source: row.source as InstagramMentionSource,
    media: {
      instagram_media_id: row.instagram_media_id,
      permalink: row.permalink,
      media_type: row.media_type,
    },
    comment_id: row.instagram_comment_id,
    mentioned_by: { username: row.mentioned_by_username, contact_id: row.contact_public_id },
    text: row.text,
    is_text_read: row.is_text_read,
    mentioned_at: row.mentioned_at.toISOString(),
    automation_run:
      row.automation_run_public_id === null || row.automation_run_status === null
        ? null
        : { id: row.automation_run_public_id, status: row.automation_run_status },
  };
}

/** Maps one tagged post as Meta lists it to the tagged media object (route 181). Pure. */
export function serializeInstagramTaggedMedia(
  item: InstagramTaggedMediaGraphItem,
): InstagramTaggedMediaOutput {
  return {
    instagram_media_id: item.id,
    owner_username: item.username ?? null,
    caption: item.caption ?? null,
    media_type: item.media_type?.toLowerCase() ?? null,
    media_url: item.media_url ?? null,
    thumbnail_url: item.thumbnail_url ?? null,
    permalink: item.permalink ?? null,
    timestamp: item.timestamp ?? null,
  };
}

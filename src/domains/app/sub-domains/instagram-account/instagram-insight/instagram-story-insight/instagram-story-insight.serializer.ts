import type { InstagramStoryInsightRow } from './instagram-story-insight.repository.js';
import type { InstagramStoryInsightOutput } from './instagram-story-insight.types.js';

/** Maps one stored story to the story insight (route 188, routes-final § 2.6). Pure. */
export function serializeInstagramStoryInsight(
  row: InstagramStoryInsightRow,
): InstagramStoryInsightOutput {
  return {
    id: row.public_id,
    instagram_story_id: row.instagram_story_id,
    permalink: row.permalink,
    media_type: row.media_type,
    metrics: row.metrics,
    story_posted_at: row.story_posted_at?.toISOString() ?? null,
    received_at: row.received_at.toISOString(),
  };
}

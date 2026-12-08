import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import { listInstagramStoryInsightsQueryDto } from './instagram-story-insight.dto.js';
import type { InstagramStoryInsightListQuery } from './instagram-story-insight.types.js';

/**
 * Parses route 188's query with the strict {@link listInstagramStoryInsightsQueryDto}; throws
 * `ValidationError` (400, `errors[].field` = `limit`, `after` or the unknown field's name).
 */
export function validateListInstagramStoryInsightsQuery(
  query: unknown,
): InstagramStoryInsightListQuery {
  const parsed = parseWithSchema({ schema: listInstagramStoryInsightsQueryDto, data: query });
  return { limit: parsed.limit, after: parsed.after };
}

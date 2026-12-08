import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import { listInstagramMentionsQueryDto } from './instagram-mention.dto.js';
import type { InstagramMentionListQuery } from './instagram-mention.types.js';

/**
 * Parses route 180's query with the strict {@link listInstagramMentionsQueryDto}; throws
 * `ValidationError` (400, `errors[].field` = `source`, `limit`, `after` or the unknown field's name).
 */
export function validateListInstagramMentionsQuery(query: unknown): InstagramMentionListQuery {
  const parsed = parseWithSchema({ schema: listInstagramMentionsQueryDto, data: query });
  return { source: parsed.source, limit: parsed.limit, after: parsed.after };
}

import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import {
  instagramInsightRangeQueryDto,
  instagramMediaInsightParamsDto,
  listInstagramMediaInsightsQueryDto,
} from './instagram-insight.dto.js';
import type {
  InstagramInsightMediaListQuery,
  InstagramInsightRangeQuery,
} from './instagram-insight.types.js';

/**
 * Parses route 185's or 187's query with the strict {@link instagramInsightRangeQueryDto}; throws
 * `ValidationError` (400, `errors[].field` = `from`, `to` or the unknown field's name).
 */
export function validateInstagramInsightRangeQuery(query: unknown): InstagramInsightRangeQuery {
  const parsed = parseWithSchema({ schema: instagramInsightRangeQueryDto, data: query });
  return { from: parsed.from, to: parsed.to };
}

/**
 * Parses route 186's query with the strict {@link listInstagramMediaInsightsQueryDto}; throws
 * `ValidationError` (400 — an unknown `sort`, a bad date, `limit` or `after`).
 */
export function validateListInstagramMediaInsightsQuery(
  query: unknown,
): InstagramInsightMediaListQuery {
  const parsed = parseWithSchema({ schema: listInstagramMediaInsightsQueryDto, data: query });
  return {
    sort: parsed.sort,
    from: parsed.from,
    to: parsed.to,
    limit: parsed.limit,
    after: parsed.after,
  };
}

/**
 * Parses route 187's path with the strict {@link instagramMediaInsightParamsDto}; throws
 * `ValidationError` (400 — a media id that is not Meta's digits).
 */
export function validateInstagramMediaInsightParams(params: unknown): {
  channelAccountPublicId: string;
  instagramMediaId: string;
} {
  const parsed = parseWithSchema({ schema: instagramMediaInsightParamsDto, data: params });
  return {
    channelAccountPublicId: parsed.channel_account_id,
    instagramMediaId: parsed.instagram_media_id,
  };
}

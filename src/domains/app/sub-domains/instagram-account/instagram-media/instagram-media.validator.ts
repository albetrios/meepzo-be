import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import {
  ListInstagramMediaQueryDto,
  type ListInstagramMediaQueryInput,
  ListInstagramPostsQueryDto,
  type ListInstagramPostsQueryInput,
} from './instagram-media.dto.js';

/**
 * Parses the query of the story picker (route 14) and the collaborative-media list
 * (feat-instagram-collabs-and-media route 3) with the strict
 * {@link ListInstagramMediaQueryDto}; throws `ValidationError` (400, `errors[].field` = `limit`,
 * `after` or the unknown field's name) on a `limit` outside 1–50, an empty or over-long `after`, or
 * an unknown field.
 */
export function validateListInstagramMediaQuery(query: unknown): ListInstagramMediaQueryInput {
  return parseWithSchema({ schema: ListInstagramMediaQueryDto, data: query });
}

/**
 * Parses the post picker's query (route 13; feat-instagram-collabs-and-media IM4) with the strict
 * {@link ListInstagramPostsQueryDto}; throws `ValidationError` (400, `errors[].field` = `limit`,
 * `after`, `kind`, `media_type` or the unknown field's name) on a value outside its list or range,
 * or an unknown field.
 */
export function validateListInstagramPostsQuery(query: unknown): ListInstagramPostsQueryInput {
  return parseWithSchema({ schema: ListInstagramPostsQueryDto, data: query });
}

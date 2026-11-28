import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import {
  createSavedReplyBodyDto,
  listSavedRepliesQueryDto,
  updateSavedReplyBodyDto,
} from './saved-reply.dto.js';
import type {
  SavedReplyCreateInput,
  SavedReplyListQuery,
  SavedReplyUpdateInput,
} from './saved-reply.types.js';

/**
 * Parses route 170's query (3.8) with the strict {@link listSavedRepliesQueryDto}.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`, `errors[].field` the parameter) on a bad `sort`,
 * `order`, `limit` or `q`, or an unknown parameter.
 */
export function validateListSavedRepliesQuery(data: unknown): SavedReplyListQuery {
  const parsed = parseWithSchema({ schema: listSavedRepliesQueryDto, data });
  return {
    q: parsed.q,
    sort: parsed.sort,
    order: parsed.order,
    limit: parsed.limit,
    after: parsed.after,
  };
}

/**
 * Parses route 171's body with the strict {@link createSavedReplyBodyDto}.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on a title empty or over 100 characters after trim, a
 * blank text or one over 1,000 UTF-8 bytes, or an unknown field.
 */
export function validateCreateSavedReplyBody(data: unknown): SavedReplyCreateInput {
  const parsed = parseWithSchema({ schema: createSavedReplyBodyDto, data });
  return { title: parsed.title, text: parsed.text };
}

/**
 * Parses route 173's body with the strict {@link updateSavedReplyBodyDto}.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on an empty body, a bad title or text, a malformed
 * `expected_updated_at` or an unknown field.
 */
export function validateUpdateSavedReplyBody(data: unknown): SavedReplyUpdateInput {
  const parsed = parseWithSchema({ schema: updateSavedReplyBodyDto, data });
  return {
    title: parsed.title,
    text: parsed.text,
    expectedUpdatedAt: parsed.expected_updated_at,
  };
}

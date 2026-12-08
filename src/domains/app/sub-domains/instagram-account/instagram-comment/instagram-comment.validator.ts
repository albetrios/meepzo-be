import { fieldValidationError } from '@/shared/errors/index.js';
import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import { INSTAGRAM_COMMENT_TEXT_MAX_CHARACTERS } from './instagram-comment.constants.js';
import {
  emptyInstagramCommentActionBodyDto,
  listInstagramCommentsQueryDto,
  replyToInstagramCommentBodyDto,
} from './instagram-comment.dto.js';
import type {
  InstagramCommentListInput,
  InstagramCommentReplyInput,
} from './instagram-comment.types.js';

/**
 * Parses route 175's query (routes-final § 1.8).
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on a bad `media_id`, `answered`, `limit`, `after` or an
 * unknown parameter.
 */
export function validateListInstagramCommentsQuery(data: unknown): InstagramCommentListInput {
  const parsed = parseWithSchema({ schema: listInstagramCommentsQueryDto, data });
  return {
    mediaId: parsed.media_id,
    answered: parsed.answered,
    limit: parsed.limit,
    after: parsed.after,
  };
}

/**
 * Parses route 176's body (routes-final § 1.8): the text trimmed, 1 to 2,200 characters
 * (`INSTAGRAM_COMMENT_TEXT_MAX_CHARACTERS`).
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`, field `text`) on a missing, blank or too-long text, or
 * an unknown field.
 */
export function validateReplyToInstagramCommentBody(data: unknown): InstagramCommentReplyInput {
  const parsed = parseWithSchema({ schema: replyToInstagramCommentBodyDto, data });
  const text = parsed.text.trim();
  if (text.length === 0 || [...text].length > INSTAGRAM_COMMENT_TEXT_MAX_CHARACTERS) {
    throw fieldValidationError({
      field: 'text',
      messageKey: 'errors:validation.instagramCommentText',
      messageParams: { characters: INSTAGRAM_COMMENT_TEXT_MAX_CHARACTERS },
    });
  }
  return { text };
}

/**
 * Checks the hide and unhide bodies (routes 177, 178): none, or an empty object.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on any field.
 */
export function validateEmptyInstagramCommentActionBody(data: unknown): void {
  parseWithSchema({ schema: emptyInstagramCommentActionBodyDto, data });
}

import { fieldValidationError } from '@/shared/errors/index.js';
import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import { INSTAGRAM_CONVERSATION_NOTE_TEXT_MAX_CHARACTERS } from './instagram-conversation-note.constants.js';
import {
  addInstagramConversationNoteBodyDto,
  listInstagramConversationNotesQueryDto,
} from './instagram-conversation-note.dto.js';
import type {
  InstagramConversationNoteInput,
  InstagramConversationNoteListInput,
} from './instagram-conversation-note.types.js';

/**
 * Parses route 167's query (2.C.8).
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on a bad `limit`, `after` or an unknown parameter.
 */
export function validateListInstagramConversationNotesQuery(
  data: unknown,
): InstagramConversationNoteListInput {
  const parsed = parseWithSchema({ schema: listInstagramConversationNotesQueryDto, data });
  return { limit: parsed.limit, after: parsed.after };
}

/**
 * Parses route 168's body (2.C.8): the text trimmed, 1 to 2,000 characters
 * (`INSTAGRAM_CONVERSATION_NOTE_TEXT_MAX_CHARACTERS`).
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`, field `text`) on a missing, blank or too-long text, or
 * an unknown field.
 */
export function validateAddInstagramConversationNoteBody(
  data: unknown,
): InstagramConversationNoteInput {
  const parsed = parseWithSchema({ schema: addInstagramConversationNoteBodyDto, data });
  const text = parsed.text.trim();
  if (text.length === 0 || [...text].length > INSTAGRAM_CONVERSATION_NOTE_TEXT_MAX_CHARACTERS) {
    throw fieldValidationError({
      field: 'text',
      messageKey: 'errors:validation.instagramConversationNoteText',
      messageParams: { characters: INSTAGRAM_CONVERSATION_NOTE_TEXT_MAX_CHARACTERS },
    });
  }
  return { text };
}

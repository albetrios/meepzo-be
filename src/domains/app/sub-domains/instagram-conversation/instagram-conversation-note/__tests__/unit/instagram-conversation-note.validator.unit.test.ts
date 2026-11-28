import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors/index.js';
import {
  validateAddInstagramConversationNoteBody,
  validateListInstagramConversationNotesQuery,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-note/instagram-conversation-note.validator.js';

/** The `errors[].field` values of a thrown `ValidationError`. */
function fieldsOf(run: () => unknown): string[] {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ValidationError);
    return ((error as ValidationError).errors ?? []).map((item) => item.field);
  }
  throw new Error('expected a ValidationError');
}

/** Routes 167–168's parsing (feat-instagram-inbox routes-final § 2.C.8, ROUTE row R9). */
describe('instagram-conversation-note.validator', () => {
  it('parses route 167’s paging and refuses an unknown parameter', () => {
    expect(validateListInstagramConversationNotesQuery({ limit: '10' })).toEqual({
      limit: 10,
      after: undefined,
    });
    expect(() => validateListInstagramConversationNotesQuery({ sort: 'text' })).toThrow(
      ValidationError,
    );
  });

  it('takes a note trimmed, up to 2,000 characters counted as characters', () => {
    expect(validateAddInstagramConversationNoteBody({ text: '  Call back Monday  ' })).toEqual({
      text: 'Call back Monday',
    });
    // 2,000 four-byte characters are still 2,000 characters.
    expect(validateAddInstagramConversationNoteBody({ text: '😀'.repeat(2000) }).text).toHaveLength(
      4000,
    );
  });

  it('refuses a missing, blank or too-long text and an unknown field', () => {
    expect(fieldsOf(() => validateAddInstagramConversationNoteBody({}))).toContain('text');
    expect(fieldsOf(() => validateAddInstagramConversationNoteBody({ text: '   ' }))).toEqual([
      'text',
    ]);
    expect(
      fieldsOf(() => validateAddInstagramConversationNoteBody({ text: 'a'.repeat(2001) })),
    ).toEqual(['text']);
    expect(() => validateAddInstagramConversationNoteBody({ text: 'ok', pinned: true })).toThrow(
      ValidationError,
    );
  });
});

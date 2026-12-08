import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors/index.js';
import {
  validateCreateSavedReplyBody,
  validateListSavedRepliesQuery,
  validateUpdateSavedReplyBody,
} from '@/domains/app/sub-domains/saved-reply/saved-reply.validator.js';

/** The `errors[].field` values of a refused parse. */
function fieldsOf(parse: () => unknown): string[] {
  try {
    parse();
  } catch (error) {
    if (error instanceof ValidationError) return (error.errors ?? []).map((entry) => entry.field);
    throw error;
  }
  throw new Error('expected a ValidationError');
}

/**
 * Routes 170, 171 and 173's parsing (feat-instagram-inbox routes-final § 3.8): the title trimmed to
 * 1–100 characters, the text 1–1,000 UTF-8 bytes (counted in bytes, so 3-byte characters reach the
 * cap sooner), a change of at least one field, and the list's sort.
 */
describe('saved-reply validator', () => {
  it('accepts a title and a text, trimming the title', () => {
    expect(
      validateCreateSavedReplyBody({ title: '  Shipping  ', text: 'Hi {first_name}!' }),
    ).toEqual({ title: 'Shipping', text: 'Hi {first_name}!' });
  });

  it('refuses an empty or too-long title and a blank text', () => {
    expect(fieldsOf(() => validateCreateSavedReplyBody({ title: '   ', text: 'Hi' }))).toContain(
      'title',
    );
    expect(
      fieldsOf(() => validateCreateSavedReplyBody({ title: 'x'.repeat(101), text: 'Hi' })),
    ).toContain('title');
    expect(
      fieldsOf(() => validateCreateSavedReplyBody({ title: 'Shipping', text: '  ' })),
    ).toContain('text');
  });

  it('caps the text in UTF-8 bytes, not characters', () => {
    // 333 three-byte characters are 999 bytes; one more is 1,002.
    const atCap = '₹'.repeat(333);
    expect(validateCreateSavedReplyBody({ title: 'Prices', text: atCap }).text).toBe(atCap);
    expect(
      fieldsOf(() => validateCreateSavedReplyBody({ title: 'Prices', text: `${atCap}₹` })),
    ).toContain('text');
    expect(
      validateCreateSavedReplyBody({ title: 'Plain', text: 'a'.repeat(1000) }).text,
    ).toHaveLength(1000);
  });

  it('refuses an unknown field', () => {
    expect(() =>
      validateCreateSavedReplyBody({ title: 'Shipping', text: 'Hi', channel: 'instagram' }),
    ).toThrow(ValidationError);
  });

  it('needs at least one field to change and passes expected_updated_at through', () => {
    expect(() => validateUpdateSavedReplyBody({})).toThrow(ValidationError);
    expect(
      validateUpdateSavedReplyBody({
        text: 'New',
        expected_updated_at: '2026-11-27T09:00:00.000Z',
      }),
    ).toEqual({ title: undefined, text: 'New', expectedUpdatedAt: '2026-11-27T09:00:00.000Z' });
  });

  it('reads the list query and refuses an unknown sort', () => {
    expect(validateListSavedRepliesQuery({ sort: 'use_count', order: 'desc' })).toMatchObject({
      sort: 'use_count',
      order: 'desc',
    });
    expect(fieldsOf(() => validateListSavedRepliesQuery({ sort: 'text' }))).toContain('sort');
  });
});

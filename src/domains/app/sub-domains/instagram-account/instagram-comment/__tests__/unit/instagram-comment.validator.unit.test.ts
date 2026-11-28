import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors/index.js';
import {
  validateEmptyInstagramCommentActionBody,
  validateListInstagramCommentsQuery,
  validateReplyToInstagramCommentBody,
} from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.validator.js';

describe('instagram-comment validators (routes-final § 1.8)', () => {
  it('reads route 175’s query with its defaults and refuses an unknown or bad parameter', () => {
    expect(validateListInstagramCommentsQuery({})).toEqual({
      mediaId: undefined,
      answered: 'any',
      limit: 25,
      after: undefined,
    });
    expect(
      validateListInstagramCommentsQuery({
        media_id: '17900000000000001',
        answered: 'none',
        limit: '50',
      }),
    ).toMatchObject({ mediaId: '17900000000000001', answered: 'none', limit: 50 });
    for (const query of [
      { limit: '51' },
      { answered: 'some' },
      { media_id: 'igm_x' },
      { cursor: 'x' },
    ]) {
      expect(() => validateListInstagramCommentsQuery(query), JSON.stringify(query)).toThrow(
        ValidationError,
      );
    }
  });

  it('trims route 176’s text and refuses a blank or too-long one on the field text', () => {
    expect(validateReplyToInstagramCommentBody({ text: '  Sent you a DM!  ' })).toEqual({
      text: 'Sent you a DM!',
    });
    expect(validateReplyToInstagramCommentBody({ text: '😀'.repeat(2200) }).text).toHaveLength(
      4400,
    );
    for (const body of [
      { text: '   ' },
      { text: 'x'.repeat(2201) },
      {},
      { text: 'Hi', extra: 1 },
    ]) {
      expect(() => validateReplyToInstagramCommentBody(body), JSON.stringify(body)).toThrow(
        ValidationError,
      );
    }
    try {
      validateReplyToInstagramCommentBody({ text: '' });
    } catch (error) {
      expect((error as ValidationError).errors?.[0]?.field).toBe('text');
    }
  });

  it('takes no body or an empty one on hide and unhide, and refuses any field', () => {
    expect(() => validateEmptyInstagramCommentActionBody(undefined)).not.toThrow();
    expect(() => validateEmptyInstagramCommentActionBody({})).not.toThrow();
    expect(() => validateEmptyInstagramCommentActionBody({ hide: true })).toThrow(ValidationError);
  });
});

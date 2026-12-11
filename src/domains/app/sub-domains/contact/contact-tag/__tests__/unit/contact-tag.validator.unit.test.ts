import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors/index.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import {
  validateMergeContactTagsBody,
  validateUpdateContactTagBody,
} from '@/domains/app/sub-domains/contact/contact-tag/contact-tag.validator.js';

/** Routes 3–4's bodies (feat-notifications-links-tags-and-inbox § 2.8, L-D42). */
describe('contact-tag validator', () => {
  describe('validateUpdateContactTagBody (route 3)', () => {
    it("applies A1's rule to a name and keeps its case", () => {
      expect(validateUpdateContactTagBody({ name: '  Spring, Sale ' })).toEqual({
        name: 'Spring  Sale',
        color: undefined,
        expectedUpdatedAt: undefined,
      });
    });

    it('cuts a long name to 50 characters', () => {
      expect(validateUpdateContactTagBody({ name: 'x'.repeat(60) }).name).toHaveLength(50);
    });

    it('takes a colour alone and a stale-check instant', () => {
      expect(
        validateUpdateContactTagBody({
          color: 'teal',
          expected_updated_at: '2026-12-10T10:00:00Z',
        }),
      ).toEqual({
        name: undefined,
        color: 'teal',
        expectedUpdatedAt: new Date('2026-12-10T10:00:00Z'),
      });
    });

    it.each([
      [{ name: ' , ' }],
      [{ color: 'black' }],
      [{}],
      [{ expected_updated_at: '2026-12-10T10:00:00Z' }],
      [{ name: 'vip', unknown: true }],
    ])('refuses %j with a ValidationError', (body) => {
      expect(() => validateUpdateContactTagBody(body)).toThrow(ValidationError);
    });
  });

  describe('validateMergeContactTagsBody (route 4)', () => {
    const target = generatePublicId('contactTag');
    const source = generatePublicId('contactTag');

    it('answers the source and target ids', () => {
      expect(
        validateMergeContactTagsBody({ source_tag_ids: [source], target_tag_id: target }),
      ).toEqual({ sourcePublicIds: [source], targetPublicId: target });
    });

    it.each([
      [{ source_tag_ids: [], target_tag_id: target }],
      [{ source_tag_ids: [source, source], target_tag_id: target }],
      [{ source_tag_ids: [target], target_tag_id: target }],
      [
        {
          source_tag_ids: Array.from({ length: 21 }, () => generatePublicId('contactTag')),
          target_tag_id: target,
        },
      ],
      [{ source_tag_ids: ['nope'], target_tag_id: target }],
      [{ source_tag_ids: [source] }],
    ])('refuses %j with a ValidationError', (body) => {
      expect(() => validateMergeContactTagsBody(body)).toThrow(ValidationError);
    });
  });
});

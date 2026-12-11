import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors/index.js';
import { publicIdPlaceholderFor } from '@/shared/utils/identity/public-id.util.js';
import {
  validateCreateSegmentBody,
  validateListSegmentsQuery,
  validateSegmentAudienceCountBody,
  validateUpdateSegmentBody,
} from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment.validator.js';

const ACCOUNT_ID = publicIdPlaceholderFor('channelAccount');
const AUTOMATION_ID = publicIdPlaceholderFor('automation');

/**
 * A tree of the one condition language (feat-audience BS3): a segment field, a twin and a group.
 * Every field's shape, the levels, the 20-condition count and the 4,000-character cap are the
 * condition schema's test (`broadcast-segment-condition.dto.unit.test.ts`).
 */
const EVERY_FIELD = [
  { field: 'tags', match: 'any', values: ['vip'] },
  { field: 'automation', automation_id: AUTOMATION_ID, state: 'finished' },
  { field: 'has_email', value: true },
  {
    op: 'or',
    items: [
      { field: 'details', has: 'neither' },
      { field: 'opted_out', value: false },
    ],
  },
] as const;

/** The create body with these conditions. */
function createBody(conditions: unknown): unknown {
  return { channel_account_id: ACCOUNT_ID, name: '  VIPs  ', conditions };
}

/** The `errors[].field` values a refused parse names. */
function refusedFields(parse: () => unknown): string[] {
  try {
    parse();
  } catch (error) {
    expect(error).toBeInstanceOf(ValidationError);
    return ((error as ValidationError).errors ?? []).map((item) => item.field);
  }
  throw new Error('expected a ValidationError');
}

/**
 * The segment validators (routes-final § 7.B.8, 7.B.9; BC12): the bodies take the one condition
 * language (feat-audience BSC2) and refuse a bad tree at `conditions`.
 */
describe('broadcast-segment validator', () => {
  it('accepts a tree of the condition language and trims the name (AC-9.2)', () => {
    const parsed = validateCreateSegmentBody(createBody({ op: 'and', items: EVERY_FIELD }));
    expect(parsed.name).toBe('VIPs');
    expect(parsed.conditions.items).toHaveLength(EVERY_FIELD.length);
  });

  it.each([
    ['an unknown field', { op: 'and', items: [{ field: 'birthday', days: 1 }] }],
    [
      'a third level',
      { op: 'and', items: [{ op: 'or', items: [{ op: 'and', items: [EVERY_FIELD[2]] }] }] },
    ],
    [
      'more than 4,000 characters',
      {
        op: 'and',
        items: [
          { field: 'came_in', via: 'ref', value: 'x'.repeat(64) },
          ...Array(19).fill({
            field: 'tags',
            match: 'any',
            values: Array(20).fill('y'.repeat(50)),
          }),
        ],
      },
    ],
  ])('refuses %s at conditions', (_label, conditions) => {
    expect(refusedFields(() => validateCreateSegmentBody(createBody(conditions)))).toEqual([
      'conditions',
    ]);
  });

  it('refuses an empty group, a missing account and an empty name', () => {
    expect(
      refusedFields(() => validateCreateSegmentBody(createBody({ op: 'and', items: [] }))),
    ).toEqual(['conditions']);
    expect(
      refusedFields(() =>
        validateCreateSegmentBody({ name: 'x', conditions: { op: 'and', items: EVERY_FIELD } }),
      ),
    ).toEqual(['channel_account_id']);
    expect(
      refusedFields(() =>
        validateCreateSegmentBody({
          channel_account_id: ACCOUNT_ID,
          name: '   ',
          conditions: { op: 'and', items: EVERY_FIELD },
        }),
      ),
    ).toEqual(['name']);
  });

  it('PATCH needs a name or conditions', () => {
    expect(() => validateUpdateSegmentBody({})).toThrow(ValidationError);
    expect(validateUpdateSegmentBody({ name: 'New' }).name).toBe('New');
  });

  it('the audience count takes exactly one of segment_id and conditions', () => {
    const conditions = { op: 'and', items: [{ field: 'details', has: 'email' }] };
    const segmentId = publicIdPlaceholderFor('segment');
    expect(
      validateSegmentAudienceCountBody({ channel_account_id: ACCOUNT_ID, segment_id: segmentId })
        .segmentPublicId,
    ).toBe(segmentId);
    expect(
      validateSegmentAudienceCountBody({ channel_account_id: ACCOUNT_ID, conditions }).conditions,
    ).toEqual(conditions);
    expect(
      refusedFields(() => validateSegmentAudienceCountBody({ channel_account_id: ACCOUNT_ID })),
    ).toEqual(['segment_id']);
    expect(
      refusedFields(() =>
        validateSegmentAudienceCountBody({
          channel_account_id: ACCOUNT_ID,
          segment_id: segmentId,
          conditions,
        }),
      ),
    ).toEqual(['segment_id']);
  });

  it('the list needs its account; sort is name or created_at', () => {
    expect(validateListSegmentsQuery({ channel_account_id: ACCOUNT_ID }).limit).toBe(25);
    expect(refusedFields(() => validateListSegmentsQuery({}))).toEqual(['channel_account_id']);
    expect(
      refusedFields(() => validateListSegmentsQuery({ channel_account_id: ACCOUNT_ID, sort: 'x' })),
    ).toEqual(['sort']);
  });
});

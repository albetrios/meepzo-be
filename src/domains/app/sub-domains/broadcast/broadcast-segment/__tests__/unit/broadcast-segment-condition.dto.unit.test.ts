import { describe, expect, it } from 'vitest';
import { publicIdPlaceholderFor } from '@/shared/utils/identity/public-id.util.js';
import {
  CONTACT_FOLLOWERS_COUNT_MAX,
  CONTACT_TAG_MAX_LENGTH,
} from '@/domains/app/sub-domains/contact/contact.constants.js';
import {
  CONDITIONS_MAX_CHARACTERS,
  SEGMENT_CAME_IN_VIA_VALUES,
  SEGMENT_CONDITION_FIELDS,
  SEGMENT_CONDITIONS_MAX_COUNT,
  SEGMENT_TAG_VALUES_MAX_COUNT,
} from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.constants.js';
import {
  segmentConditionsBodySchema,
  segmentConditionsSchema,
} from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.dto.js';

const AUTOMATION_ID = publicIdPlaceholderFor('automation');
const PROPERTY_ID = publicIdPlaceholderFor('contactProperty');
const CAME_IN_VIA = SEGMENT_CAME_IN_VIA_VALUES[0] ?? 'comment';

/**
 * One valid condition of every field R1, R2, R3, R5, R8 and R7 build (feat-audience § 2.B.3, BS3):
 * the eight segment fields, the seven twins of the contact list's flat filters, the automation
 * state `ran`, `in_automation` (R2), `has_unread` and `window_open` (R3), `followers` (R5) — a
 * range, either end alone, and the two ends equal — `followed_by_account` (R8) and `property` (R7)
 * in each of its shapes: no value, `value` as text / number / boolean / date, `values`, `min` and
 * `max`, `from` and `to`, `days`.
 */
const EVERY_FIELD = [
  { field: 'tags', match: 'any', values: ['vip'] },
  { field: 'automation', automation_id: AUTOMATION_ID, state: 'finished' },
  { field: 'automation', automation_id: AUTOMATION_ID, state: 'got_message', message_number: 2 },
  { field: 'automation', automation_id: AUTOMATION_ID, state: 'ran' },
  { field: 'came_in', via: 'first_automation', value: AUTOMATION_ID },
  { field: 'came_in', via: 'ref', value: 'spring' },
  { field: 'came_in', via: 'ad' },
  { field: 'commented', post: '18030000000000001', days: 7, keyword: 'price', at_least: 2 },
  { field: 'commented', post: 'any' },
  { field: 'active', last_message_within_hours: 24 },
  { field: 'details', has: 'neither' },
  { field: 'story_activity', days: 30 },
  { field: 'no_broadcast', days: 7 },
  { field: 'has_email', value: true },
  { field: 'has_phone', value: false },
  { field: 'follows_account', value: true },
  { field: 'opted_out', value: false },
  { field: 'automations_paused', value: true },
  { field: 'first_seen', from: '2026-11-01T00:00:00.000Z', to: '2026-12-01T00:00:00.000Z' },
  { field: 'first_seen', from: '2026-11-01T00:00:00.000Z' },
  { field: 'came_in_via', values: [CAME_IN_VIA] },
  { field: 'in_automation', value: true },
  { field: 'in_automation', value: false },
  { field: 'has_unread', value: true },
  { field: 'has_unread', value: false },
  { field: 'window_open', value: true },
  { field: 'window_open', value: false },
  { field: 'followers', min: 100, max: 5000 },
  { field: 'followers', min: 0 },
  { field: 'followers', max: CONTACT_FOLLOWERS_COUNT_MAX },
  { field: 'followers', min: 250, max: 250 },
  { field: 'followed_by_account', value: true },
  { field: 'followed_by_account', value: false },
  { field: 'property', property_id: PROPERTY_ID, operator: 'is_set' },
  { field: 'property', property_id: PROPERTY_ID, operator: 'contains', value: 'red' },
  { field: 'property', property_id: PROPERTY_ID, operator: 'at_least', value: 42.5 },
  { field: 'property', property_id: PROPERTY_ID, operator: 'is', value: true },
  { field: 'property', property_id: PROPERTY_ID, operator: 'before', value: '2026-12-09' },
  { field: 'property', property_id: PROPERTY_ID, operator: 'is_none_of', values: ['gold'] },
  { field: 'property', property_id: PROPERTY_ID, operator: 'between', min: 1, max: 10 },
  {
    field: 'property',
    property_id: PROPERTY_ID,
    operator: 'between',
    from: '2026-01-01',
    to: '2026-12-31',
  },
  { field: 'property', property_id: PROPERTY_ID, operator: 'within_last_days', days: 30 },
  { field: 'clicked_link', state: 'clicked' },
  { field: 'clicked_link', state: 'not_clicked', within_days: 7 },
  { field: 'tags', match: 'all', values: ['vip', 'giveaway'] },
  { field: 'tags', match: 'none', values: ['vip'] },
] as const;

/** A one-level `and` tree of these conditions. */
function tree(items: readonly unknown[]): unknown {
  return { op: 'and', items };
}

/** The issue paths (joined with `.`) and messages of a refused parse of the stored schema. */
function refusal(value: unknown): Array<{ path: string; message: string }> {
  const result = segmentConditionsSchema.safeParse(value);
  expect(result.success).toBe(false);
  return (result.error?.issues ?? []).map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }));
}

/**
 * A tree of `tags` conditions whose JSON is exactly `length` characters: full 50-character tags,
 * then two tags sized to land on the length (each JSON character is counted once).
 */
function treeWithJsonLength(length: number): unknown {
  const fullTag = 'x'.repeat(CONTACT_TAG_MAX_LENGTH);
  const build = (fullCount: number, tail: readonly [string, string]) => {
    const values = [...Array<string>(fullCount).fill(fullTag), ...tail];
    const items = [];
    for (let start = 0; start < values.length; start += SEGMENT_TAG_VALUES_MAX_COUNT) {
      items.push({
        field: 'tags',
        match: 'any',
        values: values.slice(start, start + SEGMENT_TAG_VALUES_MAX_COUNT),
      });
    }
    return { op: 'and', items };
  };
  const sizeOf = (value: unknown): number => JSON.stringify(value).length;
  let fullCount = 0;
  while (sizeOf(build(fullCount + 1, ['', ''])) <= length - 2) fullCount += 1;
  const rest = length - sizeOf(build(fullCount, ['', '']));
  const first = Math.min(CONTACT_TAG_MAX_LENGTH, rest - 1);
  const built = build(fullCount, ['y'.repeat(first), 'z'.repeat(rest - first)]);
  expect(sizeOf(built)).toBe(length);
  return built;
}

/**
 * The one condition language's schema (feat-audience routes-final § 2.B BS3, BSC2, BSC6;
 * AU-A9–AU-A12): every R1, R2, R3, R5, R8 and R7 field's shape, strict fields and keys, `assignee`
 * never a field (AU-D8), two levels at most, 20 conditions in all, the 4,000-character cap on a
 * write body, the `first_seen` order, the `followers` range (R5), and the `property` shape (R7 —
 * its fit to the property's type is the condition service's check).
 */
describe('broadcast-segment condition schema', () => {
  it('names the twenty-two fields R1, R2, R3, R5, R8, R7 and clicked_link build', () => {
    expect(SEGMENT_CONDITION_FIELDS).toHaveLength(22);
    expect(new Set(EVERY_FIELD.map((condition) => condition.field))).toEqual(
      new Set(SEGMENT_CONDITION_FIELDS),
    );
  });

  it.each(EVERY_FIELD.map((condition) => [condition.field, condition] as const))(
    'accepts a %s condition as written',
    (_field, condition) => {
      const result = segmentConditionsSchema.safeParse(tree([condition]));
      expect(result.success).toBe(true);
      expect(result.data?.items[0]).toEqual(condition);
    },
  );

  // Twenty-one fields, twenty conditions in all (BS3): every field fits a write body beside nineteen
  // others — the first twenty fields in one body, the last twenty in another.
  it('accepts every field in a write body of twenty, the cap', () => {
    const onePerField = [
      ...new Map(EVERY_FIELD.map((condition) => [condition.field, condition])).values(),
    ];
    expect(onePerField).toHaveLength(SEGMENT_CONDITION_FIELDS.length);
    for (const body of [
      onePerField.slice(0, SEGMENT_CONDITIONS_MAX_COUNT),
      onePerField.slice(-SEGMENT_CONDITIONS_MAX_COUNT),
    ]) {
      expect(body).toHaveLength(SEGMENT_CONDITIONS_MAX_COUNT);
      expect(segmentConditionsBodySchema.safeParse(tree(body)).success).toBe(true);
    }
  });

  it.each([
    ['an unknown field', { field: 'birthday', days: 1 }, 'items.0'],
    [
      'an unknown key on a segment field',
      { field: 'details', has: 'email', extra: true },
      'items.0',
    ],
    ['an unknown key on a twin', { field: 'has_email', value: true, extra: true }, 'items.0'],
    ['a twin value that is not a boolean', { field: 'opted_out', value: 'yes' }, 'items.0'],
    ['a twin without its value', { field: 'has_phone' }, 'items.0'],
    [
      'an in_automation value that is not a boolean',
      { field: 'in_automation', value: 'yes' },
      'items.0',
    ],
    ['in_automation without its value', { field: 'in_automation' }, 'items.0'],
    [
      'an unknown key on in_automation',
      { field: 'in_automation', value: true, automation_id: AUTOMATION_ID },
      'items.0',
    ],
    ['a has_unread value that is not a boolean', { field: 'has_unread', value: 'yes' }, 'items.0'],
    ['has_unread without its value', { field: 'has_unread' }, 'items.0'],
    ['an unknown key on window_open', { field: 'window_open', value: true, days: 1 }, 'items.0'],
    ['a window_open value that is not a boolean', { field: 'window_open', value: 1 }, 'items.0'],
    // `assignee` is never a condition: `me` depends on who is looking (BS3, AU-D8).
    ['assignee as a field (me)', { field: 'assignee', value: 'me' }, 'items.0'],
    ['assignee as a field (none)', { field: 'assignee', value: 'none' }, 'items.0'],
    ['an unknown way in', { field: 'came_in_via', values: ['carrier_pigeon'] }, 'items.0.values.0'],
    ['no ways in', { field: 'came_in_via', values: [] }, 'items.0.values'],
    [
      'an unknown automation state',
      { field: 'automation', automation_id: AUTOMATION_ID, state: 'ever' },
      'items.0',
    ],
    [
      'got_message without its number',
      { field: 'automation', automation_id: AUTOMATION_ID, state: 'got_message' },
      'items.0.message_number',
    ],
    [
      'a number on ran',
      { field: 'automation', automation_id: AUTOMATION_ID, state: 'ran', message_number: 1 },
      'items.0.message_number',
    ],
    [
      'a number without got_message',
      { field: 'automation', automation_id: AUTOMATION_ID, state: 'started', message_number: 1 },
      'items.0.message_number',
    ],
    [
      'a malformed automation id',
      { field: 'automation', automation_id: 'aut_1', state: 'ran' },
      'items.0.automation_id',
    ],
    // The segment fields' own rules (BC12): a refused refinement or an out-of-range value names its
    // key; a rule over the whole condition (`active`'s one window) reports on the condition itself.
    [
      'first_automation without an automation id',
      { field: 'came_in', via: 'first_automation', value: 'spring' },
      'items.0.value',
    ],
    ['a value on an ad', { field: 'came_in', via: 'ad', value: 'x' }, 'items.0.value'],
    ['a post that is not a media id', { field: 'commented', post: 'abc' }, 'items.0.post'],
    [
      'active with two windows',
      { field: 'active', last_message_within_hours: 2, last_message_within_days: 2 },
      'items.0',
    ],
    ['active with none', { field: 'active' }, 'items.0'],
    ['more than 365 days', { field: 'no_broadcast', days: 366 }, 'items.0.days'],
    ['a malformed first_seen time', { field: 'first_seen', from: 'yesterday' }, 'items.0.from'],
    ['a negative followers min', { field: 'followers', min: -1 }, 'items.0.min'],
    // A wrong type (a fraction, text) fails every member of the condition-or-group union, so zod
    // reports the refusal on the condition itself; an out-of-range whole number names its key.
    ['a followers max that is not whole', { field: 'followers', max: 1.5 }, 'items.0'],
    [
      'a followers max past the largest count',
      { field: 'followers', max: CONTACT_FOLLOWERS_COUNT_MAX + 1 },
      'items.0.max',
    ],
    ['a followers min sent as text', { field: 'followers', min: '100' }, 'items.0'],
    ['an unknown key on followers', { field: 'followers', min: 1, value: true }, 'items.0'],
    [
      'a followed_by_account value that is not a boolean',
      { field: 'followed_by_account', value: 'true' },
      'items.0',
    ],
    ['followed_by_account without its value', { field: 'followed_by_account' }, 'items.0'],
    [
      'an unknown key on followed_by_account',
      { field: 'followed_by_account', value: true, checked_at: '2026-11-01T00:00:00.000Z' },
      'items.0',
    ],
    [
      'a followed_by_account value of null',
      { field: 'followed_by_account', value: null },
      'items.0',
    ],
    [
      'a malformed property id',
      { field: 'property', property_id: 'cprop_1', operator: 'is_set' },
      'items.0.property_id',
    ],
    [
      "another entity's id as the property",
      { field: 'property', property_id: AUTOMATION_ID, operator: 'is_set' },
      'items.0.property_id',
    ],
    // An unknown operator is a wrong value of an enum: zod reports it on the condition itself.
    [
      'an unknown property operator',
      { field: 'property', property_id: PROPERTY_ID, operator: 'starts_with', value: 'a' },
      'items.0',
    ],
    ['a property without its operator', { field: 'property', property_id: PROPERTY_ID }, 'items.0'],
    [
      'an unknown key on property',
      { field: 'property', property_id: PROPERTY_ID, operator: 'is_set', key: 'size' },
      'items.0',
    ],
    [
      'an empty values list',
      { field: 'property', property_id: PROPERTY_ID, operator: 'is_any_of', values: [] },
      'items.0.values',
    ],
    [
      'days past ten years',
      { field: 'property', property_id: PROPERTY_ID, operator: 'within_last_days', days: 3651 },
      'items.0.days',
    ],
    [
      'zero days',
      { field: 'property', property_id: PROPERTY_ID, operator: 'within_last_days', days: 0 },
      'items.0.days',
    ],
  ])('refuses %s', (_label, condition, path) => {
    expect(refusal(tree([condition])).map((issue) => issue.path)).toContain(path);
  });

  it('refuses an unknown key on the tree and on a group', () => {
    expect(
      refusal({ ...(tree([{ field: 'has_email', value: true }]) as object), extra: 1 }),
    ).toEqual([expect.objectContaining({ path: '' })]);
    expect(
      refusal(tree([{ op: 'or', items: [{ field: 'has_email', value: true }], extra: 1 }])).map(
        (issue) => issue.path,
      ),
    ).toContain('items.0');
  });

  it('accepts a second level and refuses a third (AU-A10)', () => {
    const inner = { op: 'or', items: [{ field: 'has_email', value: true }] };
    expect(segmentConditionsSchema.safeParse(tree([inner])).success).toBe(true);
    const third = {
      op: 'or',
      items: [{ op: 'and', items: [{ field: 'has_email', value: true }] }],
    };
    expect(refusal(tree([third])).length).toBeGreaterThan(0);
  });

  it('accepts 20 conditions and refuses 21, counted over every group (AU-A10)', () => {
    const condition = { field: 'opted_out', value: false };
    const twenty = {
      op: 'and',
      items: [{ op: 'or', items: Array(10).fill(condition) }, ...Array(10).fill(condition)],
    };
    expect(segmentConditionsSchema.safeParse(twenty).success).toBe(true);
    const twentyOne = { ...twenty, items: [...twenty.items, condition] };
    expect(refusal(twentyOne)).toEqual([
      { path: 'items', message: 'errors:validation.segmentConditionsTooMany' },
    ]);
  });

  it('caps a write body at 4,000 characters of JSON; a stored tree is re-read uncapped (AU-A11)', () => {
    const atCap = treeWithJsonLength(CONDITIONS_MAX_CHARACTERS);
    const overCap = treeWithJsonLength(CONDITIONS_MAX_CHARACTERS + 1);

    expect(segmentConditionsBodySchema.safeParse(atCap).success).toBe(true);
    const refused = segmentConditionsBodySchema.safeParse(overCap);
    expect(refused.success).toBe(false);
    expect(refused.error?.issues.map((issue) => issue.message)).toEqual([
      'errors:validation.conditionsTooLong',
    ]);
    expect(segmentConditionsSchema.safeParse(overCap).success).toBe(true);
  });

  it('first_seen needs from or to, and from before to (to exclusive)', () => {
    expect(refusal(tree([{ field: 'first_seen' }]))).toEqual([
      { path: 'items.0', message: 'errors:validation.sendAtLeastOneField' },
    ]);
    const sameInstant = '2026-11-01T00:00:00.000Z';
    expect(refusal(tree([{ field: 'first_seen', from: sameInstant, to: sameInstant }]))).toEqual([
      { path: 'items.0.from', message: 'errors:validation.rangeStartBeforeEnd' },
    ]);
    expect(
      refusal(
        tree([
          { field: 'first_seen', from: '2026-12-01T00:00:00.000Z', to: '2026-11-01T00:00:00.000Z' },
        ]),
      ),
    ).toEqual([{ path: 'items.0.from', message: 'errors:validation.rangeStartBeforeEnd' }]);
  });

  it('followers needs min or max, and min not above max — both inclusive (R5, CT6)', () => {
    expect(refusal(tree([{ field: 'followers' }]))).toEqual([
      { path: 'items.0', message: 'errors:validation.sendAtLeastOneField' },
    ]);
    expect(refusal(tree([{ field: 'followers', min: 101, max: 100 }]))).toEqual([
      { path: 'items.0.min', message: 'errors:validation.rangeStartBeforeEnd' },
    ]);
    expect(
      segmentConditionsSchema.safeParse(tree([{ field: 'followers', min: 100, max: 100 }])).success,
    ).toBe(true);
  });
});

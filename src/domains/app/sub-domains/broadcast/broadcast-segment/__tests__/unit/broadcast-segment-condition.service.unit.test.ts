import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ValidationError } from '@/shared/errors/index.js';
import type { ContactFilter } from '@/domains/app/sub-domains/contact/contact.types.js';
import { BroadcastSegmentConditionService } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.service.js';

// The reference lookup reads no database here: each test says which automations and custom
// properties the account holds, and which stored trees name a property.
const conditionLookup = vi.hoisted(() => ({
  findAccountAutomationIds: vi.fn(async () => new Map<string, number>()),
  findAccountProperties: vi.fn(
    async () =>
      new Map<
        string,
        {
          id: number;
          propertyType: 'text' | 'number' | 'yes_no' | 'date' | 'one_of';
          optionValues: string[];
        }
      >(),
  ),
  findConditionsNamingProperty: vi.fn(async (): Promise<unknown[]> => []),
}));
vi.mock(
  '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.repository.js',
  async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
      ...actual,
      BroadcastSegmentConditionRepository: class {
        findAccountAutomationIds = conditionLookup.findAccountAutomationIds;
        findAccountBroadcastIds = async () => new Map<string, number>();
        findAccountProperties = conditionLookup.findAccountProperties;
        findConditionsNamingProperty = conditionLookup.findConditionsNamingProperty;
      },
    };
  },
);

const AUTOMATION_PUBLIC_ID = 'aut_a1b2c3d4e5f6g7h8i9j0k';
const PROPERTY_PUBLIC_ID = 'cprop_a1b2c3d4e5f6g7h8i9j0k';
const ACCOUNT = { organizationId: 7, channelAccountId: 3 };

/** The account holds the property `PROPERTY_PUBLIC_ID` of this type (internal id 41). */
function holdProperty(
  propertyType: 'text' | 'number' | 'yes_no' | 'date' | 'one_of',
  optionValues: string[] = [],
): void {
  conditionLookup.findAccountProperties.mockResolvedValue(
    new Map([[PROPERTY_PUBLIC_ID, { id: 41, propertyType, optionValues }]]),
  );
}

/** A one-level `and` tree of one `property` condition on `PROPERTY_PUBLIC_ID`. */
function propertyTree(condition: Record<string, unknown>) {
  return {
    op: 'and' as const,
    items: [{ field: 'property' as const, property_id: PROPERTY_PUBLIC_ID, ...condition }],
  } as unknown as Parameters<
    BroadcastSegmentConditionService['resolveConditionReferences']
  >[0]['conditions'];
}

/** The contact list's filter with nothing set but `overrides`. */
function contactFilter(overrides: Partial<ContactFilter> = {}): ContactFilter {
  return {
    q: undefined,
    tags: [],
    tagsMatch: undefined,
    hasEmail: undefined,
    hasPhone: undefined,
    isFollowingAccount: undefined,
    isFollowedByAccount: undefined,
    firstSeenFrom: undefined,
    firstSeenTo: undefined,
    automationPublicId: undefined,
    isOptedOut: undefined,
    isAutomationsPaused: undefined,
    cameInVia: [],
    firstAutomationPublicId: undefined,
    isInAutomation: undefined,
    isUnread: undefined,
    assignee: undefined,
    isWindowOpen: undefined,
    followersMin: undefined,
    followersMax: undefined,
    conditionsText: undefined,
    ...overrides,
  };
}

/** The `errors[]` of a refused call: each item's field and message key. */
async function refusedItems(
  call: () => unknown,
): Promise<Array<{ field: string; messageKey: string | undefined }>> {
  let caught: unknown;
  try {
    await call();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ValidationError);
  return ((caught as ValidationError).errors ?? []).map((item) => ({
    field: item.field,
    messageKey: item.messageKey,
  }));
}

/** The SQL text of a built `WHERE` part. */
function sqlText(where: unknown): string {
  return new PgDialect().sqlToQuery(where as Parameters<PgDialect['sqlToQuery']>[0]).sql;
}

/**
 * The one condition language's service (feat-audience routes-final § 2.B BS2, BS4, BS6, BSC4; CT1,
 * CB1): the request parse and its error fields per caller, the strict re-read of a stored tree, the
 * reference check, and the contact filter port in request and stored mode.
 */
describe('BroadcastSegmentConditionService', () => {
  const service = new BroadcastSegmentConditionService();

  beforeEach(() => {
    conditionLookup.findAccountAutomationIds.mockReset();
    conditionLookup.findAccountAutomationIds.mockResolvedValue(new Map());
    conditionLookup.findAccountProperties.mockReset();
    conditionLookup.findAccountProperties.mockResolvedValue(new Map());
    conditionLookup.findConditionsNamingProperty.mockReset();
    conditionLookup.findConditionsNamingProperty.mockResolvedValue([]);
  });

  describe('parseConditionsText (CT1)', () => {
    it('answers malformed JSON with 400 at the field, conditionsNotJson', async () => {
      expect(
        await refusedItems(() =>
          service.parseConditionsText({ text: '{"op":', field: 'querystring.conditions' }),
        ),
      ).toEqual([
        { field: 'querystring.conditions', messageKey: 'errors:validation.conditionsNotJson' },
      ]);
    });

    it('answers a schema issue at <field>.<path>', async () => {
      const text = JSON.stringify({ op: 'and', items: [{ field: 'opted_out', value: 'yes' }] });
      expect(
        (
          await refusedItems(() =>
            service.parseConditionsText({ text, field: 'querystring.conditions' }),
          )
        ).map((item) => item.field),
      ).toEqual(['querystring.conditions.items.0']);
    });

    it('parses a valid tree', () => {
      const tree = { op: 'and', items: [{ field: 'has_email', value: true }] };
      expect(
        service.parseConditionsText({
          text: JSON.stringify(tree),
          field: 'querystring.conditions',
        }),
      ).toEqual(tree);
    });
  });

  describe('readStoredConditions (BS4)', () => {
    it('re-reads a stored tree strictly: an unknown field or key is null', () => {
      expect(
        service.readStoredConditions({ op: 'and', items: [{ field: 'zodiac', sign: 'leo' }] }),
      ).toBeNull();
      expect(
        service.readStoredConditions({
          op: 'and',
          items: [{ field: 'details', has: 'email', extra: true }],
        }),
      ).toBeNull();
      expect(service.readStoredConditions('not a tree')).toBeNull();
    });

    it('reads a stored tree over the 4,000-character write cap (AU-A11 caps writes only)', () => {
      const long = {
        op: 'and',
        items: Array(5).fill({
          field: 'tags',
          match: 'any',
          values: Array(20).fill('x'.repeat(50)),
        }),
      };
      expect(JSON.stringify(long).length).toBeGreaterThan(4000);
      expect(service.readStoredConditions(long)).toEqual(long);
    });
  });

  describe('resolveConditionReferences (BS6)', () => {
    const conditions = {
      op: 'and' as const,
      items: [
        {
          field: 'automation' as const,
          automation_id: AUTOMATION_PUBLIC_ID,
          state: 'ran' as const,
        },
      ],
    };

    it('answers 400 at the named field on an automation the account does not hold', async () => {
      expect(
        await refusedItems(() =>
          service.resolveConditionReferences({ ...ACCOUNT, conditions, field: 'conditions' }),
        ),
      ).toEqual([
        { field: 'conditions', messageKey: 'errors:validation.segmentConditionsForeignId' },
      ]);
      expect(conditionLookup.findAccountAutomationIds).toHaveBeenCalledWith({
        ...ACCOUNT,
        automationPublicIds: [AUTOMATION_PUBLIC_ID],
        liveOnly: false,
      });
    });

    it("answers a stored tree's missing automations instead of refusing", async () => {
      const resolved = await service.resolveConditionReferences({
        ...ACCOUNT,
        conditions,
        field: null,
      });
      expect(resolved.missingAutomationPublicIds).toEqual([AUTOMATION_PUBLIC_ID]);
    });

    it("resolves the account's automation to its internal id", async () => {
      conditionLookup.findAccountAutomationIds.mockResolvedValue(
        new Map([[AUTOMATION_PUBLIC_ID, 52]]),
      );
      const resolved = await service.resolveConditionReferences({
        ...ACCOUNT,
        conditions,
        field: 'conditions',
      });
      expect(resolved.missingAutomationPublicIds).toEqual([]);
      expect(resolved.references.automationIds.get(AUTOMATION_PUBLIC_ID)).toBe(52);
      // A tree naming no property reads no property.
      expect(conditionLookup.findAccountProperties).not.toHaveBeenCalled();
    });
  });

  describe('resolveConditionReferences — the property condition (feat-audience § 1.B.10, R7)', () => {
    it("answers 400 at the condition's property_id for a property the account does not hold, locking the ones it does", async () => {
      expect(
        await refusedItems(() =>
          service.resolveConditionReferences({
            ...ACCOUNT,
            conditions: propertyTree({ operator: 'is_set' }),
            field: 'conditions',
          }),
        ),
      ).toEqual([
        {
          field: 'conditions.items.0.property_id',
          messageKey: 'errors:validation.conditionsForeignProperty',
        },
      ]);
      expect(conditionLookup.findAccountProperties).toHaveBeenCalledWith({
        ...ACCOUNT,
        propertyPublicIds: [PROPERTY_PUBLIC_ID],
        lockForShare: true,
      });
    });

    it.each([
      ['text', { operator: 'greater_than', value: 3 }],
      ['number', { operator: 'contains', value: 'red' }],
      ['yes_no', { operator: 'is_not', value: 'yes' }],
      ['date', { operator: 'equals', value: 3 }],
      ['one_of', { operator: 'is', value: 'gold' }],
    ] as const)(
      'answers 400 at operator for an operator a %s property does not take',
      async (type, condition) => {
        holdProperty(type, ['gold']);
        expect(
          await refusedItems(() =>
            service.resolveConditionReferences({
              ...ACCOUNT,
              conditions: propertyTree(condition),
              field: 'conditions',
            }),
          ),
        ).toEqual([
          {
            field: 'conditions.items.0.operator',
            messageKey: 'errors:validation.conditionsPropertyOperator',
          },
        ]);
      },
    );

    it('answers 400 at each value key the operator does not take, and at the one it needs', async () => {
      holdProperty('number');
      expect(
        await refusedItems(() =>
          service.resolveConditionReferences({
            ...ACCOUNT,
            conditions: propertyTree({ operator: 'equals', values: ['1'] }),
            field: 'conditions',
          }),
        ),
      ).toEqual([
        {
          field: 'conditions.items.0.value',
          messageKey: 'errors:validation.conditionsPropertyOperator',
        },
        {
          field: 'conditions.items.0.values',
          messageKey: 'errors:validation.conditionsPropertyOperator',
        },
      ]);
      expect(
        (
          await refusedItems(() =>
            service.resolveConditionReferences({
              ...ACCOUNT,
              conditions: propertyTree({ operator: 'is_set', value: 1 }),
              field: 'conditions',
            }),
          )
        ).map((item) => item.field),
      ).toEqual(['conditions.items.0.value']);
    });

    it.each([
      ['number', { operator: 'at_least', value: 1.23456 }, 'value', 'contactPropertyValueNumber'],
      ['yes_no', { operator: 'is', value: 'yes' }, 'value', 'contactPropertyValueYesNo'],
      ['date', { operator: 'on', value: '2026-02-30' }, 'value', 'contactPropertyValueDate'],
      [
        'text',
        { operator: 'contains', value: 'x'.repeat(101) },
        'value',
        'contactPropertyValueText',
      ],
      ['text', { operator: 'is', value: '   ' }, 'value', 'contactPropertyValueText'],
      [
        'one_of',
        { operator: 'is_any_of', values: ['gold', 'platinum'] },
        'values.1',
        'contactPropertyValueOption',
      ],
      ['one_of', { operator: 'is_none_of', values: ['gold', 'gold'] }, 'values', 'eachValueOnce'],
      ['number', { operator: 'between', min: 10, max: 1 }, 'min', 'rangeStartBeforeEnd'],
      [
        'date',
        { operator: 'between', from: '2026-12-31', to: '2026-01-01' },
        'from',
        'rangeStartBeforeEnd',
      ],
    ] as const)(
      'answers 400 at the key for a %s value its definition refuses (%j)',
      async (type, condition, key, messageKey) => {
        holdProperty(type, ['gold', 'silver']);
        expect(
          await refusedItems(() =>
            service.resolveConditionReferences({
              ...ACCOUNT,
              conditions: propertyTree(condition),
              field: 'conditions',
            }),
          ),
        ).toEqual([
          { field: `conditions.items.0.${key}`, messageKey: `errors:validation.${messageKey}` },
        ]);
      },
    );

    it('names the path inside a second-level group', async () => {
      const conditions = {
        op: 'and',
        items: [
          { field: 'has_email', value: true },
          {
            op: 'or',
            items: [
              { field: 'opted_out', value: false },
              { field: 'property', property_id: PROPERTY_PUBLIC_ID, operator: 'is_set' },
            ],
          },
        ],
      } as unknown as Parameters<
        BroadcastSegmentConditionService['resolveConditionReferences']
      >[0]['conditions'];
      expect(
        (
          await refusedItems(() =>
            service.resolveConditionReferences({ ...ACCOUNT, conditions, field: 'conditions' }),
          )
        ).map((item) => item.field),
      ).toEqual(['conditions.items.1.items.1.property_id']);
    });

    it('resolves a fitting condition of every type', async () => {
      for (const [type, condition] of [
        ['text', { operator: 'is', value: 'red' }],
        ['number', { operator: 'between', min: 1, max: 1 }],
        ['yes_no', { operator: 'is', value: false }],
        ['date', { operator: 'within_last_days', days: 30 }],
        ['one_of', { operator: 'is_none_of', values: ['silver'] }],
      ] as const) {
        holdProperty(type, ['gold', 'silver']);
        const resolved = await service.resolveConditionReferences({
          ...ACCOUNT,
          conditions: propertyTree(condition),
          field: 'conditions',
        });
        expect(resolved.missingPropertyPublicIds).toEqual([]);
        expect(resolved.references.properties?.get(PROPERTY_PUBLIC_ID)?.id).toBe(41);
      }
    });

    it("answers a stored tree's gone or unfitting property instead of refusing, without a lock", async () => {
      const gone = await service.resolveConditionReferences({
        ...ACCOUNT,
        conditions: propertyTree({ operator: 'is_set' }),
        field: null,
      });
      expect(gone.missingPropertyPublicIds).toEqual([PROPERTY_PUBLIC_ID]);
      expect(conditionLookup.findAccountProperties).toHaveBeenCalledWith({
        ...ACCOUNT,
        propertyPublicIds: [PROPERTY_PUBLIC_ID],
        lockForShare: false,
      });
      holdProperty('one_of', ['silver']);
      const unfit = await service.resolveConditionReferences({
        ...ACCOUNT,
        conditions: propertyTree({ operator: 'is_any_of', values: ['gold'] }),
        field: null,
      });
      expect(unfit.missingPropertyPublicIds).toEqual([PROPERTY_PUBLIC_ID]);
    });
  });

  describe('findPropertyUsage (CP8, CP9, AU-A16, AU-A17)', () => {
    it('answers not named when no stored tree names the property', async () => {
      expect(
        await service.findPropertyUsage({
          ...ACCOUNT,
          contactPropertyPublicId: PROPERTY_PUBLIC_ID,
        }),
      ).toEqual({ isNamed: false, namedOptionValues: [] });
      expect(conditionLookup.findConditionsNamingProperty).toHaveBeenCalledWith({
        ...ACCOUNT,
        contactPropertyPublicId: PROPERTY_PUBLIC_ID,
      });
    });

    it("collects the option values the naming trees' conditions list, in groups too, for this property only", async () => {
      conditionLookup.findConditionsNamingProperty.mockResolvedValue([
        {
          op: 'and',
          items: [
            {
              field: 'property',
              property_id: PROPERTY_PUBLIC_ID,
              operator: 'is_any_of',
              values: ['gold'],
            },
            {
              op: 'or',
              items: [
                {
                  field: 'property',
                  property_id: PROPERTY_PUBLIC_ID,
                  operator: 'is_none_of',
                  values: ['silver', 'gold'],
                },
                {
                  field: 'property',
                  property_id: 'cprop_z9y8x7w6v5u4t3s2r1q0p',
                  operator: 'is_any_of',
                  values: ['bronze'],
                },
              ],
            },
          ],
        },
        {
          op: 'and',
          items: [{ field: 'property', property_id: PROPERTY_PUBLIC_ID, operator: 'is_set' }],
        },
      ]);
      const usage = await service.findPropertyUsage({
        ...ACCOUNT,
        contactPropertyPublicId: PROPERTY_PUBLIC_ID,
      });
      expect(usage.isNamed).toBe(true);
      expect([...usage.namedOptionValues].sort()).toEqual(['gold', 'silver']);
    });
  });

  describe('buildContactFilterSql — the contact filter port (CT1–CT3, CB1)', () => {
    it.each([
      ['querystring', 'querystring.conditions'],
      ['body.filter', 'body.filter.conditions'],
    ])('prefixes the conditions errors with the caller field %s', async (field, expected) => {
      expect(
        await refusedItems(() =>
          service.buildContactFilterSql({
            ...ACCOUNT,
            filter: contactFilter({ conditionsText: 'not json' }),
            field,
          }),
        ),
      ).toEqual([{ field: expected, messageKey: 'errors:validation.conditionsNotJson' }]);
      expect(
        (
          await refusedItems(() =>
            service.buildContactFilterSql({
              ...ACCOUNT,
              filter: contactFilter({
                conditionsText: JSON.stringify({ op: 'and', items: [{ field: 'nope' }] }),
              }),
              field,
            }),
          )
        ).map((item) => item.field),
      ).toEqual([`${expected}.items.0`]);
    });

    it('answers 400 at <field>.conditions on a tree automation the account does not hold', async () => {
      const conditionsText = JSON.stringify({
        op: 'and',
        items: [{ field: 'automation', automation_id: AUTOMATION_PUBLIC_ID, state: 'ran' }],
      });
      expect(
        await refusedItems(() =>
          service.buildContactFilterSql({
            ...ACCOUNT,
            filter: contactFilter({ conditionsText }),
            field: 'querystring',
          }),
        ),
      ).toEqual([
        {
          field: 'querystring.conditions',
          messageKey: 'errors:validation.segmentConditionsForeignId',
        },
      ]);
    });

    it("selects nobody for a flat automation_id the account does not hold (today's empty page)", async () => {
      const built = await service.buildContactFilterSql({
        ...ACCOUNT,
        filter: contactFilter({ automationPublicId: AUTOMATION_PUBLIC_ID }),
        field: 'querystring',
      });
      expect(built.isReadable).toBe(true);
      expect(built.isReadable && sqlText(built.where)).toBe('false');
    });

    it('answers no filter for an empty filter, reading no reference', async () => {
      const built = await service.buildContactFilterSql({
        ...ACCOUNT,
        filter: contactFilter(),
        field: 'querystring',
      });
      expect(built).toEqual({ isReadable: true, where: undefined });
    });

    it('builds the flat twins AND the tree', async () => {
      const built = await service.buildContactFilterSql({
        ...ACCOUNT,
        filter: contactFilter({
          hasEmail: true,
          conditionsText: JSON.stringify({
            op: 'and',
            items: [{ field: 'opted_out', value: false }],
          }),
        }),
        field: 'querystring',
      });
      expect(built.isReadable).toBe(true);
      const text = built.isReadable ? sqlText(built.where) : '';
      expect(text).toContain('"email"');
      expect(text).toContain('"opted_out_at"');
    });

    it("answers 400 at the condition's property_id for a property the account does not hold, read without a lock", async () => {
      const conditionsText = JSON.stringify(propertyTree({ operator: 'is_set' }));
      expect(
        await refusedItems(() =>
          service.buildContactFilterSql({
            ...ACCOUNT,
            filter: contactFilter({ conditionsText }),
            field: 'querystring',
          }),
        ),
      ).toEqual([
        {
          field: 'querystring.conditions.items.0.property_id',
          messageKey: 'errors:validation.conditionsForeignProperty',
        },
      ]);
      expect(conditionLookup.findAccountProperties).toHaveBeenCalledWith({
        ...ACCOUNT,
        propertyPublicIds: [PROPERTY_PUBLIC_ID],
      });
    });

    it('builds a property condition as a probe of her value', async () => {
      holdProperty('number');
      const built = await service.buildContactFilterSql({
        ...ACCOUNT,
        filter: contactFilter({
          conditionsText: JSON.stringify(propertyTree({ operator: 'at_least', value: 40 })),
        }),
        field: 'querystring',
      });
      expect(built.isReadable).toBe(true);
      const text = built.isReadable ? sqlText(built.where) : '';
      expect(text).toContain('"contact_property_values"');
      expect(text).toContain('"value_number" >=');
    });

    it.each([
      ['not JSON', contactFilter({ conditionsText: '{"op":' })],
      [
        'an unknown field',
        contactFilter({
          conditionsText: JSON.stringify({ op: 'and', items: [{ field: 'nope' }] }),
        }),
      ],
      [
        'a flat automation that is gone',
        contactFilter({ automationPublicId: AUTOMATION_PUBLIC_ID }),
      ],
      [
        'a tree automation that is gone',
        contactFilter({
          conditionsText: JSON.stringify({
            op: 'and',
            items: [{ field: 'automation', automation_id: AUTOMATION_PUBLIC_ID, state: 'ran' }],
          }),
        }),
      ],
      [
        'a property that is gone',
        contactFilter({ conditionsText: JSON.stringify(propertyTree({ operator: 'is_set' })) }),
      ],
    ])(
      'reads a stored filter with %s as not readable — never wider (CB1)',
      async (_label, filter) => {
        expect(await service.buildContactFilterSql({ ...ACCOUNT, filter, field: null })).toEqual({
          isReadable: false,
        });
      },
    );
  });
});

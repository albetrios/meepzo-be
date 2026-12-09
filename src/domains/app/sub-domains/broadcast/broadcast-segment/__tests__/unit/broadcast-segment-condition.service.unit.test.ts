import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ValidationError } from '@/shared/errors/index.js';
import type { ContactFilter } from '@/domains/app/sub-domains/contact/contact.types.js';
import { BroadcastSegmentConditionService } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.service.js';

// The reference lookup reads no database here: each test says which automations the account holds.
const conditionLookup = vi.hoisted(() => ({
  findAccountAutomationIds: vi.fn(async () => new Map<string, number>()),
}));
vi.mock(
  '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.repository.js',
  async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
      ...actual,
      BroadcastSegmentConditionRepository: class {
        findAccountAutomationIds = conditionLookup.findAccountAutomationIds;
      },
    };
  },
);

const AUTOMATION_PUBLIC_ID = 'aut_a1b2c3d4e5f6g7h8i9j0k';
const ACCOUNT = { organizationId: 7, channelAccountId: 3 };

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

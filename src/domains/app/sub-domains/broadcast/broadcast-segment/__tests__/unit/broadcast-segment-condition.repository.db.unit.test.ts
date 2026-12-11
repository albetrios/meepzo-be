import { and, arrayContains, eq, gte, inArray, isNotNull, isNull, lt, type SQL } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { MILLISECONDS_PER_DAY, MILLISECONDS_PER_HOUR } from '@/shared/constants/ttl.constants.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import { contact_activities } from '@/domains/app/sub-domains/contact/contact-activity.schema.js';
import type { ContactFilter } from '@/domains/app/sub-domains/contact/contact.types.js';
import { contactHadRunOfAutomation } from '@/domains/app/sub-domains/automation/automation-run/automation-run.schema.js';
import { appContactInboxConditions } from '@/domains/app/app-contact-inbox.repository.js';
import { insertInstagramConversation } from '@/domains/app/sub-domains/instagram-conversation/__tests__/factories/instagram-conversation.factory.js';
import {
  type ConditionReferences,
  buildConditionTreeSql,
  buildSegmentAudienceCondition,
  contactFilterConditionsSql,
} from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.repository.js';
import type {
  SegmentCondition,
  SegmentConditions,
} from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.dto.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import { BroadcastSegmentConditionService } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.service.js';
import {
  type ContactPropertyFixtureRow,
  insertContactProperty,
  insertContactPropertyValue,
} from '@/domains/app/sub-domains/contact/contact-property/__tests__/factories/contact-property.factory.js';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/** A time `milliseconds` ago. */
function ago(milliseconds: number): Date {
  return new Date(Date.now() - milliseconds);
}

/** The contact list's filter with nothing set but `overrides`. */
function contactFilter(overrides: Partial<ContactFilter>): ContactFilter {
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

/** A one-condition `and` tree. */
function only(condition: SegmentCondition): SegmentConditions {
  return { op: 'and', items: [condition] };
}

/**
 * The one condition language's builders against the database (feat-audience routes-final § 2.B
 * BS3, BSC3; AU-D7; AC-1): each twin of a contact list flat filter selects exactly the set the old
 * flat filter selected — the old expressions are written out here as they stood before R1 — the
 * tree builder leaves nobody out while the segment audience keeps its exclusions, an unknown field
 * throws, and `ran` reads every stored run while `started` reads the last 90 days. `in_automation`
 * (R2) selects the contacts holding an open run, and its flat twin `is_in_automation` the same set;
 * `has_unread` and `window_open` (R3) select theirs — `false` includes the contacts with no
 * conversation and the ones who never wrote — and their flat twins `is_unread` / `is_window_open`
 * the same sets. `followers` (R5) selects an inclusive range where an unknown count never matches,
 * and the flat `tags` + `tags_match` and `followers_min` / `followers_max` select what their
 * conditions select. `followed_by_account` (R8) selects the contacts the account follows or not —
 * a never-read contact matches neither — and its flat twin `is_followed_by_account` the same set.
 * `property` (R7) selects by her value of one custom property with every operator of every type —
 * each negative includes the contacts with no value — and throws on a property that did not
 * resolve; the usage read finds the live segments and the broadcasts that are not done or
 * cancelled naming a property, and the option values they list.
 */
describe('broadcast-segment condition builders (database)', () => {
  let organizationId: number;
  let organizationPublicId: string;
  let channelAccountId: number;
  let automationPublicId: string;
  let automationId: number;
  let references: ConditionReferences;
  const firstSeenEdge = new Date('2026-11-15T00:00:00.000Z');
  const ids: Record<string, number> = {};

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    organizationId = organization.id;
    organizationPublicId = organization.public_id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    const automation = await insertAutomation({ organizationId, instagramAccountId: account.id });
    automationPublicId = automation.public_id;
    automationId = automation.id;
    references = { automationIds: new Map([[automation.public_id, automation.id]]) };
    const contact = async (
      name: string,
      overrides: Omit<Parameters<typeof insertContact>[0], 'organizationId' | 'instagramAccountId'>,
    ) => {
      ids[name] = (
        await insertContact({
          organizationId,
          instagramAccountId: account.id,
          username: name,
          first_seen_at: new Date('2026-12-01T00:00:00.000Z'),
          ...overrides,
        })
      ).id;
    };

    // Followers: avery 1,500, blake 100, gray unknown (never read), river 0. The account follows
    // river, not avery; blake and gray were never read for it (R8).
    await contact('avery', {
      tags: ['vip', 'buyer'],
      followers_count: 1500,
      email: 'avery@example.com',
      email_collected_at: new Date(),
      is_following_account: true,
      follow_checked_at: new Date(),
      is_followed_by_account: false,
      came_in_via: 'comment',
      first_automation_id: automation.id,
      first_seen_at: new Date('2026-11-01T00:00:00.000Z'),
    });
    await contact('blake', {
      tags: ['vip'],
      followers_count: 100,
      phone: '+14155550123',
      phone_collected_at: new Date(),
      is_following_account: false,
      follow_checked_at: new Date(),
      came_in_via: 'story_reply',
      opted_out_at: new Date(),
    });
    await contact('gray', {
      tags: [],
      came_in_via: 'ref_link',
      came_in_ref: 'spring',
      automations_off_at: new Date(),
      first_seen_at: firstSeenEdge,
    });
    await contact('river', {
      tags: ['buyer'],
      followers_count: 0,
      is_followed_by_account: true,
      last_broadcast_at: ago(MILLISECONDS_PER_HOUR),
    });
    // Ran the automation 100 days ago: inside `ran` (no lookback), outside `started` (90 days).
    await insertAutomationRun({
      organizationId,
      automationId: automation.id,
      contactId: ids.avery ?? 0,
      status: 'completed',
      current_step: 'messages',
      waiting_for: null,
      waiting_since_at: null,
      started_at: ago(100 * MILLISECONDS_PER_DAY),
      trigger_occurred_at: ago(100 * MILLISECONDS_PER_DAY),
      completed_at: ago(100 * MILLISECONDS_PER_DAY),
    });
    // Ran it this week: inside both.
    await insertAutomationRun({
      organizationId,
      automationId: automation.id,
      contactId: ids.blake ?? 0,
      status: 'completed',
      current_step: 'messages',
      waiting_for: null,
      waiting_since_at: null,
      completed_at: new Date(),
    });
  });

  /** The live contacts of the account a `WHERE` part selects, by username. */
  async function select(where: SQL | undefined): Promise<string[]> {
    const rows = await getOperatorDatabase()
      .select({ username: contacts.username })
      .from(contacts)
      .innerJoin(
        contact_activities,
        and(
          eq(contact_activities.organization_id, contacts.organization_id),
          eq(contact_activities.contact_id, contacts.id),
        ),
      )
      .where(
        and(
          eq(contacts.organization_id, organizationId),
          eq(contacts.channel_account_id, channelAccountId),
          isNull(contacts.deleted_at),
          where,
        ),
      );
    return rows.map((row) => row.username ?? '').sort();
  }

  /** The twin's set and the old flat filter's set — equal, and neither empty nor everyone. */
  async function expectSameSet(filter: Partial<ContactFilter>, oldFlatFilter: SQL | undefined) {
    const twinSet = await select(
      contactFilterConditionsSql({ filter: contactFilter(filter), references }),
    );
    expect(twinSet).toEqual(await select(oldFlatFilter));
    expect(twinSet.length).toBeGreaterThan(0);
    expect(twinSet.length).toBeLessThan(4);
  }

  it('tags: every one held (tags @> …) — without a mode and with tags_match all (R5)', async () => {
    await expectSameSet({ tags: ['vip'] }, arrayContains(contacts.tags, ['vip']));
    await expectSameSet({ tags: ['vip', 'buyer'] }, arrayContains(contacts.tags, ['vip', 'buyer']));
    await expectSameSet(
      { tags: ['vip', 'buyer'], tagsMatch: 'all' },
      arrayContains(contacts.tags, ['vip', 'buyer']),
    );
  });

  it.each([
    ['all', ['vip', 'buyer'], ['avery']],
    ['any', ['vip', 'buyer'], ['avery', 'blake', 'river']],
    ['none', ['vip'], ['gray', 'river']],
  ] as const)(
    'tags_match %s of %j: the flat twin selects what the tags condition selects; none includes the untagged (R5, CT5)',
    async (match, tags, expected) => {
      const conditionSet = await select(
        buildConditionTreeSql({
          conditions: only({ field: 'tags', match, values: [...tags] }),
          references,
        }),
      );
      expect(conditionSet).toEqual(expected);
      expect(
        await select(
          contactFilterConditionsSql({
            filter: contactFilter({ tags: [...tags], tagsMatch: match }),
            references,
          }),
        ),
      ).toEqual(conditionSet);
    },
  );

  it.each<[{ min?: number; max?: number }, string[]]>([
    [{ min: 100 }, ['avery', 'blake']],
    [{ max: 100 }, ['blake', 'river']],
    [{ min: 100, max: 100 }, ['blake']],
    [{ min: 0 }, ['avery', 'blake', 'river']],
    [{ min: 101, max: 1499 }, []],
  ])(
    'followers %j: both ends inclusive, an unknown count never matches; the flat twin selects the same set (R5, CT6)',
    async (range, expected) => {
      const conditionSet = await select(
        buildConditionTreeSql({ conditions: only({ field: 'followers', ...range }), references }),
      );
      expect(conditionSet).toEqual(expected);
      expect(
        await select(
          contactFilterConditionsSql({
            filter: contactFilter({ followersMin: range.min, followersMax: range.max }),
            references,
          }),
        ),
      ).toEqual(conditionSet);
    },
  );

  it('followers: an unknown count matches no range, inside an or group too (R5, CT6)', async () => {
    const eitherEnd = {
      op: 'or' as const,
      items: [
        { field: 'followers' as const, min: 1 },
        { field: 'followers' as const, max: 0 },
      ],
    };
    expect(await select(buildConditionTreeSql({ conditions: eitherEnd, references }))).toEqual([
      'avery',
      'blake',
      'river',
    ]);
  });

  it.each([
    [true, ['river']],
    [false, ['avery']],
  ] as const)(
    'followed_by_account %s: a never-read contact matches neither value; the flat twin is_followed_by_account selects the same set (R8, CT11)',
    async (value, expected) => {
      const conditionSet = await select(
        buildConditionTreeSql({
          conditions: only({ field: 'followed_by_account', value }),
          references,
        }),
      );
      expect(conditionSet).toEqual(expected);
      expect(
        await select(
          contactFilterConditionsSql({
            filter: contactFilter({ isFollowedByAccount: value }),
            references,
          }),
        ),
      ).toEqual(conditionSet);
      await expectSameSet(
        { isFollowedByAccount: value },
        eq(contacts.is_followed_by_account, value),
      );
    },
  );

  it.each([true, false])('has_email %s', async (value) => {
    await expectSameSet(
      { hasEmail: value },
      value ? isNotNull(contacts.email) : isNull(contacts.email),
    );
  });

  it.each([true, false])('has_phone %s', async (value) => {
    await expectSameSet(
      { hasPhone: value },
      value ? isNotNull(contacts.phone) : isNull(contacts.phone),
    );
  });

  it.each([true, false])(
    'is_following_account %s (never checked matches neither)',
    async (value) => {
      await expectSameSet({ isFollowingAccount: value }, eq(contacts.is_following_account, value));
    },
  );

  it.each([true, false])('is_opted_out %s', async (value) => {
    await expectSameSet(
      { isOptedOut: value },
      value ? isNotNull(contacts.opted_out_at) : isNull(contacts.opted_out_at),
    );
  });

  it.each([true, false])('is_automations_paused %s', async (value) => {
    await expectSameSet(
      { isAutomationsPaused: value },
      value ? isNotNull(contacts.automations_off_at) : isNull(contacts.automations_off_at),
    );
  });

  it('came_in_via: one or more ways in', async () => {
    await expectSameSet({ cameInVia: ['comment'] }, inArray(contacts.came_in_via, ['comment']));
    await expectSameSet(
      { cameInVia: ['comment', 'story_reply'] },
      inArray(contacts.came_in_via, ['comment', 'story_reply']),
    );
  });

  it("first_automation_id: her first run's automation", async () => {
    await expectSameSet(
      { firstAutomationPublicId: automationPublicId },
      eq(contacts.first_automation_id, automationId),
    );
  });

  it('first_seen_from inclusive, first_seen_to exclusive, and both', async () => {
    await expectSameSet(
      { firstSeenFrom: firstSeenEdge },
      gte(contacts.first_seen_at, firstSeenEdge),
    );
    await expectSameSet({ firstSeenTo: firstSeenEdge }, lt(contacts.first_seen_at, firstSeenEdge));
    const from = new Date('2026-10-01T00:00:00.000Z');
    await expectSameSet(
      { firstSeenFrom: from, firstSeenTo: firstSeenEdge },
      and(gte(contacts.first_seen_at, from), lt(contacts.first_seen_at, firstSeenEdge)),
    );
  });

  it('automation_id: any stored run of the automation (ran, no lookback)', async () => {
    await expectSameSet({ automationPublicId }, contactHadRunOfAutomation(automationId));
  });

  it.each([true, false])(
    'in_automation %s: an open run of any automation, never an ended one; the flat twin selects the same set (R2)',
    async (value) => {
      // Gray is waiting in a run (an open key); avery's and blake's runs have ended.
      await insertAutomationRun({ organizationId, automationId, contactId: ids.gray ?? 0 });

      const conditionSet = await select(
        buildConditionTreeSql({ conditions: only({ field: 'in_automation', value }), references }),
      );
      expect(conditionSet).toEqual(value ? ['gray'] : ['avery', 'blake', 'river']);
      expect(
        await select(
          contactFilterConditionsSql({
            filter: contactFilter({ isInAutomation: value }),
            references,
          }),
        ),
      ).toEqual(conditionSet);
    },
  );

  it.each([true, false])(
    'has_unread %s: unread messages in her conversation; false includes no conversation; the flat twin selects the same set (R3)',
    async (value) => {
      // Avery has two unread; blake read everything; gray and river have no conversation.
      await insertInstagramConversation({
        organizationId,
        channelAccountId,
        contactId: ids.avery ?? 0,
        unread_count: 2,
      });
      await insertInstagramConversation({
        organizationId,
        channelAccountId,
        contactId: ids.blake ?? 0,
        unread_count: 0,
      });

      const conditionSet = await select(
        buildConditionTreeSql({
          conditions: only({ field: 'has_unread', value }),
          references,
          inbox: appContactInboxConditions,
        }),
      );
      expect(conditionSet).toEqual(value ? ['avery'] : ['blake', 'gray', 'river']);
      expect(
        await select(
          contactFilterConditionsSql({
            filter: contactFilter({ isUnread: value }),
            references,
            inbox: appContactInboxConditions,
          }),
        ),
      ).toEqual(conditionSet);
    },
  );

  it.each([true, false])(
    'window_open %s: the 24-hour and the 7-day ad window; false includes never wrote; the flat twin selects the same set (R3, CT9)',
    async (value) => {
      // Avery wrote an hour ago (24-hour window); blake wrote two days ago but started from an ad
      // three days ago (7-day window); gray wrote two days ago (closed); river never wrote.
      await operatorQuery`UPDATE app.contact_activities SET last_direct_message_received_at = ${ago(MILLISECONDS_PER_HOUR)}
        WHERE contact_id = ${ids.avery ?? 0}`;
      await operatorQuery`UPDATE app.contact_activities SET last_direct_message_received_at = ${ago(2 * MILLISECONDS_PER_DAY)},
        ad_conversation_started_at = ${ago(3 * MILLISECONDS_PER_DAY)}
        WHERE contact_id = ${ids.blake ?? 0}`;
      await operatorQuery`UPDATE app.contact_activities SET last_direct_message_received_at = ${ago(2 * MILLISECONDS_PER_DAY)}
        WHERE contact_id = ${ids.gray ?? 0}`;

      const conditionSet = await select(
        buildConditionTreeSql({ conditions: only({ field: 'window_open', value }), references }),
      );
      expect(conditionSet).toEqual(value ? ['avery', 'blake'] : ['gray', 'river']);
      expect(
        await select(
          contactFilterConditionsSql({
            filter: contactFilter({ isWindowOpen: value }),
            references,
          }),
        ),
      ).toEqual(conditionSet);
    },
  );

  it('throws on has_unread without the inbox port instead of reading it as no condition (AU-A9)', () => {
    expect(() =>
      buildConditionTreeSql({
        conditions: only({ field: 'has_unread', value: true }),
        references,
      }),
    ).toThrow('inbox port');
  });

  it('ran reads every stored run; started reads the last 90 days', async () => {
    const ran = only({ field: 'automation', automation_id: automationPublicId, state: 'ran' });
    const started = only({
      field: 'automation',
      automation_id: automationPublicId,
      state: 'started',
    });

    expect(await select(buildConditionTreeSql({ conditions: ran, references }))).toEqual([
      'avery',
      'blake',
    ]);
    expect(await select(buildConditionTreeSql({ conditions: started, references }))).toEqual([
      'blake',
    ]);
  });

  it('the tree builder leaves nobody out; the segment audience keeps its exclusions (AU-D7)', async () => {
    const everyone = {
      op: 'or' as const,
      items: [
        { field: 'opted_out' as const, value: true },
        { field: 'opted_out' as const, value: false },
      ],
    };

    expect(await select(buildConditionTreeSql({ conditions: everyone, references }))).toEqual([
      'avery',
      'blake',
      'gray',
      'river',
    ]);
    // Opted out (blake), paused (gray) and a broadcast in the last 24 hours (river) are left out.
    expect(
      await select(
        buildSegmentAudienceCondition({
          organizationId,
          channelAccountId,
          conditions: everyone,
          references,
        }),
      ),
    ).toEqual(['avery']);
  });

  it('throws on an unknown field instead of reading it as no condition (AU-A2)', () => {
    const unknown = {
      op: 'and',
      items: [{ field: 'zodiac', sign: 'leo' }],
    } as unknown as SegmentConditions;

    expect(() => buildConditionTreeSql({ conditions: unknown, references })).toThrow('zodiac');
  });

  describe('property (feat-audience § 1.B.10, § 2.B.3 row 21, R7)', () => {
    const properties: Record<
      'color' | 'size' | 'vip' | 'birthday' | 'plan',
      ContactPropertyFixtureRow
    > = {} as never;
    /** `YYYY-MM-DD` ten days ago (UTC, as the database's `current_date`). */
    const tenDaysAgo = new Date(Date.now() - 10 * MILLISECONDS_PER_DAY).toISOString().slice(0, 10);

    beforeEach(async () => {
      for (const [key, propertyType] of [
        ['color', 'text'],
        ['size', 'number'],
        ['vip', 'yes_no'],
        ['birthday', 'date'],
        ['plan', 'one_of'],
      ] as const) {
        properties[key] = await insertContactProperty({
          organizationId,
          channelAccountId,
          key,
          label: key,
          propertyType,
        });
      }
      // Avery, blake and river hold values; gray holds none.
      const values: Array<[string, keyof typeof properties, string | number | boolean]> = [
        ['avery', 'color', 'Red Wine'],
        ['avery', 'size', 42],
        ['avery', 'vip', true],
        ['avery', 'birthday', tenDaysAgo],
        ['avery', 'plan', 'gold'],
        ['blake', 'color', 'blue'],
        ['blake', 'size', 38.5],
        ['blake', 'vip', false],
        ['blake', 'birthday', '1994-05-17'],
        ['blake', 'plan', 'silver'],
        ['river', 'color', 'Redwood'],
        ['river', 'size', 0],
        ['river', 'birthday', '2000-01-01'],
        ['river', 'plan', 'bronze'],
      ];
      for (const [name, key, value] of values) {
        await insertContactPropertyValue({
          organizationId,
          contactId: ids[name] ?? 0,
          property: properties[key],
          value,
        });
      }
      references = {
        ...references,
        properties: new Map(
          Object.values(properties).map((property) => [
            property.public_id,
            {
              id: property.id,
              propertyType: property.property_type,
              optionValues: (property.options ?? []).map((option) => option.value),
            },
          ]),
        ),
      };
    });

    /** The contacts one `property` condition on `key` selects. */
    function selectByProperty(
      key: keyof typeof properties,
      condition: Record<string, unknown>,
    ): Promise<string[]> {
      return select(
        buildConditionTreeSql({
          conditions: only({
            field: 'property',
            property_id: properties[key].public_id,
            ...condition,
          } as unknown as SegmentCondition),
          references,
        }),
      );
    }

    it.each<[string, Record<string, unknown>, string[]]>([
      ['is (exact, trimmed)', { operator: 'is', value: '  Red Wine ' }, ['avery']],
      ['is (case counts)', { operator: 'is', value: 'red wine' }, []],
      [
        'is_not (with no value)',
        { operator: 'is_not', value: 'Red Wine' },
        ['blake', 'gray', 'river'],
      ],
      ['contains (any case)', { operator: 'contains', value: 'RED' }, ['avery', 'river']],
      ['contains (a wildcard is a character)', { operator: 'contains', value: '%' }, []],
      ['is_set', { operator: 'is_set' }, ['avery', 'blake', 'river']],
      ['is_not_set', { operator: 'is_not_set' }, ['gray']],
    ])('text %s', async (_label, condition, expected) => {
      expect(await selectByProperty('color', condition)).toEqual(expected);
    });

    it.each<[string, Record<string, unknown>, string[]]>([
      ['equals', { operator: 'equals', value: 42 }, ['avery']],
      [
        'not_equals (with no value)',
        { operator: 'not_equals', value: 42 },
        ['blake', 'gray', 'river'],
      ],
      ['greater_than', { operator: 'greater_than', value: 38.5 }, ['avery']],
      ['at_least', { operator: 'at_least', value: 38.5 }, ['avery', 'blake']],
      ['less_than', { operator: 'less_than', value: 38.5 }, ['river']],
      ['at_most', { operator: 'at_most', value: 38.5 }, ['blake', 'river']],
      ['between (inclusive)', { operator: 'between', min: 0, max: 38.5 }, ['blake', 'river']],
      ['is_set', { operator: 'is_set' }, ['avery', 'blake', 'river']],
      ['is_not_set', { operator: 'is_not_set' }, ['gray']],
    ])('number %s', async (_label, condition, expected) => {
      expect(await selectByProperty('size', condition)).toEqual(expected);
    });

    it.each<[string, Record<string, unknown>, string[]]>([
      ['is true', { operator: 'is', value: true }, ['avery']],
      ['is false', { operator: 'is', value: false }, ['blake']],
      ['is_set', { operator: 'is_set' }, ['avery', 'blake']],
      ['is_not_set', { operator: 'is_not_set' }, ['gray', 'river']],
    ])('yes_no %s', async (_label, condition, expected) => {
      expect(await selectByProperty('vip', condition)).toEqual(expected);
    });

    it.each<[string, Record<string, unknown>, string[]]>([
      ['on', { operator: 'on', value: '1994-05-17' }, ['blake']],
      ['before', { operator: 'before', value: '2000-01-01' }, ['blake']],
      ['after', { operator: 'after', value: '2000-01-01' }, ['avery']],
      [
        'between (inclusive)',
        { operator: 'between', from: '1994-05-17', to: '2000-01-01' },
        ['blake', 'river'],
      ],
      ['within_last_days', { operator: 'within_last_days', days: 30 }, ['avery']],
      ['within_last_days (shorter)', { operator: 'within_last_days', days: 5 }, []],
      ['is_not_set', { operator: 'is_not_set' }, ['gray']],
    ])('date %s', async (_label, condition, expected) => {
      expect(await selectByProperty('birthday', condition)).toEqual(expected);
    });

    it.each<[string, Record<string, unknown>, string[]]>([
      ['is_any_of', { operator: 'is_any_of', values: ['gold', 'silver'] }, ['avery', 'blake']],
      [
        'is_none_of (with no value)',
        { operator: 'is_none_of', values: ['gold'] },
        ['blake', 'gray', 'river'],
      ],
      ['is_set', { operator: 'is_set' }, ['avery', 'blake', 'river']],
    ])('one_of %s', async (_label, condition, expected) => {
      expect(await selectByProperty('plan', condition)).toEqual(expected);
    });

    it('throws on a property that did not resolve instead of reading it as no value', () => {
      expect(() =>
        buildConditionTreeSql({
          conditions: only({
            field: 'property',
            property_id: generatePublicId('contactProperty'),
            operator: 'is_not_set',
          } as SegmentCondition),
          references,
        }),
      ).toThrow('did not resolve');
    });

    describe('the usage read (CP8, CP9, AU-A16, AU-A17)', () => {
      /** A tree naming the plan property with `is_any_of` of `values`. */
      const naming = (values: string[]) =>
        JSON.stringify({
          op: 'and',
          items: [
            {
              field: 'property',
              property_id: properties.plan.public_id,
              operator: 'is_any_of',
              values,
            },
          ],
        });

      function usage() {
        return withAppDatabaseContext({
          scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId }),
          callback: (databaseHandle) =>
            new BroadcastSegmentConditionService().findPropertyUsage({
              databaseHandle,
              organizationId,
              channelAccountId,
              contactPropertyPublicId: properties.plan.public_id,
            }),
        });
      }

      async function insertSegment({
        conditions,
        accountId = channelAccountId,
        deletedAt = null,
      }: {
        conditions: string;
        accountId?: number;
        deletedAt?: Date | null;
      }) {
        await operatorQuery`
          INSERT INTO app.segments (public_id, organization_id, channel_account_id, name, conditions, deleted_at)
          VALUES (${generatePublicId('segment')}, ${organizationId}, ${accountId}, 'Named',
            ${conditions}::jsonb, ${deletedAt})`;
      }

      async function insertBroadcast({
        conditions,
        status,
      }: {
        conditions: string;
        status: 'draft' | 'scheduled' | 'sending' | 'waiting_for_chats' | 'done' | 'cancelled';
      }) {
        const scheduledAt =
          status === 'scheduled' ? new Date(Date.now() + MILLISECONDS_PER_DAY) : null;
        const cancelledAt = status === 'cancelled' ? new Date() : null;
        await operatorQuery`
          INSERT INTO app.broadcasts
            (public_id, organization_id, channel_account_id, name, status, mode, scheduled_at,
             conditions, messages, cancelled_at, cancel_reason)
          VALUES (${generatePublicId('broadcast')}, ${organizationId}, ${channelAccountId}, 'Drop',
            ${status}, ${status === 'scheduled' ? 'scheduled' : 'now'}, ${scheduledAt},
            ${conditions}::jsonb, ${JSON.stringify([{ kind: 'text', wait_minutes: 0, text: 'Hi' }])}::jsonb,
            ${cancelledAt}, ${cancelledAt === null ? null : 'owner'})`;
      }

      it('answers not named when nothing live names it: a deleted segment, a done or cancelled broadcast, another account', async () => {
        const otherAccount = await insertInstagramAccount({ organizationId });
        await insertSegment({ conditions: naming(['gold']), deletedAt: new Date() });
        await insertSegment({
          conditions: naming(['gold']),
          accountId: otherAccount.channel_account_id,
        });
        await insertBroadcast({ conditions: naming(['gold']), status: 'done' });
        await insertBroadcast({ conditions: naming(['gold']), status: 'cancelled' });
        // A live segment naming another property.
        await insertSegment({
          conditions: JSON.stringify({
            op: 'and',
            items: [
              { field: 'property', property_id: properties.size.public_id, operator: 'is_set' },
            ],
          }),
        });
        expect(await usage()).toEqual({ isNamed: false, namedOptionValues: [] });
      });

      it('finds a live segment and every broadcast that is not done or cancelled, with the option values they list', async () => {
        await insertSegment({ conditions: naming(['gold']) });
        expect(await usage()).toEqual({ isNamed: true, namedOptionValues: ['gold'] });
        for (const status of ['draft', 'scheduled', 'sending', 'waiting_for_chats'] as const) {
          await insertBroadcast({
            conditions: naming([status === 'draft' ? 'silver' : 'gold']),
            status,
          });
        }
        const found = await usage();
        expect(found.isNamed).toBe(true);
        expect([...found.namedOptionValues].sort()).toEqual(['gold', 'silver']);
      });
    });
  });
});

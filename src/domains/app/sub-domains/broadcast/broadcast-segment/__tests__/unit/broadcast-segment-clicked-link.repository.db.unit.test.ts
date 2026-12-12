import { drizzle } from 'drizzle-orm/node-postgres';
import { beforeEach, describe, expect, it } from 'vitest';
import { pool } from '@/infrastructure/database/connection.js';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { MILLISECONDS_PER_DAY } from '@/shared/constants/ttl.constants.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { BroadcastSegmentRepository } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment.repository.js';
import {
  BroadcastSegmentConditionRepository,
  type SegmentAutomationIds,
} from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.repository.js';
import { BroadcastSegmentConditionService } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.service.js';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type {
  SegmentCondition,
  SegmentConditions,
} from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.dto.js';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import {
  insertTrackedLink,
  insertTrackedLinkClick,
} from '@/domains/app/sub-domains/tracked-link/__tests__/factories/tracked-link.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/** A time `days` days ago. */
function daysAgo(days: number): Date {
  return new Date(Date.now() - days * MILLISECONDS_PER_DAY);
}

/** A one-condition `and` tree. */
function only(condition: SegmentCondition): SegmentConditions {
  return { op: 'and', items: [condition] };
}

/**
 * The `clicked_link` condition against the database (feat-notifications-links-tags-and-inbox
 * routes-final § 5, BT1, BT2, L-D10; acceptance A-3): clicked and not clicked, of one automation,
 * one broadcast or any, inside and outside `within_days`; repeat taps and crawler hits never make a
 * click; the broadcast ids' resolution against the account.
 */
describe('BroadcastSegmentRepository clicked_link (database)', () => {
  const repository = new BroadcastSegmentRepository(
    drizzle({ client: pool }) as unknown as RequestScopedPostgresDatabase,
  );
  let organizationId: number;
  let organizationPublicId: string;
  let channelAccountId: number;
  let instagramAccountId: number;
  let automation: { id: number; public_id: string };
  let broadcast: { id: number; public_id: string };
  let conditionIds: SegmentAutomationIds;

  /** One broadcast of the account, through the operator. */
  async function insertBroadcast({
    accountId = channelAccountId,
    deletedAt = null,
  }: {
    accountId?: number;
    deletedAt?: Date | null;
  } = {}): Promise<{ id: number; public_id: string }> {
    const [row] = await getOperatorDatabase()
      .insert(broadcasts)
      .values({
        public_id: generatePublicId('broadcast'),
        organization_id: organizationId,
        channel_account_id: accountId,
        name: 'Drop',
        conditions: { op: 'and', items: [{ field: 'details', has: 'email' }] },
        messages: [{ kind: 'text' as const, wait_minutes: 0, text: 'Message 1' }],
        deleted_at: deletedAt,
      })
      .returning({ id: broadcasts.id, public_id: broadcasts.public_id });
    if (row === undefined) throw new Error('broadcast fixture insert returned no row');
    return row;
  }

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    organizationId = organization.id;
    organizationPublicId = organization.public_id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    instagramAccountId = account.id;
    automation = await insertAutomation({ organizationId, instagramAccountId });
    broadcast = await insertBroadcast();
    conditionIds = new Map([
      [automation.public_id, automation.id],
      [broadcast.public_id, broadcast.id],
    ]);
    const contact = (username: string) =>
      insertContact({ organizationId, instagramAccountId, username });
    const link = (
      input: Omit<Parameters<typeof insertTrackedLink>[0], 'organizationId' | 'channelAccountId'>,
    ) => insertTrackedLink({ organizationId, channelAccountId, ...input });

    // Avery opened the automation's link 2 days ago.
    const avery = await contact('avery');
    await link({
      contactId: avery.id,
      source: { automationId: automation.id },
      createdAt: daysAgo(3),
      firstClickedAt: daysAgo(2),
    });
    // Blake was sent the broadcast's link 3 days ago and never opened it: a link preview and
    // nothing else (a crawler hit is stored, never counted — L-D10).
    const blake = await contact('blake');
    const blakeLink = await link({
      contactId: blake.id,
      source: { broadcastId: broadcast.id },
      createdAt: daysAgo(3),
    });
    await insertTrackedLinkClick({
      organizationId,
      trackedLinkId: blakeLink.id,
      client: 'crawler',
    });
    // Casey opened the automation's link 40 days ago.
    const casey = await contact('casey');
    await link({
      contactId: casey.id,
      source: { automationId: automation.id },
      createdAt: daysAgo(41),
      firstClickedAt: daysAgo(40),
    });
    // Drew got no link.
    await contact('drew');
    // Emery opened the broadcast's link half a day ago (and tapped it again — stored, not counted) and
    // never opened the automation's link sent 5 days ago.
    const emery = await contact('emery');
    const emeryBroadcastLink = await link({
      contactId: emery.id,
      source: { broadcastId: broadcast.id },
      createdAt: daysAgo(2),
      firstClickedAt: daysAgo(0.5),
    });
    await insertTrackedLinkClick({
      organizationId,
      trackedLinkId: emeryBroadcastLink.id,
      clickedAt: daysAgo(0.25),
    });
    await link({
      contactId: emery.id,
      source: { automationId: automation.id },
      createdAt: daysAgo(5),
    });
  });

  /** How many contacts one condition matches. */
  async function matched(condition: SegmentCondition): Promise<number> {
    const conditions = only(condition);
    const service = new BroadcastSegmentConditionService();
    return withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
      callback: async () => {
        const { references } = await service.resolveConditionReferences({
          organizationId,
          channelAccountId,
          conditions,
          field: null,
        });
        const result = await repository.countAudience({
          where: service.buildAudienceSql({
            organizationId,
            channelAccountId,
            conditions,
            references,
          }),
        });
        return result.matched;
      },
    });
  }

  it('clicked, any link: whoever opened one of our links in the last 90 days (A-3)', async () => {
    // Avery, Casey, Emery — not Blake (a crawler hit is not a click), not Drew.
    expect(await matched({ field: 'clicked_link', state: 'clicked' })).toBe(3);
  });

  it('clicked within_days: only first opens inside the window', async () => {
    expect(await matched({ field: 'clicked_link', state: 'clicked', within_days: 30 })).toBe(2);
    expect(await matched({ field: 'clicked_link', state: 'clicked', within_days: 1 })).toBe(1);
  });

  it('clicked, of one automation or one broadcast', async () => {
    expect(
      await matched({
        field: 'clicked_link',
        state: 'clicked',
        automation_id: automation.public_id,
      }),
    ).toBe(2);
    expect(
      await matched({
        field: 'clicked_link',
        state: 'clicked',
        automation_id: automation.public_id,
        within_days: 30,
      }),
    ).toBe(1);
    expect(
      await matched({ field: 'clicked_link', state: 'clicked', broadcast_id: broadcast.public_id }),
    ).toBe(1);
  });

  it('not_clicked: sent one of the links in the window and opened none — never "got no link" (A-3)', async () => {
    // Blake only: Drew got no link; Avery, Casey and Emery opened one.
    expect(await matched({ field: 'clicked_link', state: 'not_clicked' })).toBe(1);
    // Emery got the automation's link and did not open it; Avery and Casey opened theirs.
    expect(
      await matched({
        field: 'clicked_link',
        state: 'not_clicked',
        automation_id: automation.public_id,
      }),
    ).toBe(1);
    // Blake got the broadcast's link and only a crawler opened it.
    expect(
      await matched({
        field: 'clicked_link',
        state: 'not_clicked',
        broadcast_id: broadcast.public_id,
      }),
    ).toBe(1);
  });

  it('not_clicked within_days: a link made before the window is not "sent" in it', async () => {
    // Within 4 days: Blake's broadcast link (3 days ago) counts; Emery's automation link (5 days)
    // does not, and she opened the broadcast's.
    expect(await matched({ field: 'clicked_link', state: 'not_clicked', within_days: 4 })).toBe(1);
    expect(
      await matched({
        field: 'clicked_link',
        state: 'not_clicked',
        automation_id: automation.public_id,
        within_days: 4,
      }),
    ).toBe(0);
  });

  it('a clicked_link broadcast the map misses throws instead of matching nobody (B-08)', async () => {
    expect(() =>
      new BroadcastSegmentConditionService().buildAudienceSql({
        organizationId,
        channelAccountId,
        conditions: only({
          field: 'clicked_link',
          state: 'not_clicked',
          broadcast_id: generatePublicId('broadcast'),
        }),
        references: { automationIds: conditionIds },
      }),
    ).toThrow(/did not resolve/);
  });

  it("resolves the account's broadcasts, deleted ones too, never another account's", async () => {
    const deleted = await insertBroadcast({ deletedAt: new Date() });
    const otherAccount = await insertInstagramAccount({ organizationId });
    const foreign = await insertBroadcast({ accountId: otherAccount.channel_account_id });
    const found = await new BroadcastSegmentConditionRepository().findAccountBroadcastIds({
      organizationId,
      channelAccountId,
      broadcastPublicIds: [broadcast.public_id, deleted.public_id, foreign.public_id],
    });
    expect(found).toEqual(
      new Map([
        [broadcast.public_id, broadcast.id],
        [deleted.public_id, deleted.id],
      ]),
    );
    expect(
      await new BroadcastSegmentConditionRepository().findAccountBroadcastIds({
        organizationId,
        channelAccountId,
        broadcastPublicIds: [],
      }),
    ).toEqual(new Map());
  });
});

import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { CREATOR_PLAN_FEATURES } from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';
import { createTestSubscription } from '@/domains/billing/__tests__/factories/subscription.factory.js';
import { createTestPlan } from '@/tests/factories/plan.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import {
  injectAuthenticated,
  type InjectHttpResult,
} from '@/tests/helpers/test-http-inject.helper.js';
import {
  createInstagramTeam,
  type InstagramTeamFixture,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertTrackedLink } from '@/domains/app/sub-domains/tracked-link/__tests__/factories/tracked-link.factory.js';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';

const SEGMENTS_PATH = testApiPath('/app/segments');
const AUDIENCE_COUNT_PATH = testApiPath('/app/segments/audience-count');

/**
 * Routes 78, 80 and 82 with the `clicked_link` condition (feat-notifications-links-tags-and-inbox
 * routes-final § 5, RC-8–RC-10, BT1, BT2, § 5.9; acceptance A-3) over HTTP: saved and changed with
 * an automation, a broadcast or any link; `400` for both ids or a window past 90 days; `404
 * automation_not_found` / `broadcast_not_found` for another account's; the audience count of who
 * clicked and who was sent a link and did not.
 */
describe('Segment routes — clicked_link', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let account: { id: number; public_id: string; channel_account_id: number };
  let automation: { id: number; public_id: string };
  let broadcast: { id: number; public_id: string };

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  /** One broadcast of an account, through the operator. */
  async function insertBroadcast(
    channelAccountId: number,
  ): Promise<{ id: number; public_id: string }> {
    const [row] = await getOperatorDatabase()
      .insert(broadcasts)
      .values({
        public_id: generatePublicId('broadcast'),
        organization_id: team.organization.id,
        channel_account_id: channelAccountId,
        name: 'Drop',
        conditions: { op: 'and', items: [{ field: 'details', has: 'email' }] },
        messages: [{ kind: 'text' as const, wait_minutes: 0, text: 'Message 1' }],
      })
      .returning({ id: broadcasts.id, public_id: broadcasts.public_id });
    if (row === undefined) throw new Error('broadcast fixture insert returned no row');
    return row;
  }

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    team = await createInstagramTeam();
    account = await insertInstagramAccount({ organizationId: team.organization.id });
    const plan = await createTestPlan({
      features: CREATOR_PLAN_FEATURES,
      priceMonthly: '29.00',
      priceYearly: '276.00',
    });
    await createTestSubscription({
      organizationId: team.organization.id,
      planId: plan.id,
      status: 'ACTIVE',
    });
    automation = await insertAutomation({
      organizationId: team.organization.id,
      instagramAccountId: account.id,
    });
    broadcast = await insertBroadcast(account.channel_account_id);
  });

  /** A write with an idempotency key (78, 82). */
  function post({ url, payload }: { url: string; payload: unknown }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'POST',
      url,
      token: team.ownerToken,
      payload,
      headers: { 'x-idempotency-key': randomUUID() },
    });
  }

  /** Route 78 with one condition. */
  function create(condition: unknown): Promise<InjectHttpResult> {
    return post({
      url: SEGMENTS_PATH,
      payload: {
        channel_account_id: account.public_id,
        name: 'Clicked',
        conditions: { op: 'and', items: [condition] },
      },
    });
  }

  function errorOf(response: InjectHttpResult): { reason?: string } {
    return (response.json() as { error: { reason?: string } }).error;
  }

  it('saves clicked_link of an automation, a broadcast or any link, and changes to it (RC-8, RC-9)', async () => {
    for (const condition of [
      { field: 'clicked_link', state: 'clicked' },
      { field: 'clicked_link', state: 'not_clicked', automation_id: automation.public_id },
      {
        field: 'clicked_link',
        state: 'clicked',
        broadcast_id: broadcast.public_id,
        within_days: 7,
      },
    ]) {
      const saved = await create(condition);
      expect(saved.statusCode).toBe(200);
      expect((saved.json() as { data: { conditions: unknown } }).data.conditions).toEqual({
        op: 'and',
        items: [condition],
      });
    }
    const segment = (
      (await create({ field: 'clicked_link', state: 'clicked' })).json() as {
        data: { id: string };
      }
    ).data;
    const changed = await injectAuthenticated(app, {
      method: 'PATCH',
      url: `${SEGMENTS_PATH}/${segment.id}`,
      token: team.ownerToken,
      payload: {
        conditions: {
          op: 'and',
          items: [
            { field: 'clicked_link', state: 'not_clicked', broadcast_id: broadcast.public_id },
          ],
        },
      },
    });
    expect(changed.statusCode).toBe(200);
  });

  it('refuses both ids and a window past 90 days with 400 (§ 5.9)', async () => {
    const both = await create({
      field: 'clicked_link',
      state: 'clicked',
      automation_id: automation.public_id,
      broadcast_id: broadcast.public_id,
    });
    expect(both.statusCode).toBe(400);
    const tooLong = await create({ field: 'clicked_link', state: 'clicked', within_days: 91 });
    expect(tooLong.statusCode).toBe(400);
  });

  it("answers 404 automation_not_found and broadcast_not_found for another account's (BT2, § 5.9)", async () => {
    const other = await insertInstagramAccount({ organizationId: team.organization.id });
    const foreignAutomation = await insertAutomation({
      organizationId: team.organization.id,
      instagramAccountId: other.id,
    });
    const foreignBroadcast = await insertBroadcast(other.channel_account_id);
    const noAutomation = await create({
      field: 'clicked_link',
      state: 'clicked',
      automation_id: foreignAutomation.public_id,
    });
    expect(noAutomation.statusCode).toBe(404);
    expect(errorOf(noAutomation).reason).toBe('automation_not_found');
    const noBroadcast = await create({
      field: 'clicked_link',
      state: 'clicked',
      broadcast_id: foreignBroadcast.public_id,
    });
    expect(noBroadcast.statusCode).toBe(404);
    expect(errorOf(noBroadcast).reason).toBe('broadcast_not_found');
    const unknown = await post({
      url: AUDIENCE_COUNT_PATH,
      payload: {
        channel_account_id: account.public_id,
        conditions: {
          op: 'and',
          items: [
            {
              field: 'clicked_link',
              state: 'not_clicked',
              broadcast_id: generatePublicId('broadcast'),
            },
          ],
        },
      },
    });
    expect(unknown.statusCode).toBe(404);
    expect(errorOf(unknown).reason).toBe('broadcast_not_found');
  });

  it('counts who clicked and who was sent a link and did not (RC-10, A-3)', async () => {
    const contact = () =>
      insertContact({ organizationId: team.organization.id, instagramAccountId: account.id });
    const clicker = await contact();
    const ignorer = await contact();
    await contact();
    await insertTrackedLink({
      organizationId: team.organization.id,
      channelAccountId: account.channel_account_id,
      contactId: clicker.id,
      source: { broadcastId: broadcast.id },
      firstClickedAt: new Date(),
    });
    await insertTrackedLink({
      organizationId: team.organization.id,
      channelAccountId: account.channel_account_id,
      contactId: ignorer.id,
      source: { broadcastId: broadcast.id },
    });
    const count = async (state: 'clicked' | 'not_clicked'): Promise<number> => {
      const response = await post({
        url: AUDIENCE_COUNT_PATH,
        payload: {
          channel_account_id: account.public_id,
          conditions: {
            op: 'and',
            items: [{ field: 'clicked_link', state, broadcast_id: broadcast.public_id }],
          },
        },
      });
      expect(response.statusCode).toBe(200);
      return (response.json() as { data: { matched: number } }).data.matched;
    };
    expect(await count('clicked')).toBe(1);
    expect(await count('not_clicked')).toBe(1);
  });
});

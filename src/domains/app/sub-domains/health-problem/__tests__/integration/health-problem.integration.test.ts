import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  type InjectHttpResult,
  injectAuthenticated,
} from '@/tests/helpers/test-http-inject.helper.js';
import {
  createInstagramTeam,
  type InstagramTeamFixture,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import { connectInstagramAccountsThroughRoutes } from '@/domains/app/sub-domains/channel-connection/__tests__/factories/channel-connection.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';

let sequence = 0;

/** A fresh Meta id of 17 digits. */
function metaId(prefix: string): string {
  sequence += 1;
  return `${prefix}${`${Date.now()}${sequence}`.slice(-12).padStart(12, '0')}`;
}

/** One connected Instagram account of `team`: its public and internal ids. */
async function connectAccount({
  app,
  team,
}: {
  app: FastifyInstance;
  team: InstagramTeamFixture;
}): Promise<{ publicId: string; channelAccountId: number }> {
  const instagramUserId = metaId('17845');
  const { pick } = await connectInstagramAccountsThroughRoutes({
    app,
    token: team.ownerToken,
    accounts: [{ id: instagramUserId, username: `shop.${instagramUserId.slice(-6)}` }],
  });
  const [result] = pick.results as Array<{ channel_account: { id: string } | null }>;
  const publicId = result?.channel_account?.id ?? '';
  const [account] = await operatorQuery<Array<{ id: string }>>`
    SELECT id::text FROM app.channel_accounts WHERE public_id = ${publicId}`;
  return { publicId, channelAccountId: Number(account?.id) };
}

/**
 * Routes 3–6 of the health problems (feat-automation-health routes-final § 2.7, ROUTE row R2) over
 * HTTP: the problem list with its filters and totals, one automation's status, funnel and open
 * problems, the automations' `health` and the `health_status` filter; the 400s; another
 * organization's automation and problems are never shown (BOLA).
 */
describe('Health problem routes (list, automation health, automations health)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let account: { publicId: string; channelAccountId: number };
  let automation: { id: number; public_id: string };
  let problemPublicId: string;

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    team = await createInstagramTeam();
    account = await connectAccount({ app, team });
    automation = await insertAutomation({
      organizationId: team.organization.id,
      channelAccountId: account.channelAccountId,
      status: 'live',
      name: 'Price list',
    });
    await operatorQuery`UPDATE app.automations
      SET health_status = 'degraded', health_reason = 'delivery_failing', health_since = now()
      WHERE id = ${automation.id}`;
    problemPublicId = generatePublicId('healthProblem');
    await operatorQuery`
      INSERT INTO app.health_problems
        (public_id, organization_id, subject, kind, automation_id, channel_account_id, detail)
      VALUES (${problemPublicId}, ${team.organization.id}, 'automation', 'delivery_failing',
              ${automation.id}, ${account.channelAccountId}, '{"settled_count": 40, "failed_count": 14}')`;
    await operatorQuery`
      INSERT INTO app.health_problems
        (public_id, organization_id, subject, kind, channel_account_id, opened_at, last_seen_at, resolved_at)
      VALUES (${generatePublicId('healthProblem')}, ${team.organization.id}, 'instagram_account',
              'insights_refused', ${account.channelAccountId}, now() - interval '2 days',
              now() - interval '2 days', now() - interval '1 day')`;
    await operatorQuery`
      INSERT INTO app.automation_outcome_day_counts
        (organization_id, channel_account_id, automation_id, day_date, outcome, reason, slot, count)
      SELECT ${team.organization.id}, ${account.channelAccountId}, ${automation.id},
             (now() AT TIME ZONE o.timezone)::date, v.outcome, v.reason, 0, v.count
      FROM tenancy.organizations o,
           (VALUES ('triggered', '', 10), ('sent', '', 6), ('failed', 'too_fast', 3), ('failed', 'person', 1)) AS v(outcome, reason, count)
      WHERE o.id = ${team.organization.id}`;
  });

  function get(url: string, token = team.viewerToken): Promise<InjectHttpResult> {
    return injectAuthenticated(app, { method: 'GET', url: testApiPath(url), token });
  }

  it('lists the open problems newest first with the live automations by status', async () => {
    const response = await get('/app/health/problems');

    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      data: Array<{
        id: string;
        kind: string;
        automation: { id: string } | null;
        is_open: boolean;
      }>;
      meta: { totals: Record<string, number> };
    };
    expect(body.data.map((problem) => [problem.id, problem.kind, problem.is_open])).toEqual([
      [problemPublicId, 'delivery_failing', true],
    ]);
    expect(body.data[0]?.automation?.id).toBe(automation.public_id);
    expect(body.meta.totals).toEqual({ healthy: 0, degraded: 1, stopped: 0 });

    const all = await get('/app/health/problems?state=all&kind=insights_refused');
    expect((all.json() as { data: Array<{ kind: string; is_open: boolean }> }).data).toEqual([
      expect.objectContaining({ kind: 'insights_refused', is_open: false }),
    ]);

    expect((await get('/app/health/problems?state=closed')).statusCode).toBe(400);
    expect((await get('/app/health/problems?kind=nope')).statusCode).toBe(400);
  });

  it("answers one automation's status, funnel and open problems", async () => {
    const response = await get(`/app/automations/${automation.public_id}/health`);

    expect(response.statusCode).toBe(200);
    const data = (
      response.json() as {
        data: {
          status: { health_status: string; health_reason: string };
          funnel: {
            today: {
              triggered: number;
              sent: number;
              failed: { total: number; by_reason: unknown[] };
            };
          };
          open_problems: Array<{ id: string }>;
        };
      }
    ).data;
    expect(data.status).toMatchObject({
      health_status: 'degraded',
      health_reason: 'delivery_failing',
    });
    expect(data.funnel.today).toMatchObject({
      triggered: 10,
      sent: 6,
      failed: {
        total: 4,
        by_reason: [
          { reason: 'too_fast', count: 3 },
          { reason: 'person', count: 1 },
        ],
      },
    });
    expect(data.open_problems.map((problem) => problem.id)).toEqual([problemPublicId]);
  });

  it('shows the health on the automation routes and filters the list by health_status', async () => {
    const one = await get(`/app/automations/${automation.public_id}`);
    expect((one.json() as { data: { health: unknown } }).data.health).toMatchObject({
      status: 'degraded',
      reason: 'delivery_failing',
    });
    const degraded = await get(
      `/app/automations?channel_account_id=${account.publicId}&health_status=degraded`,
    );
    expect((degraded.json() as { data: Array<{ id: string }> }).data.map((row) => row.id)).toEqual([
      automation.public_id,
    ]);
    const healthy = await get(
      `/app/automations?channel_account_id=${account.publicId}&health_status=healthy`,
    );
    expect((healthy.json() as { data: unknown[] }).data).toEqual([]);
    expect(
      (await get(`/app/automations?channel_account_id=${account.publicId}&health_status=bad`))
        .statusCode,
    ).toBe(400);
  });

  it("never shows another organization's automation health or problems (BOLA)", async () => {
    const other = await createInstagramTeam();

    const health = await get(`/app/automations/${automation.public_id}/health`, other.ownerToken);
    expect(health.statusCode).toBe(404);
    expect((health.json() as { error: { reason?: string } }).error.reason).toBe(
      'automation_not_found',
    );
    const list = await get('/app/health/problems?state=all', other.ownerToken);
    expect(list.statusCode).toBe(200);
    expect((list.json() as { data: unknown[] }).data).toEqual([]);
  });
});

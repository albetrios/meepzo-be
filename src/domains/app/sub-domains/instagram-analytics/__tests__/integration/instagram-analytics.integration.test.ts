import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  injectAuthenticated,
  type InjectHttpResult,
} from '@/tests/helpers/test-http-inject.helper.js';
import {
  buildInstagramProfile,
  connectInstagramAccount,
  createInstagramTeam,
  type InstagramTeamFixture,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';

/** `GET /app/analytics/channel-accounts/{channel_account_id}` (route 182). */
function accountPath(channelAccountPublicId: string): string {
  return testApiPath(`/app/analytics/channel-accounts/${channelAccountPublicId}`);
}

/** A well-formed id no organization has. */
const UNKNOWN = '0'.repeat(21);

/**
 * Routes 182–184 — our own analytics (feat-instagram-insights routes-final § 1, ROUTE row R4) over
 * HTTP: the account's numbers per day with zero days, grouped by week; the Viewer reads; another
 * organization's account and an unknown automation or broadcast refused (404, BOLA); a bad range
 * refused (400). The database, auth and permissions are real; nothing calls Meta.
 */
describe('Instagram analytics routes (182–184)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;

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
  });

  async function connectAccount(fixture: InstagramTeamFixture = team): Promise<string> {
    const connected = await connectInstagramAccount({
      app,
      token: fixture.ownerToken,
      profile: buildInstagramProfile(),
    });
    return connected.instagramAccountPublicId;
  }

  function get({ url, token = team.ownerToken }: { url: string; token?: string }) {
    return injectAuthenticated(app, { url, token });
  }

  function errorOf(response: InjectHttpResult): { reason?: string } {
    return (response.json() as { error: Record<string, never> }).error;
  }

  /** The organization's today, as the read computes it. */
  async function organizationToday(): Promise<string> {
    const [row] = await operatorQuery<{ today: string }[]>`
      SELECT (now() AT TIME ZONE timezone)::date::text AS today FROM tenancy.organizations
      WHERE id = ${team.organization.id}`;
    return row?.today ?? '';
  }

  it("reads the account's days with zeros and its week, for the Viewer too", async () => {
    const accountId = await connectAccount();
    const today = await organizationToday();
    await operatorQuery`
      INSERT INTO app.instagram_analytics_day_counts (organization_id, channel_account_id, day_date, slot, dms_sent, responses, response_seconds_total)
      SELECT organization_id, id, ${today}::date, 0, 3, 2, 120 FROM app.channel_accounts WHERE public_id = ${accountId}`;

    const days = await get({ url: `${accountPath(accountId)}?from=${today}&to=${today}` });
    expect(days.statusCode).toBe(200);
    const body = days.json() as {
      data: {
        range: { from: string; group_by: string };
        totals: Record<string, number | null>;
        series: unknown[];
      };
    };
    expect(body.data.range).toMatchObject({ from: today, group_by: 'day' });
    expect(body.data.totals).toMatchObject({
      dms_sent: 3,
      responses: 2,
      average_response_seconds: 60,
    });

    const month = await get({
      url: `${accountPath(accountId)}?group_by=month`,
      token: team.viewerToken,
    });
    expect(month.statusCode).toBe(200);
    expect((month.json() as { data: { totals: { dms_sent: number } } }).data.totals.dms_sent).toBe(
      3,
    );

    const defaultRange = await get({ url: accountPath(accountId) });
    expect((defaultRange.json() as { data: { series: unknown[] } }).data.series).toHaveLength(30);
  });

  it("answers 404 for another organization's account and an unknown automation or broadcast", async () => {
    const other = await createInstagramTeam();
    const otherAccountId = await connectAccount(other);
    const refused = await get({ url: accountPath(otherAccountId) });
    expect(refused.statusCode).toBe(404);
    expect(errorOf(refused).reason).toBe('channel_account_not_found');

    const automation = await get({ url: testApiPath(`/app/analytics/automations/aut_${UNKNOWN}`) });
    expect(automation.statusCode).toBe(404);
    expect(errorOf(automation).reason).toBe('automation_not_found');

    const broadcast = await get({ url: testApiPath(`/app/analytics/broadcasts/brc_${UNKNOWN}`) });
    expect(broadcast.statusCode).toBe(404);
    expect(errorOf(broadcast).reason).toBe('broadcast_not_found');
  });

  it('refuses a range into the future, from after to and an unknown group_by (400)', async () => {
    const accountId = await connectAccount();
    for (const query of ['to=2999-01-01', 'from=2026-11-20&to=2026-11-19', 'group_by=year']) {
      const response = await get({ url: `${accountPath(accountId)}?${query}` });
      expect(response.statusCode, query).toBe(400);
    }
  });
});

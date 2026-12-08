import type { FastifyInstance } from 'fastify';
import nock from 'nock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { organizationDayOf } from '@/domains/app/sub-domains/automation/automation-run/automation-run-step.util.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { ORGANIZATION_DEFAULT_TIMEZONE } from '@/domains/tenancy/sub-domains/organization/organization.constants.js';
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
  createPersonalOrganizationWithInstagramCodes,
  type InstagramTeamFixture,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';

/** `…/insights` (185), `…/insights/media` (186), `…/insights/media/{id}` (187), `…/insights/stories` (188). */
function insightsPath(channelAccountPublicId: string, suffix = ''): string {
  return testApiPath(`/app/social/instagram/accounts/${channelAccountPublicId}/insights${suffix}`);
}

const POST_ID = '17900000000000001';

/**
 * Routes 185–188 — Meta's numbers of one named account (feat-instagram-insights routes-final § 2,
 * ROUTE row R5) over HTTP: read from the stored snapshots and stories, never from Meta; without
 * `instagram_manage_insights` empty data and `meta.insights_status: permission_not_granted`; another
 * organization's account refused (BOLA, 404). The database, auth and permissions are real.
 */
describe('Instagram insight routes (185–188)', () => {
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

  afterEach(() => {
    nock.cleanAll();
  });

  async function connectAccount(fixture: InstagramTeamFixture = team): Promise<string> {
    const connected = await connectInstagramAccount({
      app,
      token: fixture.ownerToken,
      profile: buildInstagramProfile(),
    });
    return connected.instagramAccountPublicId;
  }

  /** Grants the optional insights permission to the account's connection (and the account). */
  async function grantInsights(accountId: string): Promise<void> {
    await operatorQuery`
      UPDATE app.channel_connections AS connection
      SET scopes = array_append(connection.scopes, 'instagram_manage_insights')
      FROM app.channel_accounts AS account
      WHERE account.public_id = ${accountId}
        AND connection.organization_id = account.organization_id
        AND connection.id = account.channel_connection_id`;
    await operatorQuery`
      UPDATE app.channel_accounts
      SET scopes = array_append(scopes, 'instagram_manage_insights')
      WHERE public_id = ${accountId} AND scopes IS NOT NULL`;
  }

  /** Stores the account's snapshot (or one post's) of a day, as the daily task would. */
  async function storeSnapshot({
    accountId,
    day,
    mediaId = null,
    reach,
  }: {
    accountId: string;
    day: string;
    mediaId?: string | null;
    reach: number;
  }): Promise<void> {
    const subject = mediaId === null ? 'account' : 'media';
    const publicId = `igis_${`${subject[0]}${day.replaceAll('-', '')}${mediaId?.slice(-3) ?? '000'}`.padEnd(21, '0')}`;
    await operatorQuery`
      INSERT INTO app.instagram_insight_snapshots
        (public_id, organization_id, channel_account_id, subject, instagram_media_id, snapshot_date, metrics)
      SELECT ${publicId}, organization_id, id, ${subject}, ${mediaId}, ${day}::date,
             jsonb_build_object('reach', ${reach}::int)
      FROM app.channel_accounts WHERE public_id = ${accountId}`;
  }

  async function storePost(accountId: string): Promise<void> {
    await operatorQuery`
      INSERT INTO app.instagram_media
        (organization_id, channel_account_id, instagram_media_id, media_type, permalink, published_at)
      SELECT organization_id, id, ${POST_ID}, 'image', 'https://www.instagram.com/p/A/', now() - interval '2 days'
      FROM app.channel_accounts WHERE public_id = ${accountId}`;
  }

  async function storeStory(accountId: string): Promise<void> {
    await operatorQuery`
      INSERT INTO app.instagram_story_insights
        (public_id, organization_id, channel_account_id, instagram_story_id, metrics, received_at)
      SELECT ${`igsi_${'1'.repeat(21)}`}, organization_id, id, '17900000000000006',
             '{"reach": 40, "replies": 1}'::jsonb, now()
      FROM app.channel_accounts WHERE public_id = ${accountId}`;
  }

  function get({ url, token = team.ownerToken }: { url: string; token?: string }) {
    return injectAuthenticated(app, { url, token });
  }

  function metaOf(response: InjectHttpResult): Record<string, unknown> {
    return (response.json() as { meta: Record<string, unknown> }).meta;
  }

  /** A day in the test organization's time zone (its default, `Asia/Kolkata`) — the day the routes judge "today" by. */
  function organizationDay(offsetDays = 0): string {
    return organizationDayOf({
      at: new Date(Date.now() + offsetDays * 86_400_000),
      timeZone: ORGANIZATION_DEFAULT_TIMEZONE,
    });
  }

  it("reads the account's series and newest day from the snapshots, never calling Meta (185)", async () => {
    const accountId = await connectAccount();
    await grantInsights(accountId);
    await storeSnapshot({ accountId, day: organizationDay(-2), reach: 10 });
    await storeSnapshot({ accountId, day: organizationDay(-1), reach: 12 });

    const response = await get({ url: insightsPath(accountId) });

    expect(response.statusCode).toBe(200);
    expect(nock.pendingMocks()).toEqual([]);
    const data = (response.json() as { data: Record<string, unknown> }).data;
    expect(data.insights_status).toBe('available');
    expect(data.latest).toMatchObject({
      snapshot_date: organizationDay(-1),
      metrics: { reach: 12 },
    });
    expect(data.series).toHaveLength(2);
    expect(metaOf(response)).toMatchObject({ insights_status: 'available', fix: null });
  });

  it('answers empty data with permission_not_granted and fix reconnect without the permission (§ 2.5)', async () => {
    const accountId = await connectAccount();
    await storeSnapshot({ accountId, day: organizationDay(-1), reach: 12 });
    await storeStory(accountId);

    const account = await get({ url: insightsPath(accountId) });
    const stories = await get({ url: insightsPath(accountId, '/stories') });

    expect(account.statusCode).toBe(200);
    expect((account.json() as { data: Record<string, unknown> }).data).toEqual({
      insights_status: 'permission_not_granted',
      latest: null,
      series: [],
    });
    expect(metaOf(account)).toMatchObject({
      insights_status: 'permission_not_granted',
      fix: 'reconnect',
    });
    expect((stories.json() as { data: unknown[] }).data).toEqual([]);
  });

  it('ranks the snapshotted posts by reach and reads one post with its series (186, 187)', async () => {
    const accountId = await connectAccount();
    await grantInsights(accountId);
    await storePost(accountId);
    await storeSnapshot({ accountId, day: organizationDay(-1), mediaId: POST_ID, reach: 50 });

    const ranked = await get({ url: `${insightsPath(accountId, '/media')}?sort=reach` });
    const detail = await get({ url: insightsPath(accountId, `/media/${POST_ID}`) });
    const unknown = await get({ url: insightsPath(accountId, '/media/17900000000000099') });

    expect(ranked.statusCode).toBe(200);
    expect((ranked.json() as { data: Array<Record<string, unknown>> }).data).toEqual([
      expect.objectContaining({
        media: expect.objectContaining({
          id: POST_ID,
          permalink: 'https://www.instagram.com/p/A/',
        }),
        rank_value: 50,
        dms_started: 0,
      }),
    ]);
    expect(detail.statusCode).toBe(200);
    expect((detail.json() as { data: { series: unknown[] } }).data.series).toHaveLength(1);
    expect(unknown.statusCode).toBe(404);
    expect((unknown.json() as { error: { reason?: string } }).error.reason).toBe(
      'instagram_media_not_found',
    );
  });

  it('lists the ended stories with their numbers (188)', async () => {
    const accountId = await connectAccount();
    await grantInsights(accountId);
    await storeStory(accountId);

    const response = await get({ url: insightsPath(accountId, '/stories') });

    expect(response.statusCode).toBe(200);
    expect((response.json() as { data: Array<Record<string, unknown>> }).data).toEqual([
      expect.objectContaining({
        instagram_story_id: '17900000000000006',
        metrics: { reach: 40, replies: 1 },
      }),
    ]);
  });

  it('refuses a bad range, an unknown sort and a media id that is not digits (400)', async () => {
    const accountId = await connectAccount();
    await grantInsights(accountId);

    for (const url of [
      `${insightsPath(accountId)}?to=${organizationDay(1)}`,
      `${insightsPath(accountId)}?from=${organizationDay(-1)}&to=${organizationDay(-3)}`,
      `${insightsPath(accountId, '/media')}?sort=likes`,
      insightsPath(accountId, '/media/not-digits'),
    ]) {
      expect((await get({ url })).statusCode, url).toBe(400);
    }
  });

  it('refuses a limit over 50 and a range past 13 months (400)', async () => {
    const accountId = await connectAccount();
    await grantInsights(accountId);

    for (const url of [
      `${insightsPath(accountId, '/media')}?limit=51`,
      `${insightsPath(accountId, '/stories')}?limit=51`,
      `${insightsPath(accountId)}?from=2020-01-01`,
    ]) {
      expect((await get({ url })).statusCode, url).toBe(400);
    }
  });

  it("keeps a revoked account's numbers readable, for the Viewer too (N-D6)", async () => {
    const accountId = await connectAccount();
    await grantInsights(accountId);
    await storeSnapshot({ accountId, day: organizationDay(-1), reach: 12 });
    await storeStory(accountId);
    await operatorQuery`
      UPDATE app.channel_accounts SET connection_status = 'revoked', disconnected_at = now()
      WHERE public_id = ${accountId}`;

    const account = await get({ url: insightsPath(accountId), token: team.viewerToken });
    const stories = await get({
      url: insightsPath(accountId, '/stories'),
      token: team.viewerToken,
    });

    expect(account.statusCode).toBe(200);
    expect((account.json() as { data: { series: unknown[] } }).data.series).toHaveLength(1);
    expect(stories.statusCode).toBe(200);
    expect((stories.json() as { data: unknown[] }).data).toHaveLength(1);
  });

  it('pages the ended stories newest first by the keyset cursor (188)', async () => {
    const accountId = await connectAccount();
    await grantInsights(accountId);
    for (const [index, storyId] of ['17900000000000007', '17900000000000008'].entries()) {
      await operatorQuery`
        INSERT INTO app.instagram_story_insights
          (public_id, organization_id, channel_account_id, instagram_story_id, metrics, received_at)
        SELECT ${`igsi_${String(index + 2).repeat(21)}`}, organization_id, id, ${storyId},
               '{"reach": 1}'::jsonb, now() - make_interval(mins => ${index})
        FROM app.channel_accounts WHERE public_id = ${accountId}`;
    }
    type Page = {
      data: Array<{ instagram_story_id: string }>;
      meta: { pagination: { next: string | null; has_more: boolean } };
    };

    const first = (
      await get({ url: `${insightsPath(accountId, '/stories')}?limit=1` })
    ).json() as Page;
    expect(first.data.map((story) => story.instagram_story_id)).toEqual(['17900000000000007']);
    expect(first.meta.pagination.has_more).toBe(true);

    const second = (
      await get({
        url: `${insightsPath(accountId, '/stories')}?limit=1&after=${encodeURIComponent(first.meta.pagination.next ?? '')}`,
      })
    ).json() as Page;
    expect(second.data.map((story) => story.instagram_story_id)).toEqual(['17900000000000008']);
    expect(second.meta.pagination).toMatchObject({ next: null, has_more: false });
  });

  it("answers 404 instagram_media_not_found for another organization's post under one's own account (187)", async () => {
    const accountId = await connectAccount();
    await grantInsights(accountId);
    const otherTeam = await createInstagramTeam();
    const otherAccountId = await connectAccount(otherTeam);
    await storePost(otherAccountId);
    await storeSnapshot({
      accountId: otherAccountId,
      day: organizationDay(-1),
      mediaId: POST_ID,
      reach: 9,
    });

    const response = await get({ url: insightsPath(accountId, `/media/${POST_ID}`) });

    expect(response.statusCode).toBe(404);
    expect((response.json() as { error: { reason?: string } }).error.reason).toBe(
      'instagram_media_not_found',
    );
  });

  it('is team-only: a personal organization reads 404 team_organization_required', async () => {
    const personal = await createPersonalOrganizationWithInstagramCodes();
    const response = await get({
      url: insightsPath(`cha_${'0'.repeat(21)}`),
      token: personal.token,
    });
    expect(response.statusCode).toBe(404);
    expect((response.json() as { error: { reason?: string } }).error.reason).toBe(
      'team_organization_required',
    );
  });

  it('shows the insights feature allowed on route 153 once the permission is granted', async () => {
    const accountId = await connectAccount();
    await grantInsights(accountId);
    const response = await get({
      url: testApiPath(`/app/social/channel-accounts/${accountId}/capabilities`),
    });
    expect(response.statusCode).toBe(200);
    const features = (
      response.json() as { data: { features: Array<{ feature: string; is_allowed: boolean }> } }
    ).data.features;
    expect(features.find((item) => item.feature === 'insights')).toMatchObject({
      is_allowed: true,
    });
  });

  it("answers 404 channel_account_not_found for another organization's account on every route (BOLA)", async () => {
    const otherTeam = await createInstagramTeam();
    const otherAccountId = await connectAccount(otherTeam);

    for (const suffix of ['', '/media', `/media/${POST_ID}`, '/stories']) {
      const response = await get({ url: insightsPath(otherAccountId, suffix) });
      expect(response.statusCode, suffix).toBe(404);
      expect((response.json() as { error: { reason?: string } }).error.reason).toBe(
        'channel_account_not_found',
      );
    }
  });
});

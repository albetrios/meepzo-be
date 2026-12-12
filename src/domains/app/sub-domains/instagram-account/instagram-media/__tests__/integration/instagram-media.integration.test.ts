import {
  channelAccountPath,
  insertChannelAccount,
} from '@/domains/app/sub-domains/channel-account/__tests__/factories/channel-account.factory.js';
import type { FastifyInstance } from 'fastify';
import nock from 'nock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { metaGraphCircuit } from '@/infrastructure/resilience/circuit-breaker.js';
import { redisConnection } from '@/infrastructure/cache/redis.client.js';
import { bumpChannelConnectionListCacheGenerationAfterCommit } from '@/domains/app/sub-domains/channel-connection/channel-connection-list-cache-generation.cache.js';
import { META_PAGES_ENGAGEMENT_PERMISSION } from '@/domains/app/sub-domains/channel-connection/channel-connection.constants.js';
import {
  META_GRAPH_VERSION,
  META_GRAPH_BASE_URL,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import { provisionOrganizationWithOwner } from '@/domains/tenancy/sub-domains/organization/organization-provisioning.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { resetEnvCacheForTests } from '@/shared/config/env.config.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { generateTestToken } from '@/tests/helpers/test-auth.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  injectAuthenticated,
  type InjectHttpResult,
} from '@/tests/helpers/test-http-inject.helper.js';
import {
  TEST_INSTAGRAM_LONG_LIVED_TOKEN,
  buildInstagramProfile,
  createInstagramTeam,
  createPersonalOrganizationWithInstagramCodes,
  connectInstagramAccount,
  mockInstagramUnsubscribe,
  type InstagramTeamFixture,
  type TestInstagramProfile,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';

/** `GET /app/social/instagram/accounts/{channel_account_id}/media` (route 13). */
function mediaPath(channelAccountPublicId: string): string {
  return testApiPath(`/app/social/instagram/accounts/${channelAccountPublicId}/media`);
}
/** `GET /app/social/instagram/accounts/{channel_account_id}/stories` (route 14). */
function storiesPath(channelAccountPublicId: string): string {
  return testApiPath(`/app/social/instagram/accounts/${channelAccountPublicId}/stories`);
}
/** `GET /app/social/instagram/accounts/{channel_account_id}/tagged-media` (route 181 — the media service's live read). */
function taggedMediaPath(channelAccountPublicId: string): string {
  return testApiPath(`/app/social/instagram/accounts/${channelAccountPublicId}/tagged-media`);
}
/** `GET /app/social/instagram/accounts/{channel_account_id}/collaborative-media` (feat-instagram-collabs-and-media route 3). */
function collaborativeMediaPath(channelAccountPublicId: string): string {
  return testApiPath(
    `/app/social/instagram/accounts/${channelAccountPublicId}/collaborative-media`,
  );
}
/** A well-formed `cha_` id no organization has. */
const UNKNOWN_ACCOUNT_ID = `cha_${'0'.repeat(21)}`;

/** A post page as Instagram sends it: one image post, and a next page. */
const MEDIA_FIRST_PAGE = {
  data: [
    {
      id: '18030000000000001',
      caption: 'New drop this Friday — comment SHOP for the link',
      media_type: 'IMAGE',
      media_product_type: 'FEED',
      media_url: 'https://scontent.cdninstagram.com/v/acme-post.jpg',
      permalink: 'https://www.instagram.com/p/AcmePost/',
      timestamp: '2026-11-20T10:00:00+0000',
      comments_count: 12,
      like_count: 340,
    },
    {
      id: '18030000000000002',
      media_type: 'VIDEO',
      media_product_type: 'REELS',
      thumbnail_url: 'https://scontent.cdninstagram.com/v/acme-reel.jpg',
      permalink: 'https://www.instagram.com/reel/AcmeReel/',
      timestamp: '2026-11-19T08:30:00+0000',
      comments_count: 4,
      like_count: 98,
    },
  ],
  paging: {
    cursors: { before: 'QVFIUbefore', after: 'QVFIUnextpage' },
    next: 'https://graph.facebook.com/v27.0/next-page',
  },
};

/** The last post page: Instagram names a cursor but no next page. */
const MEDIA_LAST_PAGE = {
  data: [
    {
      id: '18030000000000003',
      caption: 'Our first post',
      media_type: 'CAROUSEL_ALBUM',
      media_product_type: 'FEED',
      permalink: 'https://www.instagram.com/p/AcmeFirst/',
      timestamp: '2026-01-02T09:00:00+0000',
      comments_count: 0,
      like_count: 21,
      children: {
        data: [
          {
            id: '18030000000000004',
            media_type: 'IMAGE',
            media_url: 'https://cdn.example.com/a.jpg',
          },
        ],
      },
    },
  ],
  paging: { cursors: { before: 'QVFIUnextpage', after: 'QVFIUlast' } },
};

/** A story page as Instagram sends it. */
const STORIES_PAGE = {
  data: [
    {
      id: '17900000000000001',
      media_type: 'IMAGE',
      media_url: 'https://scontent.cdninstagram.com/v/acme-story.jpg',
      permalink: 'https://www.instagram.com/stories/acme.shop/17900000000000001/',
      timestamp: '2026-11-21T07:15:00+0000',
    },
  ],
  paging: { cursors: { before: 'QVFIUs1', after: 'QVFIUs2' } },
};

/** A tagged-media page as Instagram sends it (route 181). */
const TAGGED_PAGE = {
  data: [
    {
      id: '17900000000000004',
      username: 'maria.makes',
      media_type: 'IMAGE',
      permalink: 'https://www.instagram.com/p/MariaMug/',
      timestamp: '2026-11-27T18:20:00+0000',
    },
  ],
  paging: { cursors: { before: 'QVFIUt1', after: 'QVFIUt2' } },
};

/** Meta's business use-case usage header for one asset at `percent`, regaining access in `regainMinutes`. */
function usageHeader({
  assetId,
  percent,
  regainMinutes = 0,
}: {
  assetId: string;
  percent: number;
  regainMinutes?: number;
}): Record<string, string> {
  return {
    'x-business-use-case-usage': JSON.stringify({
      [assetId]: [
        {
          type: 'instagram',
          call_count: percent,
          total_cputime: 1,
          total_time: 1,
          estimated_time_to_regain_access: regainMinutes,
        },
      ],
    }),
  };
}

/** A Graph error body, as graph.facebook.com sends it. */
function graphError(code: number, errorSubcode?: number) {
  return {
    error: {
      message: 'Instagram error',
      type: 'OAuthException',
      code,
      ...(errorSubcode === undefined ? {} : { error_subcode: errorSubcode }),
      fbtrace_id: 'trace-integration',
    },
  };
}

/**
 * Routes 13–14 — the post and story pickers of one named account (routes-final § 2.C, ROUTE R8)
 * over HTTP: every success and every error of 2.C.9 and 2.5, Meta's paging passed through, `kind`
 * and the picture fallback, team-only, the Editor and Viewer roles, another organization's or a
 * revoked account refused, the break on Meta's 190 (MC11), and that browsing stores nothing
 * (AC-4.3). Meta is mocked with nock; the database, auth and permissions are real.
 */
describe('Instagram media routes (post and story pickers)', () => {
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

  afterEach(async () => {
    vi.restoreAllMocks();
    nock.cleanAll();
    await metaGraphCircuit.reset();
  });

  /** Connects a fresh Instagram account for `fixture` (start, callback, pick): its profile and `cha_` id. */
  async function connectAccount(
    fixture: InstagramTeamFixture = team,
  ): Promise<{ profile: TestInstagramProfile; accountId: string; connectionId: string }> {
    const profile = buildInstagramProfile();
    const connected = await connectInstagramAccount({ app, token: fixture.ownerToken, profile });
    return {
      profile,
      accountId: connected.instagramAccountPublicId,
      connectionId: connected.channelConnectionPublicId,
    };
  }

  /** The Graph host, expecting the connection's token (decrypted by the client) in the header only. */
  function graph(): nock.Scope {
    return nock(META_GRAPH_BASE_URL).matchHeader(
      'authorization',
      `Bearer ${TEST_INSTAGRAM_LONG_LIVED_TOKEN}`,
    );
  }

  function edgePath({
    profile,
    edge,
  }: {
    profile: TestInstagramProfile;
    edge: 'media' | 'stories' | 'tags' | 'collaborative_media';
  }) {
    return `/${META_GRAPH_VERSION}/${profile.id}/${edge}`;
  }

  function get({
    url,
    token = team.ownerToken,
  }: {
    url: string;
    token?: string;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, { url, token });
  }

  function errorOf(response: InjectHttpResult): { code?: string; reason?: string } {
    return (response.json() as { error: Record<string, never> }).error;
  }

  async function storedMediaCount(): Promise<number> {
    const rows = await operatorQuery<Array<{ count: string }>>`
      SELECT count(*)::text AS count FROM app.instagram_media`;
    return Number(rows[0]?.count);
  }

  async function accountStatus(channelAccountPublicId: string): Promise<string | undefined> {
    const rows = await operatorQuery<Array<{ connection_status: string }>>`
      SELECT connection_status FROM app.channel_accounts WHERE public_id = ${channelAccountPublicId}`;
    return rows[0]?.connection_status;
  }

  describe('GET /app/social/instagram/accounts/{channel_account_id}/media (route 13)', () => {
    it('lists the posts live from Meta, with kind and the picture fallback, Meta’s cursor and no total — storing nothing', async () => {
      const { profile, accountId } = await connectAccount();
      const meta = graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query((query) => query.limit === '25' && query.after === undefined)
        .reply(200, MEDIA_FIRST_PAGE);

      const response = await get({ url: mediaPath(accountId) });

      expect(response.statusCode).toBe(200);
      expect(meta.isDone()).toBe(true);
      expect(response.body).not.toContain(TEST_INSTAGRAM_LONG_LIVED_TOKEN);
      const body = response.json() as {
        data: Array<Record<string, unknown>>;
        meta: { pagination: Record<string, unknown> };
      };
      expect(body.data).toEqual([
        {
          instagram_media_id: '18030000000000001',
          kind: 'post',
          caption: 'New drop this Friday — comment SHOP for the link',
          media_type: 'image',
          media_product_type: 'feed',
          media_url: 'https://scontent.cdninstagram.com/v/acme-post.jpg',
          thumbnail_url: null,
          permalink: 'https://www.instagram.com/p/AcmePost/',
          published_at: '2026-11-20T10:00:00.000Z',
          comments_count: 12,
          like_count: 340,
          children: null,
          // No pages_read_engagement on the connection: no partners asked for (IM1).
          collaborators: [],
        },
        expect.objectContaining({
          instagram_media_id: '18030000000000002',
          kind: 'reel',
          media_type: 'video',
          media_product_type: 'reels',
          // No media_url from Meta: the thumbnail stands in (plan:L811).
          media_url: 'https://scontent.cdninstagram.com/v/acme-reel.jpg',
          thumbnail_url: 'https://scontent.cdninstagram.com/v/acme-reel.jpg',
        }),
      ]);
      expect(body.meta.pagination).toEqual({
        per_page: 25,
        next: 'QVFIUnextpage',
        has_more: true,
      });
      expect(body.meta.pagination).not.toHaveProperty('estimated_total');
      expect(await storedMediaCount()).toBe(0);
    });

    it('passes limit and after to Meta, ends on the page with no next page, and falls back to the permalink', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query((query) => query.limit === '2' && query.after === 'QVFIUnextpage')
        .reply(200, MEDIA_LAST_PAGE);

      const response = await get({ url: `${mediaPath(accountId)}?limit=2&after=QVFIUnextpage` });

      expect(response.statusCode).toBe(200);
      const body = response.json() as {
        data: Array<Record<string, unknown>>;
        meta: { pagination: Record<string, unknown> };
      };
      expect(body.meta.pagination).toEqual({ per_page: 2, next: null, has_more: false });
      expect(body.data[0]).toMatchObject({
        kind: 'post',
        media_type: 'carousel_album',
        // No media_url from Meta: the carousel's first child is its picture (IM4).
        media_url: 'https://cdn.example.com/a.jpg',
        thumbnail_url: 'https://cdn.example.com/a.jpg',
        children: [
          {
            instagram_media_id: '18030000000000004',
            media_type: 'image',
            media_url: 'https://cdn.example.com/a.jpg',
          },
        ],
      });
    });

    it.each(['editorToken', 'viewerToken'] as const)(
      'lets the %s holder browse (instagram-account:read, AC-4.6)',
      async (tokenName) => {
        const { profile, accountId } = await connectAccount();
        graph()
          .get(edgePath({ profile, edge: 'media' }))
          .query(true)
          .reply(200, MEDIA_LAST_PAGE);

        const response = await get({ url: mediaPath(accountId), token: team[tokenName] });

        expect(response.statusCode).toBe(200);
      },
    );

    it.each([
      ['limit 0', '?limit=0', 'querystring.limit'],
      ['limit 51', '?limit=51', 'querystring.limit'],
      ['an empty after', '?after=', 'querystring.after'],
      ['an after over 1000 characters', `?after=${'a'.repeat(1001)}`, 'querystring.after'],
    ])(
      'answers 400 on %s (the field named as the query validation names it)',
      async (_case, query, field) => {
        const { accountId } = await connectAccount();

        const response = await get({ url: `${mediaPath(accountId)}${query}` });

        expect(response.statusCode).toBe(400);
        const error = (response.json() as { error: { errors?: Array<{ field: string }> } }).error;
        expect(error.errors?.map((item) => item.field)).toContain(field);
      },
    );

    it('answers 400 on an unknown query field', async () => {
      const response = await get({ url: `${mediaPath(UNKNOWN_ACCOUNT_ID)}?offset=10` });

      expect(response.statusCode).toBe(400);
      const error = (response.json() as { error: { errors?: Array<{ field: string }> } }).error;
      expect(error.errors?.map((item) => item.field)).toContain('querystring.offset');
    });

    it('answers 404 channel_account_not_found for an id no organization has', async () => {
      const response = await get({ url: mediaPath(UNKNOWN_ACCOUNT_ID) });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('channel_account_not_found');
    });

    it('answers 404 channel_account_not_found once the account is disconnected (AC-4.4)', async () => {
      const { profile, accountId } = await connectAccount();
      mockInstagramUnsubscribe({ instagramUserId: profile.id });
      const disconnected = await injectAuthenticated(app, {
        method: 'DELETE',
        url: channelAccountPath(accountId),
        token: team.ownerToken,
      });
      expect(disconnected.statusCode).toBe(204);

      const response = await get({ url: mediaPath(accountId) });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('channel_account_not_found');
    });

    it("answers 404 channel_account_not_found for another organization's account, never calling Meta (AC-4.4)", async () => {
      const { profile, accountId } = await connectAccount();
      const otherTeam = await createInstagramTeam();
      const foreignCall = graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .reply(200, MEDIA_FIRST_PAGE);

      const response = await get({ url: mediaPath(accountId), token: otherTeam.ownerToken });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('channel_account_not_found');
      expect(foreignCall.isDone()).toBe(false);
    });

    it.each([
      ['the account', 'channel_accounts'],
      ['its connection', 'channel_connections'],
    ] as const)(
      'answers 404 instagram_reconnect_required when %s is error, without calling Meta',
      async (_case, table) => {
        const { accountId, connectionId } = await connectAccount();
        if (table === 'channel_accounts') {
          await operatorQuery`
            UPDATE app.channel_accounts SET connection_status = 'error' WHERE public_id = ${accountId}`;
        } else {
          await operatorQuery`
            UPDATE app.channel_connections SET status = 'error', status_changed_at = now()
            WHERE public_id = ${connectionId}`;
        }

        const response = await get({ url: mediaPath(accountId) });

        expect(response.statusCode).toBe(404);
        expect(errorOf(response).reason).toBe('instagram_reconnect_required');
        expect(nock.pendingMocks()).toEqual([]);
      },
    );

    it('breaks the connection’s accounts when Meta refuses the token (190), then answers 404 instagram_reconnect_required', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .reply(400, graphError(190, 463));

      const response = await get({ url: mediaPath(accountId) });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('instagram_reconnect_required');
      // Subcode 463 lands as `error`: the channel account has no `expired` (CA4).
      expect(await accountStatus(accountId)).toBe('error');

      // The account page now shows the reconnect card.
      const account = await injectAuthenticated(app, {
        url: channelAccountPath(accountId),
        token: team.ownerToken,
      });
      expect(
        (account.json() as { data: { connection_status: string } }).data.connection_status,
      ).toBe('error');
    });

    it('answers 404 instagram_reconnect_required on a refused permission, the account still connected', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .reply(403, graphError(10));

      const response = await get({ url: mediaPath(accountId) });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('instagram_reconnect_required');
      expect(await accountStatus(accountId)).toBe('connected');
    });

    it('answers 503 instagram_unavailable with Meta’s Retry-After when it throttles, the account still connected (AC-4.5)', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .reply(429, graphError(4), { 'Retry-After': '120' });

      const response = await get({ url: mediaPath(accountId) });

      expect(response.statusCode).toBe(503);
      expect(errorOf(response).reason).toBe('instagram_unavailable');
      expect(response.headers['retry-after']).toBe('120');
      expect(await accountStatus(accountId)).toBe('connected');
      expect(await storedMediaCount()).toBe(0);
    });

    it('answers 503 instagram_unavailable with a Retry-After when Meta fails', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .reply(500, graphError(2));

      const response = await get({ url: mediaPath(accountId) });

      expect(response.statusCode).toBe(503);
      expect(errorOf(response).reason).toBe('instagram_unavailable');
      expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
    });

    it('answers 503 instagram_not_configured, with its reason, when the Meta app is not set', async () => {
      const { accountId } = await connectAccount();
      const savedAppId = process.env.META_APP_ID;
      delete process.env.META_APP_ID;
      resetEnvCacheForTests();
      try {
        const response = await get({ url: mediaPath(accountId) });

        expect(response.statusCode).toBe(503);
        expect(errorOf(response).code).toBe('service_unavailable');
        expect(errorOf(response).reason).toBe('instagram_not_configured');
      } finally {
        process.env.META_APP_ID = savedAppId;
        resetEnvCacheForTests();
      }
    });

    it('answers 404 team_organization_required on a personal organization, even with the code', async () => {
      const personal = await createPersonalOrganizationWithInstagramCodes();

      const response = await get({ url: mediaPath(UNKNOWN_ACCOUNT_ID), token: personal.token });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('team_organization_required');
    });

    it('answers 403 missing_permission to a caller without instagram-account:read', async () => {
      const owner = await createTestUser();
      const { organization } = await provisionOrganizationWithOwner({
        name: 'Personal',
        slug: null,
        type: 'PERSONAL',
        ownerUserId: owner.id,
      });
      const token = await generateTestToken({
        userId: owner.public_id,
        organizationPublicId: organization.public_id,
      });

      const response = await get({ url: mediaPath(UNKNOWN_ACCOUNT_ID), token });

      expect(response.statusCode).toBe(403);
      expect(errorOf(response).reason).toBe('missing_permission');
    });
  });

  describe('GET /app/social/instagram/accounts/{channel_account_id}/stories (route 14)', () => {
    it('lists the live stories, each ending 24 hours after it was published — storing nothing', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'stories' }))
        .query((query) => query.limit === '10')
        .reply(200, STORIES_PAGE);

      const response = await get({ url: `${storiesPath(accountId)}?limit=10` });

      expect(response.statusCode).toBe(200);
      const body = response.json() as {
        data: Array<Record<string, unknown>>;
        meta: { pagination: Record<string, unknown> };
      };
      expect(body.data).toEqual([
        {
          instagram_story_id: '17900000000000001',
          media_type: 'image',
          media_url: 'https://scontent.cdninstagram.com/v/acme-story.jpg',
          thumbnail_url: null,
          permalink: 'https://www.instagram.com/stories/acme.shop/17900000000000001/',
          published_at: '2026-11-21T07:15:00.000Z',
          expires_at: '2026-11-22T07:15:00.000Z',
        },
      ]);
      expect(body.meta.pagination).toEqual({ per_page: 10, next: null, has_more: false });
      expect(await storedMediaCount()).toBe(0);
    });

    it('lets a Viewer browse stories (AC-4.6)', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'stories' }))
        .query(true)
        .reply(200, STORIES_PAGE);

      const response = await get({ url: storiesPath(accountId), token: team.viewerToken });

      expect(response.statusCode).toBe(200);
    });

    it('answers 400 on limit 51', async () => {
      const response = await get({ url: `${storiesPath(UNKNOWN_ACCOUNT_ID)}?limit=51` });

      expect(response.statusCode).toBe(400);
    });

    it('answers 404 channel_account_not_found for a revoked account (AC-4.4)', async () => {
      const revoked = await insertChannelAccount({
        organizationId: team.organization.id,
        providerAccountId: '17841499999999999',
        connectionStatus: 'revoked',
      });

      const response = await get({ url: storiesPath(revoked.public_id) });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('channel_account_not_found');
    });

    it('breaks the account on a refused token and answers 404 instagram_reconnect_required', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'stories' }))
        .query(true)
        .reply(400, graphError(190));

      const response = await get({ url: storiesPath(accountId) });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('instagram_reconnect_required');
      expect(await accountStatus(accountId)).toBe('error');
    });

    it('answers 503 instagram_unavailable with Retry-After when Meta throttles', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'stories' }))
        .query(true)
        .reply(429, graphError(613), { 'Retry-After': '30' });

      const response = await get({ url: storiesPath(accountId) });

      expect(response.statusCode).toBe(503);
      expect(errorOf(response).reason).toBe('instagram_unavailable');
      expect(response.headers['retry-after']).toBe('30');
    });

    it('answers 404 team_organization_required on a personal organization', async () => {
      const personal = await createPersonalOrganizationWithInstagramCodes();

      const response = await get({ url: storiesPath(UNKNOWN_ACCOUNT_ID), token: personal.token });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('team_organization_required');
    });
  });
  describe('Meta usage and the pace on routes 13, 14 and 181 (change-instagram-ux-polish MD2, MD3, AC-7.1, AC-7.2)', () => {
    const ROUTES = [
      ['13 (posts and reels)', 'media', mediaPath, MEDIA_FIRST_PAGE],
      ['14 (live stories)', 'stories', storiesPath, STORIES_PAGE],
      ['181 (tagged media)', 'tags', taggedMediaPath, TAGGED_PAGE],
    ] as const;

    /** The connection's stored usage percent for the account's asset (MC19's Postgres row). */
    async function storedUsagePercents({
      connectionId,
      assetId,
    }: {
      connectionId: string;
      assetId: string;
    }): Promise<number[]> {
      const rows = await operatorQuery<Array<{ usage_percent: number }>>`
        SELECT usage.usage_percent
        FROM app.channel_connection_usages usage
        JOIN app.channel_connections connection ON connection.id = usage.channel_connection_id
        WHERE connection.public_id = ${connectionId} AND usage.asset_id = ${assetId}`;
      return rows.map((row) => Number(row.usage_percent));
    }

    it.each(ROUTES)(
      'route %s records Meta’s usage, then at ≥ 95 % answers 503 with Retry-After and makes no Meta call',
      async (_route, edge, pathOf, page) => {
        const { profile, accountId, connectionId } = await connectAccount();
        graph()
          .get(edgePath({ profile, edge }))
          .query(true)
          .reply(200, page, usageHeader({ assetId: profile.id, percent: 96, regainMinutes: 5 }));

        const first = await get({ url: pathOf(accountId) });

        expect(first.statusCode).toBe(200);
        // The usage row is written after the answer is sent (fire and forget), so wait for it.
        await vi.waitFor(
          async () => {
            expect(await storedUsagePercents({ connectionId, assetId: profile.id })).toEqual([96]);
          },
          { timeout: 5_000, interval: 50 },
        );

        const paced = graph().get(edgePath({ profile, edge })).query(true).reply(200, page);
        // Another page than the first: routes 13–14 serve a repeated read from the picker cache
        // (IM7), which makes no Meta call at all.
        const second = await get({ url: `${pathOf(accountId)}?limit=10` });

        expect(second.statusCode).toBe(503);
        expect(errorOf(second).reason).toBe('instagram_unavailable');
        const retryAfter = Number(second.headers['retry-after']);
        // Meta's own time to regain access (5 minutes), counted from its answer.
        expect(retryAfter).toBeGreaterThan(0);
        expect(retryAfter).toBeLessThanOrEqual(300);
        expect(paced.isDone()).toBe(false);
        expect(await accountStatus(accountId)).toBe('connected');
      },
    );

    it('still reads at a slow pace (80–94 %): only wait stops a live read, so DMs keep their pace rules', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .reply(200, MEDIA_FIRST_PAGE, usageHeader({ assetId: profile.id, percent: 85 }));
      expect((await get({ url: mediaPath(accountId) })).statusCode).toBe(200);

      const next = graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .reply(200, MEDIA_LAST_PAGE);
      // Another page than the first, so the picker cache (IM7) cannot answer it.
      const response = await get({ url: `${mediaPath(accountId)}?limit=10` });

      expect(response.statusCode).toBe(200);
      expect(next.isDone()).toBe(true);
    });

    it.each(ROUTES)(
      "route %s answers 404 channel_account_not_found for another organization's account, never calling Meta",
      async (_route, edge, pathOf, page) => {
        const { profile, accountId } = await connectAccount();
        const otherTeam = await createInstagramTeam();
        const foreignCall = graph().get(edgePath({ profile, edge })).query(true).reply(200, page);

        const response = await get({ url: pathOf(accountId), token: otherTeam.ownerToken });

        expect(response.statusCode).toBe(404);
        expect(errorOf(response).reason).toBe('channel_account_not_found');
        expect(foreignCall.isDone()).toBe(false);
      },
    );
  });

  describe('collab partners, filters and the picker cache (feat-instagram-collabs-and-media routes 1–3)', () => {
    /** Grants `pages_read_engagement` on the account's connection, straight in Postgres. */
    async function grantPagesEngagement(connectionId: string): Promise<void> {
      await operatorQuery`
        UPDATE app.channel_connections
        SET scopes = array_append(scopes, ${META_PAGES_ENGAGEMENT_PERMISSION})
        WHERE public_id = ${connectionId}`;
    }

    it('asks Meta for the partners only with pages_read_engagement, lowering their status (IM1)', async () => {
      const { profile, accountId, connectionId } = await connectAccount();
      await grantPagesEngagement(connectionId);
      const meta = graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query((query) => String(query.fields).includes('collaborators{id,username,invite_status}'))
        .reply(200, {
          data: [
            {
              ...MEDIA_LAST_PAGE.data[0],
              collaborators: {
                data: [
                  {
                    id: '17841400000000077',
                    username: 'studio.partner',
                    invite_status: 'Accepted',
                  },
                  { id: '17841400000000078', username: 'gone.partner', invite_status: 'Declined' },
                ],
              },
            },
          ],
          paging: MEDIA_LAST_PAGE.paging,
        });

      const response = await get({ url: mediaPath(accountId) });

      expect(response.statusCode, response.body).toBe(200);
      expect(meta.isDone()).toBe(true);
      expect((response.json() as { data: Array<Record<string, unknown>> }).data[0]).toMatchObject({
        collaborators: [
          {
            instagram_user_id: '17841400000000077',
            username: 'studio.partner',
            invite_status: 'accepted',
          },
        ],
      });
    });

    it('keeps only the asked kind and media type (IM3)', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .reply(200, { data: MEDIA_FIRST_PAGE.data, paging: MEDIA_LAST_PAGE.paging });

      const response = await get({ url: `${mediaPath(accountId)}?kind=reel&media_type=video` });

      expect(response.statusCode, response.body).toBe(200);
      const body = response.json() as { data: Array<Record<string, unknown>> };
      expect(body.data.map((item) => item.instagram_media_id)).toEqual(['18030000000000002']);
    });

    it.each([
      ['an unknown kind', '?kind=story', 'querystring.kind'],
      ['an unknown media type', '?media_type=gif', 'querystring.media_type'],
    ])('answers 400 on %s', async (_case, query, field) => {
      const { accountId } = await connectAccount();

      const response = await get({ url: `${mediaPath(accountId)}${query}` });

      expect(response.statusCode).toBe(400);
      const error = (response.json() as { error: { errors?: Array<{ field: string }> } }).error;
      expect(error.errors?.map((item) => item.field)).toContain(field);
    });

    it('lists collab posts other creators own, never automatable (route 3, IM6), to a Viewer too', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'collaborative_media' }))
        .query(true)
        .reply(200, {
          data: [
            {
              id: '18030000000000055',
              username: 'studio.partner',
              caption: 'Our collab',
              media_type: 'IMAGE',
              media_product_type: 'FEED',
              media_url: 'https://scontent.cdninstagram.com/v/collab.jpg',
              permalink: 'https://www.instagram.com/p/Collab/',
              timestamp: '2026-12-01T10:00:00+0000',
            },
          ],
          paging: { cursors: { after: 'QVFIUc1' } },
        });

      const response = await get({
        url: collaborativeMediaPath(accountId),
        token: team.viewerToken,
      });

      expect(response.statusCode, response.body).toBe(200);
      const body = response.json() as {
        data: Array<Record<string, unknown>>;
        meta: { pagination: Record<string, unknown> };
      };
      expect(body.data).toEqual([
        expect.objectContaining({
          instagram_media_id: '18030000000000055',
          owner_username: 'studio.partner',
          kind: 'post',
          is_automatable: false,
          not_automatable_reason: 'not_owner',
        }),
      ]);
      expect(body.meta.pagination).toEqual({ per_page: 25, next: null, has_more: false });
      expect(await storedMediaCount()).toBe(0);
    });

    it('answers 400 on an unknown collab-list query field, and 404 for another organization', async () => {
      const { profile, accountId } = await connectAccount();
      expect(
        (await get({ url: `${collaborativeMediaPath(accountId)}?kind=reel` })).statusCode,
      ).toBe(400);

      const otherTeam = await createInstagramTeam();
      const foreignCall = graph()
        .get(edgePath({ profile, edge: 'collaborative_media' }))
        .query(true)
        .reply(200, { data: [] });
      const foreign = await get({
        url: collaborativeMediaPath(accountId),
        token: otherTeam.ownerToken,
      });
      expect(foreign.statusCode).toBe(404);
      expect(errorOf(foreign).reason).toBe('channel_account_not_found');
      expect(foreignCall.isDone()).toBe(false);
    });

    describe('the picker cache (IM7, CC4 — be-read-cache-guard tests 1–5)', () => {
      it('serves a repeated read from the cache, even after Meta changed (test 1)', async () => {
        const { profile, accountId } = await connectAccount();
        graph()
          .get(edgePath({ profile, edge: 'media' }))
          .query(true)
          .reply(200, MEDIA_LAST_PAGE);
        const first = await get({ url: mediaPath(accountId) });
        expect(first.statusCode, first.body).toBe(200);

        const changed = graph()
          .get(edgePath({ profile, edge: 'media' }))
          .query(true)
          .reply(200, MEDIA_FIRST_PAGE);
        const second = await get({ url: mediaPath(accountId) });

        expect(second.statusCode).toBe(200);
        // request_id differs per request; the cached payload must not.
        const withoutRequestId = (response: typeof first) => {
          const body = response.json() as { data: unknown; meta: Record<string, unknown> };
          const { request_id: _requestId, ...meta } = body.meta;
          return { data: body.data, meta };
        };
        expect(withoutRequestId(second)).toEqual(withoutRequestId(first));
        expect(changed.isDone()).toBe(false);
      });

      it("drops the cached pages when the connection's generation is bumped (test 2)", async () => {
        // Every write path bumps — channel-connection.service.unit.test.ts (CC4).
        const { profile, accountId, connectionId } = await connectAccount();
        graph()
          .get(edgePath({ profile, edge: 'media' }))
          .query(true)
          .reply(200, MEDIA_LAST_PAGE);
        expect((await get({ url: mediaPath(accountId) })).statusCode).toBe(200);

        await bumpChannelConnectionListCacheGenerationAfterCommit({
          organizationPublicId: team.organization.public_id,
          channelConnectionPublicId: connectionId,
        });
        const fresh = graph()
          .get(edgePath({ profile, edge: 'media' }))
          .query(true)
          .reply(200, MEDIA_FIRST_PAGE);
        const response = await get({ url: mediaPath(accountId) });

        expect(response.statusCode).toBe(200);
        expect(fresh.isDone()).toBe(true);
      });

      it("never serves one organization's cached page to another (test 3)", async () => {
        const { profile, accountId } = await connectAccount();
        graph()
          .get(edgePath({ profile, edge: 'media' }))
          .query(true)
          .reply(200, MEDIA_LAST_PAGE);
        expect((await get({ url: mediaPath(accountId) })).statusCode).toBe(200);

        const otherTeam = await createInstagramTeam();
        const other = await connectAccount(otherTeam);
        const otherRead = graph()
          .get(edgePath({ profile: other.profile, edge: 'media' }))
          .query(true)
          .reply(200, MEDIA_FIRST_PAGE);
        const response = await get({
          url: mediaPath(other.accountId),
          token: otherTeam.ownerToken,
        });

        expect(response.statusCode).toBe(200);
        expect(otherRead.isDone()).toBe(true);
        expect(
          (response.json() as { data: Array<{ instagram_media_id: string }> }).data[0]
            ?.instagram_media_id,
        ).toBe('18030000000000001');
      });

      it('refuses an account revoked while its page is still cached (test 4)', async () => {
        const { profile, accountId } = await connectAccount();
        graph()
          .get(edgePath({ profile, edge: 'media' }))
          .query(true)
          .reply(200, MEDIA_LAST_PAGE);
        expect((await get({ url: mediaPath(accountId) })).statusCode).toBe(200);

        // Straight in Postgres: no bump, so the page is still warm.
        await operatorQuery`
          UPDATE app.channel_accounts SET connection_status = 'revoked', disconnected_at = now()
          WHERE public_id = ${accountId}`;
        const response = await get({ url: mediaPath(accountId) });

        expect(response.statusCode).toBe(404);
        expect(errorOf(response).reason).toBe('channel_account_not_found');
      });

      it('reads Meta live each time while Redis is down for the cache (test 5)', async () => {
        const { profile, accountId } = await connectAccount();
        const isCacheKey = (key: unknown) =>
          String(key).startsWith('app:instagram_picker') ||
          String(key).startsWith('app:list_cache_generation');
        const originalGet = redisConnection.get.bind(redisConnection);
        const originalSet = redisConnection.set.bind(redisConnection);
        vi.spyOn(redisConnection, 'get').mockImplementation(((key: string) =>
          isCacheKey(key)
            ? Promise.reject(new Error('ECONNREFUSED'))
            : originalGet(key)) as typeof redisConnection.get);
        vi.spyOn(redisConnection, 'set').mockImplementation(((key: string, ...rest: unknown[]) =>
          isCacheKey(key)
            ? Promise.reject(new Error('ECONNREFUSED'))
            : (originalSet as (...args: unknown[]) => Promise<unknown>)(
                key,
                ...rest,
              )) as typeof redisConnection.set);

        for (const attempt of [1, 2]) {
          const read = graph()
            .get(edgePath({ profile, edge: 'media' }))
            .query(true)
            .reply(200, MEDIA_LAST_PAGE);
          const response = await get({ url: mediaPath(accountId) });
          expect(response.statusCode, `${attempt}: ${response.body}`).toBe(200);
          expect(read.isDone()).toBe(true);
        }
      });

      it('never caches a page whose collaborators fallback stopped on a failed read (IM2, C-D27)', async () => {
        const { profile, accountId, connectionId } = await connectAccount();
        await grantPagesEngagement(connectionId);
        const postId = MEDIA_LAST_PAGE.data[0]!.id;

        for (const attempt of [1, 2]) {
          const refused = graph()
            .get(edgePath({ profile, edge: 'media' }))
            .query((query) => String(query.fields).includes('collaborators'))
            .reply(403, graphError(10));
          const plain = graph()
            .get(edgePath({ profile, edge: 'media' }))
            .query((query) => !String(query.fields).includes('collaborators'))
            .reply(200, { data: [MEDIA_LAST_PAGE.data[0]], paging: MEDIA_LAST_PAGE.paging });
          const fallback = graph()
            .get(`/${META_GRAPH_VERSION}/${postId}/collaborators`)
            .query(true)
            .reply(403, graphError(10));

          const response = await get({ url: mediaPath(accountId) });

          expect(response.statusCode, `${attempt}: ${response.body}`).toBe(200);
          expect(
            (response.json() as { data: Array<Record<string, unknown>> }).data[0],
          ).toMatchObject({ collaborators: [] });
          // The second read goes to Meta again: the stopped page was not cached.
          expect(refused.isDone(), `${attempt}: expansion read`).toBe(true);
          expect(plain.isDone(), `${attempt}: plain read`).toBe(true);
          expect(fallback.isDone(), `${attempt}: fallback read`).toBe(true);
        }
      });
    });
  });
});

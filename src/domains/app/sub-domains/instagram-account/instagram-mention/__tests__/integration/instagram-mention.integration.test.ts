import type { FastifyInstance } from 'fastify';
import nock from 'nock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { metaGraphCircuit } from '@/infrastructure/resilience/circuit-breaker.js';
import {
  META_GRAPH_BASE_URL,
  META_GRAPH_VERSION,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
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
  TEST_INSTAGRAM_LONG_LIVED_TOKEN,
  buildInstagramProfile,
  connectInstagramAccount,
  createInstagramTeam,
  type InstagramTeamFixture,
  type TestInstagramProfile,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';

/** `GET /app/social/instagram/accounts/{channel_account_id}/mentions` (route 180). */
function mentionsPath(channelAccountPublicId: string): string {
  return testApiPath(`/app/social/instagram/accounts/${channelAccountPublicId}/mentions`);
}
/** `GET /app/social/instagram/accounts/{channel_account_id}/tagged-media` (route 181). */
function taggedMediaPath(channelAccountPublicId: string): string {
  return testApiPath(`/app/social/instagram/accounts/${channelAccountPublicId}/tagged-media`);
}
/** A well-formed `cha_` id no organization has. */
const UNKNOWN_ACCOUNT_ID = `cha_${'0'.repeat(21)}`;

/** A tagged-media page as Instagram sends it: one post another account tagged us in, and a next page. */
const TAGGED_PAGE = {
  data: [
    {
      id: '17900000000000004',
      username: 'maria.makes',
      caption: 'My new mug from @acme.shop',
      media_type: 'IMAGE',
      media_url: 'https://scontent.cdninstagram.com/v/maria-mug.jpg',
      permalink: 'https://www.instagram.com/p/MariaMug/',
      timestamp: '2026-11-27T18:20:00+0000',
    },
  ],
  paging: {
    cursors: { before: 'QVFIUbefore', after: 'QVFIUtagnext' },
    next: 'https://graph.facebook.com/v27.0/next-page',
  },
};

/** A Graph error body, as graph.facebook.com sends it. */
function graphError(code: number) {
  return { error: { message: 'Instagram error', type: 'OAuthException', code, fbtrace_id: 't' } };
}

/**
 * Routes 180–181 — the mention list and the tagged media of one named account (feat-instagram-engage
 * routes-final § 2, ROUTE row R4) over HTTP: the stored mentions newest first with the source filter,
 * the keyset page and the run they started; the tagged media live from Meta with its cursor; the
 * Viewer reads; another organization's or an unknown account refused (BOLA, 404); Meta's errors
 * mapped as every live read. Meta is mocked with nock; the database, auth and permissions are real.
 */
describe('Instagram mention routes (mentions and tagged media)', () => {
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
    nock.cleanAll();
    await metaGraphCircuit.reset();
  });

  async function connectAccount(
    fixture: InstagramTeamFixture = team,
  ): Promise<{ profile: TestInstagramProfile; accountId: string }> {
    const profile = buildInstagramProfile();
    const connected = await connectInstagramAccount({ app, token: fixture.ownerToken, profile });
    return { profile, accountId: connected.instagramAccountPublicId };
  }

  function graph(): nock.Scope {
    return nock(META_GRAPH_BASE_URL).matchHeader(
      'authorization',
      `Bearer ${TEST_INSTAGRAM_LONG_LIVED_TOKEN}`,
    );
  }

  function get({ url, token = team.ownerToken }: { url: string; token?: string }) {
    return injectAuthenticated(app, { url, token });
  }

  function errorOf(response: InjectHttpResult): { reason?: string } {
    return (response.json() as { error: Record<string, never> }).error;
  }

  /** Stores one mention of the account as the webhook would (operator connection, past RLS). */
  async function storeMention({
    accountId,
    publicId,
    source,
    mentionedAt,
  }: {
    accountId: string;
    publicId: string;
    source: 'caption' | 'comment';
    mentionedAt: string;
  }): Promise<void> {
    const commentId = source === 'comment' ? '17800000000000001' : null;
    await operatorQuery`
      INSERT INTO app.instagram_mentions
        (public_id, organization_id, channel_account_id, source, instagram_media_id,
         instagram_comment_id, mentioned_by_username, text, is_text_read, permalink, media_type,
         mentioned_at)
      SELECT ${publicId}, organization_id, id, ${source}, '17900000000000001', ${commentId},
             'maria.makes', 'Look @acme.shop', true, 'https://www.instagram.com/p/Mx/', 'image',
             ${mentionedAt}::timestamptz
      FROM app.channel_accounts WHERE public_id = ${accountId}`;
  }

  describe('GET /app/social/instagram/accounts/{channel_account_id}/mentions (route 180)', () => {
    it('lists the stored mentions newest first, with no run yet, never calling Meta', async () => {
      const { accountId } = await connectAccount();
      await storeMention({
        accountId,
        publicId: `igmn_${'1'.repeat(21)}`,
        source: 'caption',
        mentionedAt: '2026-11-27T09:00:00Z',
      });
      await storeMention({
        accountId,
        publicId: `igmn_${'2'.repeat(21)}`,
        source: 'comment',
        mentionedAt: '2026-11-28T09:00:00Z',
      });

      const response = await get({ url: mentionsPath(accountId) });

      expect(response.statusCode).toBe(200);
      expect(nock.pendingMocks()).toEqual([]);
      const body = response.json() as {
        data: Array<Record<string, unknown>>;
        meta: { pagination: Record<string, unknown> };
      };
      expect(body.data.map((item) => item.id)).toEqual([
        `igmn_${'2'.repeat(21)}`,
        `igmn_${'1'.repeat(21)}`,
      ]);
      expect(body.data[0]).toEqual({
        id: `igmn_${'2'.repeat(21)}`,
        channel_account_id: accountId,
        source: 'comment',
        media: {
          instagram_media_id: '17900000000000001',
          permalink: 'https://www.instagram.com/p/Mx/',
          media_type: 'image',
        },
        comment_id: '17800000000000001',
        mentioned_by: { username: 'maria.makes', contact_id: null },
        text: 'Look @acme.shop',
        is_text_read: true,
        mentioned_at: '2026-11-28T09:00:00.000Z',
        automation_run: null,
      });
      expect(body.meta.pagination).toEqual({ per_page: 25, next: null, has_more: false });
    });

    it('filters by source and pages by the keyset cursor', async () => {
      const { accountId } = await connectAccount();
      for (const [digit, day] of [
        ['3', '25'],
        ['4', '26'],
        ['5', '27'],
      ] as const) {
        await storeMention({
          accountId,
          publicId: `igmn_${digit.repeat(21)}`,
          source: 'caption',
          mentionedAt: `2026-11-${day}T09:00:00Z`,
        });
      }
      await storeMention({
        accountId,
        publicId: `igmn_${'6'.repeat(21)}`,
        source: 'comment',
        mentionedAt: '2026-11-28T09:00:00Z',
      });

      const first = await get({ url: `${mentionsPath(accountId)}?source=caption&limit=2` });
      const firstBody = first.json() as {
        data: Array<{ id: string }>;
        meta: { pagination: { next: string | null; has_more: boolean } };
      };
      expect(firstBody.data.map((item) => item.id)).toEqual([
        `igmn_${'5'.repeat(21)}`,
        `igmn_${'4'.repeat(21)}`,
      ]);
      expect(firstBody.meta.pagination.has_more).toBe(true);

      const second = await get({
        url: `${mentionsPath(accountId)}?source=caption&limit=2&after=${encodeURIComponent(firstBody.meta.pagination.next ?? '')}`,
      });
      expect(
        (second.json() as { data: Array<{ id: string }> }).data.map((item) => item.id),
      ).toEqual([`igmn_${'3'.repeat(21)}`]);
    });

    it('lets the Viewer read (instagram-account:read)', async () => {
      const { accountId } = await connectAccount();

      const response = await get({ url: mentionsPath(accountId), token: team.viewerToken });

      expect(response.statusCode).toBe(200);
    });

    it.each([
      ['an unknown source', '?source=story', 'querystring.source'],
      ['limit 51', '?limit=51', 'querystring.limit'],
      ['an unknown field', '?cursor=x', 'querystring.cursor'],
    ])('answers 400 on %s', async (_case, query, field) => {
      const response = await get({ url: `${mentionsPath(UNKNOWN_ACCOUNT_ID)}${query}` });

      expect(response.statusCode).toBe(400);
      const error = (response.json() as { error: { errors?: Array<{ field: string }> } }).error;
      expect(error.errors?.map((item) => item.field)).toContain(field);
    });

    it('answers 404 channel_account_not_found for an id no organization has', async () => {
      const response = await get({ url: mentionsPath(UNKNOWN_ACCOUNT_ID) });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('channel_account_not_found');
    });

    it("answers 404 channel_account_not_found for another organization's account (BOLA)", async () => {
      const { accountId } = await connectAccount();
      await storeMention({
        accountId,
        publicId: `igmn_${'7'.repeat(21)}`,
        source: 'caption',
        mentionedAt: '2026-11-28T09:00:00Z',
      });
      const otherTeam = await createInstagramTeam();

      const response = await get({ url: mentionsPath(accountId), token: otherTeam.ownerToken });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('channel_account_not_found');
      expect(response.body).not.toContain('igmn_');
    });
  });

  describe('GET /app/social/instagram/accounts/{channel_account_id}/tagged-media (route 181)', () => {
    function tagsPath(profile: TestInstagramProfile): string {
      return `/${META_GRAPH_VERSION}/${profile.id}/tags`;
    }

    it("lists the tagged posts live from Meta, with Meta's cursor and no total", async () => {
      const { profile, accountId } = await connectAccount();
      const meta = graph()
        .get(tagsPath(profile))
        .query((query) => query.limit === '25' && query.after === undefined)
        .reply(200, TAGGED_PAGE);

      const response = await get({ url: taggedMediaPath(accountId) });

      expect(response.statusCode).toBe(200);
      expect(meta.isDone()).toBe(true);
      expect(response.body).not.toContain(TEST_INSTAGRAM_LONG_LIVED_TOKEN);
      const body = response.json() as {
        data: Array<Record<string, unknown>>;
        meta: { pagination: Record<string, unknown> };
      };
      expect(body.data).toEqual([
        {
          instagram_media_id: '17900000000000004',
          owner_username: 'maria.makes',
          caption: 'My new mug from @acme.shop',
          media_type: 'image',
          media_url: 'https://scontent.cdninstagram.com/v/maria-mug.jpg',
          thumbnail_url: null,
          permalink: 'https://www.instagram.com/p/MariaMug/',
          timestamp: '2026-11-27T18:20:00+0000',
        },
      ]);
      expect(body.meta.pagination).toEqual({ per_page: 25, next: 'QVFIUtagnext', has_more: true });
    });

    it('lets the Viewer read, passing limit and after to Meta', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(tagsPath(profile))
        .query((query) => query.limit === '2' && query.after === 'QVFIUtagnext')
        .reply(200, { data: [], paging: { cursors: { before: 'a', after: 'b' } } });

      const response = await get({
        url: `${taggedMediaPath(accountId)}?limit=2&after=QVFIUtagnext`,
        token: team.viewerToken,
      });

      expect(response.statusCode).toBe(200);
      expect((response.json() as { meta: { pagination: unknown } }).meta.pagination).toEqual({
        per_page: 2,
        next: null,
        has_more: false,
      });
    });

    it("answers 404 channel_account_not_found for another organization's account, never calling Meta (BOLA)", async () => {
      const { profile, accountId } = await connectAccount();
      const otherTeam = await createInstagramTeam();
      const foreignCall = graph().get(tagsPath(profile)).query(true).reply(200, TAGGED_PAGE);

      const response = await get({ url: taggedMediaPath(accountId), token: otherTeam.ownerToken });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('channel_account_not_found');
      expect(foreignCall.isDone()).toBe(false);
    });

    it('answers 404 channel_account_not_found on 180 and 181 once the account is revoked, never calling Meta', async () => {
      const { profile, accountId } = await connectAccount();
      await operatorQuery`
        UPDATE app.channel_accounts SET connection_status = 'revoked', disconnected_at = now()
        WHERE public_id = ${accountId}`;
      const call = graph().get(tagsPath(profile)).query(true).reply(200, TAGGED_PAGE);

      for (const url of [mentionsPath(accountId), taggedMediaPath(accountId)]) {
        const response = await get({ url });
        expect(response.statusCode).toBe(404);
        expect(errorOf(response).reason).toBe('channel_account_not_found');
      }
      expect(call.isDone()).toBe(false);
    });

    it('answers 404 instagram_reconnect_required when Meta refuses the token (190)', async () => {
      const { profile, accountId } = await connectAccount();
      graph().get(tagsPath(profile)).query(true).reply(400, graphError(190));

      const response = await get({ url: taggedMediaPath(accountId) });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('instagram_reconnect_required');
    });

    it('answers 503 instagram_unavailable with a Retry-After when Meta fails', async () => {
      const { profile, accountId } = await connectAccount();
      graph().get(tagsPath(profile)).query(true).reply(500, graphError(2));

      const response = await get({ url: taggedMediaPath(accountId) });

      expect(response.statusCode).toBe(503);
      expect(errorOf(response).reason).toBe('instagram_unavailable');
      expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
    });
  });
});

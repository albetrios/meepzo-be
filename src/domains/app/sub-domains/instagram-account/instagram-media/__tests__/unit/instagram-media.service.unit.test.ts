import nock from 'nock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The `instagram` circuit in memory with a low threshold — no Redis, and quick to open.
vi.mock('@/infrastructure/resilience/circuit-breaker.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/infrastructure/resilience/circuit-breaker.js')>();
  return {
    ...actual,
    metaGraphCircuit: new actual.CircuitBreaker({
      name: 'meta',
      failureThreshold: 3,
      resetTimeoutMs: 60_000,
    }),
  };
});

// The picker cache's generation read answers "no cache" here: these cases pin the live reads; the
// cache's own rules are proven over HTTP (instagram-media.integration.test.ts).
vi.mock(
  '@/domains/app/sub-domains/channel-connection/channel-connection-list-cache-generation.cache.js',
  () => ({
    readChannelConnectionListCacheGeneration: vi.fn(async () => null),
    bumpChannelConnectionListCacheGenerationAfterCommit: vi.fn(async () => undefined),
  }),
);

import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { metaGraphCircuit } from '@/infrastructure/resilience/circuit-breaker.js';
import {
  META_GRAPH_VERSION,
  META_GRAPH_BASE_URL,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import { MetaGraphApiError } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import { resetEnvCacheForTests } from '@/shared/config/env.config.js';
import { encryptFieldSecret } from '@/shared/utils/security/field-secret-encryption.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import type { InstagramAccountRow } from '@/domains/app/sub-domains/instagram-account/instagram-account.repository.js';
import type { InstagramAccountService } from '@/domains/app/sub-domains/instagram-account/instagram-account.service.js';
import type { InstagramAccountReadAccess } from '@/domains/app/sub-domains/instagram-account/instagram-account.types.js';
import type { InstagramMediaRepository } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.repository.js';
import { InstagramMediaService } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.service.js';
import type {
  InstagramMediaConnectionBreakPort,
  InstagramMediaUsagePort,
} from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.types.js';
import { createIdleInstagramMediaUsagePort } from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';

const ACCOUNT_TOKEN = 'EAAG-picker-plain-token';
const APP_USER_ID = '8724000000000001';
const MEDIA_PATH = `/${META_GRAPH_VERSION}/${APP_USER_ID}/media`;
const STORIES_PATH = `/${META_GRAPH_VERSION}/${APP_USER_ID}/stories`;
const COLLABORATIVE_MEDIA_PATH = `/${META_GRAPH_VERSION}/${APP_USER_ID}/collaborative_media`;
const scope = PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: 'org_aaaaaaaaaaaaaaaaaaaaa' });
const channelAccount = { organizationId: 41, channelAccountId: 7 };
const channelConnection = { organizationId: 41, channelConnectionId: 12 };
const CHANNEL_ACCOUNT_PUBLIC_ID = 'cha_aaaaaaaaaaaaaaaaaaaaa';

/** A Graph error body, as graph.facebook.com sends it. */
function graphError(code: number, errorSubcode?: number) {
  return {
    error: {
      message: 'Instagram error',
      type: 'OAuthException',
      code,
      ...(errorSubcode === undefined ? {} : { error_subcode: errorSubcode }),
    },
  };
}

/** The named account the mocked account service hands out. */
function accountAccess({
  accountStatus = 'connected',
  connectionStatus = 'connected',
  encryptedAccessToken = encryptFieldSecret(ACCOUNT_TOKEN),
  isCollaboratorsAccessGranted = false,
}: {
  accountStatus?: InstagramAccountRow['connection_status'];
  connectionStatus?: string;
  encryptedAccessToken?: string | null;
  isCollaboratorsAccessGranted?: boolean;
} = {}): InstagramAccountReadAccess {
  return {
    account: {
      id: 3,
      organization_id: channelAccount.organizationId,
      channel_account_id: channelAccount.channelAccountId,
      instagram_user_id: APP_USER_ID,
      connection_status: accountStatus,
    } as InstagramAccountRow,
    channelAccount,
    channelConnection,
    connectionStatus,
    channelConnectionPublicId: 'chc_aaaaaaaaaaaaaaaaaaaaa',
    clientBusinessId: '1029384756',
    encryptedAccessToken,
    isCollaboratorsAccessGranted,
  };
}

/**
 * The post and story pickers' service (routes-final § 2.C, IA15) without a database: the account
 * service and the connection's break are mocked, Meta is nock. Pins the paging pass-through, `kind`
 * and the picture fallback, every mapping of 2.C.9 — and that only Meta's 190 breaks the
 * connection (MC11).
 */
describe('InstagramMediaService pickers', () => {
  let findAccountReadAccess: ReturnType<typeof vi.fn>;
  let markConnectionBroken: InstagramMediaConnectionBreakPort['markConnectionBroken'] &
    ReturnType<typeof vi.fn>;
  let mediaRepository: { upsertForAccount: ReturnType<typeof vi.fn> };
  let readConnectionUsage: ReturnType<typeof vi.fn>;
  let recordUsage: ReturnType<typeof vi.fn>;
  let buildUsageRecorder: ReturnType<typeof vi.fn>;
  let service: InstagramMediaService;

  beforeEach(async () => {
    await metaGraphCircuit.reset();
    findAccountReadAccess = vi.fn().mockResolvedValue(accountAccess());
    markConnectionBroken = vi.fn(async () => true);
    mediaRepository = { upsertForAccount: vi.fn() };
    readConnectionUsage = vi.fn(async () => ({ pace: 'normal', waitUntil: null, entries: [] }));
    recordUsage = vi.fn(async () => undefined);
    buildUsageRecorder = vi.fn(() => recordUsage);
    service = new InstagramMediaService(
      mediaRepository as unknown as InstagramMediaRepository,
      { findAccountReadAccess } as unknown as InstagramAccountService,
      { markConnectionBroken },
      { readConnectionUsage, buildUsageRecorder } as unknown as InstagramMediaUsagePort,
    );
  });

  afterEach(() => {
    expect(nock.pendingMocks()).toEqual([]);
    nock.cleanAll();
  });

  function graph(): nock.Scope {
    return nock(META_GRAPH_BASE_URL).matchHeader('authorization', `Bearer ${ACCOUNT_TOKEN}`);
  }

  async function captureError(run: () => Promise<unknown>): Promise<Record<string, unknown>> {
    try {
      await run();
    } catch (error) {
      return error as Record<string, unknown>;
    }
    throw new Error('expected the call to fail');
  }

  const listInput = {
    scope,
    channelAccountPublicId: CHANNEL_ACCOUNT_PUBLIC_ID,
    limit: 2,
    after: undefined,
    kind: undefined,
    mediaType: undefined,
    requestId: 'request-picker',
  };

  it('passes limit and the cursor on, maps the posts, and gives Instagram’s next cursor', async () => {
    graph()
      .get(MEDIA_PATH)
      .query((query) => query.limit === '2' && query.after === 'QVFIUcursor')
      .reply(200, {
        data: [
          {
            id: '18030000000000001',
            caption: 'New drop',
            media_type: 'IMAGE',
            media_product_type: 'FEED',
            timestamp: '2026-11-20T10:00:00+0000',
            comments_count: 12,
            like_count: 340,
          },
        ],
        paging: {
          cursors: { after: 'QVFIUnext' },
          next: 'https://graph.facebook.com/v27.0/next-page',
        },
      });

    const page = await service.listMedia({ ...listInput, after: 'QVFIUcursor' });

    expect(page).toEqual({
      items: [
        expect.objectContaining({
          instagram_media_id: '18030000000000001',
          media_type: 'image',
          kind: 'post',
          media_product_type: 'feed',
          published_at: '2026-11-20T10:00:00.000Z',
        }),
      ],
      limit: 2,
      nextCursor: 'QVFIUnext',
    });
    expect(findAccountReadAccess).toHaveBeenCalledWith({
      scope,
      channelAccountPublicId: CHANNEL_ACCOUNT_PUBLIC_ID,
    });
    expect(markConnectionBroken).not.toHaveBeenCalled();
    expect(mediaRepository.upsertForAccount).not.toHaveBeenCalled();
  });

  describe('Meta usage and the pace (change-instagram-ux-polish MD2, MD3)', () => {
    it("reads the pace of the account's and its business's entries, then passes the connection's recorder", async () => {
      graph()
        .get(MEDIA_PATH)
        .query(true)
        .reply(
          200,
          { data: [] },
          {
            'x-business-use-case-usage': JSON.stringify({
              [APP_USER_ID]: [
                { type: 'instagram', call_count: 40, total_cputime: 1, total_time: 1 },
              ],
            }),
          },
        );

      await service.listMedia(listInput);

      expect(readConnectionUsage).toHaveBeenCalledWith({
        scope,
        channelConnectionPublicId: 'chc_aaaaaaaaaaaaaaaaaaaaa',
        assetIds: [APP_USER_ID, '1029384756'],
      });
      expect(buildUsageRecorder).toHaveBeenCalledWith({
        scope,
        channelConnectionPublicId: 'chc_aaaaaaaaaaaaaaaaaaaaa',
      });
      expect(recordUsage).toHaveBeenCalledTimes(1);
      expect(recordUsage.mock.calls[0]?.[0]).toMatchObject({
        businessUseCases: [{ assetId: APP_USER_ID, type: 'instagram', usagePercent: 40 }],
      });
    });

    it('answers 503 instagram_unavailable with Retry-After to Meta’s time on a wait pace, without a Meta call', async () => {
      readConnectionUsage.mockResolvedValue({
        pace: 'wait',
        waitUntil: new Date(Date.now() + 120_000),
        entries: [],
      });

      const error = await captureError(() => service.listStories(listInput));

      expect(error).toMatchObject({ statusCode: 503, reason: 'instagram_unavailable' });
      expect(error.retryAfterSeconds).toBeGreaterThanOrEqual(119);
      expect(error.retryAfterSeconds).toBeLessThanOrEqual(120);
      expect(buildUsageRecorder).not.toHaveBeenCalled();
      // afterEach: no nock interceptor was set and none was hit.
    });

    it('a wait pace without Meta’s time answers the outage window as Retry-After', async () => {
      readConnectionUsage.mockResolvedValue({ pace: 'wait', waitUntil: null, entries: [] });

      const error = await captureError(() => service.listTaggedMedia(listInput));

      expect(error).toMatchObject({ statusCode: 503, reason: 'instagram_unavailable' });
      expect(error.retryAfterSeconds).toBeGreaterThan(0);
    });

    it('a failing usage read still answers the page (fail open, AC-7.3)', async () => {
      const warn = vi.spyOn(logger, 'warn');
      readConnectionUsage.mockRejectedValue(new Error('usage store down'));
      graph().get(MEDIA_PATH).query(true).reply(200, { data: [] });

      const page = await service.listMedia(listInput);

      expect(page).toEqual({ items: [], limit: 2, nextCursor: null });
      // Ids and the error's name only, under the app's event name.
      expect(warn).toHaveBeenCalledWith(
        {
          organizationPublicId: listInput.scope.organizationPublicId,
          channelConnectionPublicId: expect.any(String),
          errorName: 'Error',
        },
        'app.instagram_media.live_read_usage_failed',
      );
      warn.mockRestore();
    });

    it('reads no pace and records nothing when the connection is gone', async () => {
      findAccountReadAccess.mockResolvedValue({
        ...accountAccess(),
        channelConnectionPublicId: null,
      });
      graph().get(MEDIA_PATH).query(true).reply(200, { data: [] });

      await service.listMedia(listInput);

      expect(readConnectionUsage).not.toHaveBeenCalled();
      expect(buildUsageRecorder).not.toHaveBeenCalled();
    });
  });

  it('gives no next cursor on the last page, even when Instagram names one', async () => {
    graph()
      .get(STORIES_PATH)
      .query(true)
      .reply(200, {
        data: [
          { id: '17900000000000001', media_type: 'IMAGE', timestamp: '2026-11-21T07:15:00+0000' },
        ],
        paging: { cursors: { after: 'QVFIUlast' } },
      });

    const page = await service.listStories(listInput);

    expect(page.nextCursor).toBeNull();
    expect(page.items).toEqual([
      expect.objectContaining({
        instagram_story_id: '17900000000000001',
        expires_at: '2026-11-22T07:15:00.000Z',
      }),
    ]);
  });

  it('maps kind from the product type, and falls back to the thumbnail, then the permalink, for the picture', async () => {
    graph()
      .get(MEDIA_PATH)
      .query(true)
      .reply(200, {
        data: [
          {
            id: '18030000000000002',
            media_type: 'VIDEO',
            media_product_type: 'REELS',
            thumbnail_url: 'https://cdn.example.com/reel.jpg',
            permalink: 'https://www.instagram.com/reel/A/',
            timestamp: '2026-11-19T08:30:00+0000',
          },
          {
            id: '18030000000000003',
            media_type: 'IMAGE',
            media_product_type: 'AD',
            permalink: 'https://www.instagram.com/p/Ad/',
            timestamp: '2026-11-18T08:30:00+0000',
          },
          { id: '18030000000000004', timestamp: '2026-11-17T08:30:00+0000' },
        ],
      });

    // Three items: the answer is capped at `limit` (IM4), so ask for all three.
    const page = await service.listMedia({ ...listInput, limit: 3 });

    expect(page.items.map((item) => [item.kind, item.media_url])).toEqual([
      ['reel', 'https://cdn.example.com/reel.jpg'],
      ['ad_post', 'https://www.instagram.com/p/Ad/'],
      ['post', null],
    ]);
  });

  it.each([
    ['the account is error', { accountStatus: 'error' as const }],
    ['the connection is error', { connectionStatus: 'error' }],
    ['the connection holds no token', { encryptedAccessToken: null }],
  ])(
    'answers 404 instagram_reconnect_required when %s, without calling Meta',
    async (_case, overrides) => {
      findAccountReadAccess.mockResolvedValue(accountAccess(overrides));

      const error = await captureError(() => service.listMedia(listInput));

      expect(error).toMatchObject({ statusCode: 404, reason: 'instagram_reconnect_required' });
      expect(markConnectionBroken).not.toHaveBeenCalled();
    },
  );

  it('passes the account service’s own errors (not found, team only) through unchanged', async () => {
    const notFound = Object.assign(new Error('not found'), { statusCode: 404 });
    findAccountReadAccess.mockRejectedValue(notFound);

    await expect(service.listMedia(listInput)).rejects.toBe(notFound);
  });

  it.each([
    ['media', MEDIA_PATH, graphError(190, 463)],
    ['stories', STORIES_PATH, graphError(190)],
  ])(
    'breaks the connection on Meta’s 190 (%s), then answers 404 instagram_reconnect_required (MC11)',
    async (edge, path, body) => {
      graph().get(path).query(true).reply(400, body);

      const error = await captureError(() =>
        edge === 'media' ? service.listMedia(listInput) : service.listStories(listInput),
      );

      expect(error).toMatchObject({ statusCode: 404, reason: 'instagram_reconnect_required' });
      expect(markConnectionBroken).toHaveBeenCalledWith({
        scope,
        channelConnection,
        lastCheckError: expect.stringMatching(/^auth \(code 190/),
        requestId: 'request-picker',
      });
    },
  );

  it('answers 404 instagram_reconnect_required on a refused permission without breaking the connection', async () => {
    graph().get(MEDIA_PATH).query(true).reply(400, graphError(10));

    const error = await captureError(() => service.listMedia(listInput));

    expect(error).toMatchObject({ statusCode: 404, reason: 'instagram_reconnect_required' });
    expect(markConnectionBroken).not.toHaveBeenCalled();
  });

  it('answers 503 instagram_unavailable with Instagram’s Retry-After when it throttles', async () => {
    graph().get(MEDIA_PATH).query(true).reply(429, graphError(4), { 'Retry-After': '120' });

    const error = await captureError(() => service.listMedia(listInput));

    expect(error).toMatchObject({
      statusCode: 503,
      reason: 'instagram_unavailable',
      retryAfterSeconds: 120,
    });
    expect(markConnectionBroken).not.toHaveBeenCalled();
  });

  it('answers 503 instagram_unavailable with a Retry-After when Instagram fails', async () => {
    graph().get(MEDIA_PATH).query(true).reply(500, graphError(2));

    const error = await captureError(() => service.listMedia(listInput));

    expect(error).toMatchObject({ statusCode: 503, reason: 'instagram_unavailable' });
    expect(error.retryAfterSeconds).toBeGreaterThan(0);
    expect(error).not.toBeInstanceOf(MetaGraphApiError);
  });

  it('answers 503 instagram_unavailable when Instagram refuses the request itself', async () => {
    graph().get(MEDIA_PATH).query(true).reply(400, graphError(100));

    const error = await captureError(() => service.listMedia(listInput));

    expect(error).toMatchObject({ statusCode: 503, reason: 'instagram_unavailable' });
    expect(markConnectionBroken).not.toHaveBeenCalled();
  });

  it('answers 503 instagram_unavailable with the circuit’s wait once the circuit is open', async () => {
    graph().get(MEDIA_PATH).query(true).times(3).reply(500, graphError(2));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await captureError(() => service.listMedia(listInput));
    }

    const error = await captureError(() => service.listMedia(listInput));

    expect(error).toMatchObject({ statusCode: 503, reason: 'instagram_unavailable' });
    expect(error.retryAfterSeconds).toBeGreaterThan(0);
  });

  describe('with an app setting unset', () => {
    const savedAppId = process.env.META_APP_ID;

    beforeEach(() => {
      delete process.env.META_APP_ID;
      resetEnvCacheForTests();
    });

    afterEach(() => {
      process.env.META_APP_ID = savedAppId;
      resetEnvCacheForTests();
    });

    it('answers 503 instagram_not_configured without calling Instagram', async () => {
      const error = await captureError(() => service.listMedia(listInput));

      expect(error).toMatchObject({ statusCode: 503, reason: 'instagram_not_configured' });
    });
  });
});

describe('InstagramMediaService post picker — partners, filters, carousel picture (feat-instagram-collabs-and-media)', () => {
  let findAccountReadAccess: ReturnType<typeof vi.fn>;
  let service: InstagramMediaService;

  beforeEach(async () => {
    await metaGraphCircuit.reset();
    findAccountReadAccess = vi.fn().mockResolvedValue(accountAccess());
    service = new InstagramMediaService(
      { upsertForAccount: vi.fn() } as unknown as InstagramMediaRepository,
      { findAccountReadAccess } as unknown as InstagramAccountService,
      { markConnectionBroken: vi.fn(async () => true) },
      createIdleInstagramMediaUsagePort(),
    );
  });

  afterEach(() => {
    expect(nock.pendingMocks()).toEqual([]);
    nock.cleanAll();
  });

  function graph(): nock.Scope {
    return nock(META_GRAPH_BASE_URL).matchHeader('authorization', `Bearer ${ACCOUNT_TOKEN}`);
  }

  const input = {
    scope,
    channelAccountPublicId: CHANNEL_ACCOUNT_PUBLIC_ID,
    limit: 3,
    after: undefined,
    kind: undefined,
    mediaType: undefined,
    requestId: 'request-collabs',
  };

  function post(id: string, productType: string, mediaType = 'IMAGE') {
    return {
      id,
      media_type: mediaType,
      media_product_type: productType,
      timestamp: '2026-12-01T10:00:00+0000',
    };
  }

  it('asks for no collaborators without pages_read_engagement and answers [] (IM1, K4)', async () => {
    graph()
      .get(MEDIA_PATH)
      .query((query) => typeof query.fields === 'string' && !query.fields.includes('collaborators'))
      .reply(200, { data: [post('18030000000000011', 'FEED')] });

    const page = await service.listMedia(input);

    expect(page.items[0]?.collaborators).toEqual([]);
  });

  it('reads the partners through the expansion when the permission is held, lowering the status (IM1, C-D19)', async () => {
    findAccountReadAccess.mockResolvedValue(accountAccess({ isCollaboratorsAccessGranted: true }));
    graph()
      .get(MEDIA_PATH)
      .query(
        (query) =>
          typeof query.fields === 'string' &&
          query.fields.includes('collaborators{id,username,invite_status}'),
      )
      .reply(200, {
        data: [
          {
            ...post('18030000000000012', 'FEED'),
            collaborators: {
              data: [
                { id: '17841400000000001', username: 'studio.partner', invite_status: 'Accepted' },
                { id: '17841400000000002', username: 'maker.friend', invite_status: 'Pending' },
                { id: '17841400000000003', username: 'odd.one', invite_status: 'Declined' },
              ],
            },
          },
        ],
      });

    const page = await service.listMedia(input);

    expect(page.items[0]?.collaborators).toEqual([
      {
        instagram_user_id: '17841400000000001',
        username: 'studio.partner',
        invite_status: 'accepted',
      },
      {
        instagram_user_id: '17841400000000002',
        username: 'maker.friend',
        invite_status: 'pending',
      },
    ]);
  });

  it('a refused expansion reads the page again without it, then one fail-open read per feed or reel post (IM2, K3)', async () => {
    findAccountReadAccess.mockResolvedValue(accountAccess({ isCollaboratorsAccessGranted: true }));
    graph()
      .get(MEDIA_PATH)
      .query((query) => typeof query.fields === 'string' && query.fields.includes('collaborators'))
      .reply(400, graphError(10));
    graph()
      .get(MEDIA_PATH)
      .query((query) => typeof query.fields === 'string' && !query.fields.includes('collaborators'))
      .reply(200, {
        data: [
          post('18030000000000021', 'FEED'),
          post('18030000000000022', 'REELS', 'VIDEO'),
          post('18030000000000023', 'AD'),
        ],
      });
    graph()
      .get(`/${META_GRAPH_VERSION}/18030000000000021/collaborators`)
      .query(true)
      .reply(200, {
        data: [{ id: '17841400000000001', username: 'studio.partner', invite_status: 'Accepted' }],
      });
    graph()
      .get(`/${META_GRAPH_VERSION}/18030000000000022/collaborators`)
      .query(true)
      .reply(400, graphError(100, 2108006));

    const page = await service.listMedia(input);

    expect(page.items.map((item) => item.collaborators)).toEqual([
      [
        {
          instagram_user_id: '17841400000000001',
          username: 'studio.partner',
          invite_status: 'accepted',
        },
      ],
      [],
      [],
    ]);
  });

  /** Counts the requests no interceptor matched — a fallback read the test says must not happen. */
  function countUnmatchedRequests(): { readonly count: () => number; readonly stop: () => void } {
    let unmatchedCount = 0;
    const onNoMatch = () => {
      unmatchedCount += 1;
    };
    nock.emitter.on('no match', onNoMatch);
    return {
      count: () => unmatchedCount,
      stop: () => nock.emitter.removeListener('no match', onNoMatch),
    };
  }

  it('the fallback reads at most 25 posts of a 50-post page; the rest answer [] (IM2, C-D20)', async () => {
    findAccountReadAccess.mockResolvedValue(accountAccess({ isCollaboratorsAccessGranted: true }));
    const postIds = Array.from({ length: 30 }, (_, index) => String(18030000000001000 + index));
    graph()
      .get(MEDIA_PATH)
      .query((query) => typeof query.fields === 'string' && query.fields.includes('collaborators'))
      .reply(400, graphError(10));
    graph()
      .get(MEDIA_PATH)
      .query((query) => typeof query.fields === 'string' && !query.fields.includes('collaborators'))
      .reply(200, { data: postIds.map((postId) => post(postId, 'FEED')) });
    graph()
      .get(/\/1803000000000\d+\/collaborators/)
      .query(true)
      .times(25)
      .reply(200, {
        data: [{ id: '17841400000000001', username: 'studio.partner', invite_status: 'Accepted' }],
      });
    const unmatched = countUnmatchedRequests();

    const page = await service.listMedia({ ...input, limit: 50 });
    unmatched.stop();

    expect(unmatched.count()).toBe(0);
    expect(page.items).toHaveLength(30);
    expect(page.items.filter((item) => item.collaborators.length === 1)).toHaveLength(25);
    expect(page.items.slice(25).every((item) => item.collaborators.length === 0)).toBe(true);
  });

  it('stops the fallback after its first failed read: the remaining posts answer [] with no call (IM2, K3)', async () => {
    findAccountReadAccess.mockResolvedValue(accountAccess({ isCollaboratorsAccessGranted: true }));
    graph()
      .get(MEDIA_PATH)
      .query((query) => typeof query.fields === 'string' && query.fields.includes('collaborators'))
      .reply(400, graphError(10));
    graph()
      .get(MEDIA_PATH)
      .query((query) => typeof query.fields === 'string' && !query.fields.includes('collaborators'))
      .reply(200, {
        data: [
          post('18030000000000051', 'FEED'),
          post('18030000000000052', 'FEED'),
          post('18030000000000053', 'REELS', 'VIDEO'),
        ],
      });
    graph()
      .get(`/${META_GRAPH_VERSION}/18030000000000051/collaborators`)
      .query(true)
      .reply(500, graphError(2));
    const unmatched = countUnmatchedRequests();

    const page = await service.listMedia(input);
    unmatched.stop();

    expect(unmatched.count()).toBe(0);
    expect(page.items.map((item) => item.collaborators)).toEqual([[], [], []]);
  });

  it('without a filter makes exactly one Meta call, even on a short page (IM4)', async () => {
    graph()
      .get(MEDIA_PATH)
      .query((query) => query.limit === '3')
      .reply(200, {
        data: [post('18030000000000031', 'FEED')],
        paging: { cursors: { after: 'CURSOR_A' }, next: 'https://graph.facebook.com/next' },
      });

    const page = await service.listMedia(input);

    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).toBe('CURSOR_A');
  });

  it('a filter keeps the matches of up to 3 Meta pages, asking each next page only for the missing count (IM4)', async () => {
    const next = 'https://graph.facebook.com/next';
    graph()
      .get(MEDIA_PATH)
      .query((query) => query.limit === '3' && query.after === undefined)
      .reply(200, {
        data: [
          post('18030000000000041', 'REELS', 'VIDEO'),
          post('18030000000000042', 'FEED'),
          post('18030000000000043', 'FEED'),
        ],
        paging: { cursors: { after: 'CURSOR_B' }, next },
      });
    graph()
      .get(MEDIA_PATH)
      .query((query) => query.limit === '2' && query.after === 'CURSOR_B')
      .reply(200, {
        data: [post('18030000000000044', 'FEED'), post('18030000000000045', 'FEED')],
        paging: { cursors: { after: 'CURSOR_C' }, next },
      });
    graph()
      .get(MEDIA_PATH)
      .query((query) => query.limit === '2' && query.after === 'CURSOR_C')
      .reply(200, {
        data: [post('18030000000000046', 'REELS', 'VIDEO'), post('18030000000000047', 'FEED')],
        paging: { cursors: { after: 'CURSOR_D' }, next },
      });

    const page = await service.listMedia({ ...input, kind: 'reel' });

    // 3 Meta pages read, 2 reels found: a short page that still has more.
    expect(page.items.map((item) => item.instagram_media_id)).toEqual([
      '18030000000000041',
      '18030000000000046',
    ]);
    expect(page.nextCursor).toBe('CURSOR_D');
  });

  it('stops filling once the page is full, and combines kind and media_type (IM4)', async () => {
    graph()
      .get(MEDIA_PATH)
      .query((query) => query.limit === '3')
      .reply(200, {
        data: [
          post('18030000000000051', 'FEED', 'CAROUSEL_ALBUM'),
          post('18030000000000052', 'FEED', 'IMAGE'),
          post('18030000000000053', 'FEED', 'CAROUSEL_ALBUM'),
        ],
        paging: { cursors: { after: 'CURSOR_E' }, next: 'https://graph.facebook.com/next' },
      });
    graph()
      .get(MEDIA_PATH)
      .query((query) => query.limit === '1' && query.after === 'CURSOR_E')
      .reply(200, { data: [post('18030000000000054', 'FEED', 'CAROUSEL_ALBUM')] });

    const page = await service.listMedia({ ...input, kind: 'post', mediaType: 'carousel_album' });

    expect(page.items.map((item) => item.instagram_media_id)).toEqual([
      '18030000000000051',
      '18030000000000053',
      '18030000000000054',
    ]);
    expect(page.nextCursor).toBeNull();
  });

  it("a carousel without a thumbnail shows its first child's picture (IM5)", async () => {
    graph()
      .get(MEDIA_PATH)
      .query(
        (query) =>
          typeof query.fields === 'string' &&
          query.fields.includes('children{id,media_type,media_url,thumbnail_url}'),
      )
      .reply(200, {
        data: [
          {
            ...post('18030000000000061', 'FEED', 'CAROUSEL_ALBUM'),
            children: {
              data: [
                {
                  id: '18030000000000062',
                  media_type: 'VIDEO',
                  media_url: 'https://cdn.example.com/child.mp4',
                  thumbnail_url: 'https://cdn.example.com/child-cover.jpg',
                },
              ],
            },
          },
        ],
      });

    const page = await service.listMedia(input);

    expect(page.items[0]).toMatchObject({
      thumbnail_url: 'https://cdn.example.com/child-cover.jpg',
      media_url: 'https://cdn.example.com/child-cover.jpg',
      children: [
        expect.objectContaining({ thumbnail_url: 'https://cdn.example.com/child-cover.jpg' }),
      ],
    });
  });

  it('lists the collab posts other creators own as not automatable (IM6)', async () => {
    graph()
      .get(COLLABORATIVE_MEDIA_PATH)
      .query((query) => query.limit === '3')
      .reply(200, {
        data: [
          {
            id: '18030000000000071',
            username: 'studio.partner',
            media_type: 'VIDEO',
            media_product_type: 'REELS',
            timestamp: '2026-12-02T10:00:00+0000',
          },
        ],
      });

    const page = await service.listCollaborativeMedia(input);

    expect(page.items).toEqual([
      expect.objectContaining({
        instagram_media_id: '18030000000000071',
        owner_username: 'studio.partner',
        kind: 'reel',
        is_automatable: false,
        not_automatable_reason: 'not_owner',
      }),
    ]);
  });

  it('the collab list answers the pickers’ errors — a refused token is a reconnect (IM6)', async () => {
    graph().get(COLLABORATIVE_MEDIA_PATH).query(true).reply(400, graphError(190));

    await expect(service.listCollaborativeMedia(input)).rejects.toMatchObject({
      statusCode: 404,
      reason: 'instagram_reconnect_required',
    });
  });
});

describe('InstagramMediaService.upsertFromInstagram (mapping)', () => {
  it.each([
    ['an id', { media_type: 'IMAGE', timestamp: '2026-11-20T10:00:00+0000' }],
    ['a readable timestamp', { id: '18030000000000001', timestamp: 'yesterday' }],
  ])('refuses an Instagram object without %s before any write', async (_case, mediaItem) => {
    const upsertForAccount = vi.fn();
    const service = new InstagramMediaService(
      { upsertForAccount } as unknown as InstagramMediaRepository,
      {} as InstagramAccountService,
      { markConnectionBroken: vi.fn() },
      createIdleInstagramMediaUsagePort(),
    );

    await expect(
      service.upsertFromInstagram({
        scope,
        channelAccount,
        mediaItem: mediaItem as never,
      }),
    ).rejects.toMatchObject({ name: 'MetaGraphApiError', errorClass: 'outage' });
    expect(upsertForAccount).not.toHaveBeenCalled();
  });
});

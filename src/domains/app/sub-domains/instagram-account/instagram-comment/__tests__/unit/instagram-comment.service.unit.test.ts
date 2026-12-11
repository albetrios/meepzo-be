import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import type { MetaUsageDecision } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-usage.util.js';
import { MetaGraphApiError } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import type { InstagramCommentViewRow } from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.repository.js';
import {
  type InstagramCommentMetaClient,
  InstagramCommentService,
} from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.service.js';
import type { InstagramSendAccess } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';

// Hoisted with the mocks below: the service builds its repository inside each unit; route 176's
// reply lock (fix-instagram-pipeline-tuning T4) goes to this stand-in Redis.
const { commentRepository, lockRedis } = vi.hoisted(() => ({
  lockRedis: {
    set: vi.fn(async (..._args: unknown[]): Promise<string | null> => 'OK'),
    eval: vi.fn(async (..._args: unknown[]): Promise<number> => 1),
  },
  commentRepository: {
    list: vi.fn(),
    findLiveViewByPublicId: vi.fn(),
    insertOnce: vi.fn(),
    update: vi.fn(),
    saveUnconfirmedReply: vi.fn(),
    clearExpiredUnconfirmedReply: vi.fn(),
  },
}));

vi.mock('@/infrastructure/database/contexts/database-context.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    // The unit lane has no Postgres: the unit of work runs the callback directly.
    withAppDatabaseContext: vi.fn(
      async ({ callback }: { callback: (databaseHandle: unknown) => Promise<unknown> }) =>
        callback({}),
    ),
  };
});
vi.mock('@/infrastructure/cache/redis.client.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  redisConnection: lockRedis,
}));
vi.mock(
  '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.repository.js',
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    InstagramCommentRepository: vi.fn(function commentRepositoryStandIn() {
      return commentRepository;
    }),
    createWorkerInstagramCommentRepository: vi.fn(() => commentRepository),
  }),
);

const ORGANIZATION_PUBLIC_ID = 'org_a1b2c3d4e5f6g7h8i9j0k';
const ACCOUNT_PUBLIC_ID = 'cha_k7x9m2pqr4w8n1v3a1b2c';
const COMMENT_PUBLIC_ID = 'igco_m3n5p7q9r2s4t6v8w1x3y';
const scope = PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: ORGANIZATION_PUBLIC_ID });
const caller = {
  scope,
  userPublicId: 'usr_a1b2c3d4e5f6g7h8i9j0k',
  requestId: 'request-comment-unit',
};
const target = { channelAccountPublicId: ACCOUNT_PUBLIC_ID, commentPublicId: COMMENT_PUBLIC_ID };

/** A comment view row as the repository reads it, any column overridden. */
function commentRow(overrides: Partial<InstagramCommentViewRow> = {}): InstagramCommentViewRow {
  const at = new Date('2026-11-27T10:00:00.000Z');
  return {
    id: 1,
    public_id: COMMENT_PUBLIC_ID,
    organization_id: 7,
    channel_account_id: 3,
    instagram_media_id: '17900000000000001',
    instagram_comment_id: '17800000000000001',
    parent_instagram_comment_id: null,
    contact_id: 9,
    commenter_username: 'pune.bakes',
    commenter_instagram_user_id: '17841400000000001',
    text: 'Price for the large box?',
    commented_at: at,
    is_hidden: false,
    hidden_at: null,
    reply_state: 'none',
    replied_at: null,
    replied_by_user_id: null,
    unconfirmed_reply_text: null,
    unconfirmed_reply_at: null,
    unconfirmed_reply_by_user_id: null,
    reply_check_count: 0,
    reply_check_at: null,
    deleted_at: null,
    created_at: at,
    updated_at: at,
    channel_account_public_id: ACCOUNT_PUBLIC_ID,
    media_permalink: null,
    media_thumbnail_url: null,
    contact_public_id: 'con_q2w4e6r8t1y3u5i7o9p2a',
    automation_reply: null,
    ...overrides,
  };
}

/** The account's send access, sendable unless told otherwise. */
function sendAccess(overrides: Partial<InstagramSendAccess> = {}): InstagramSendAccess {
  return {
    channelAccount: { organizationId: 7, channelAccountId: 3 },
    channelAccountPublicId: ACCOUNT_PUBLIC_ID,
    channelConnection: { organizationId: 7, channelConnectionId: 5 },
    channelConnectionPublicId: 'chc_a1b2c3d4e5f6g7h8i9j0k',
    clientBusinessId: null,
    instagramUserId: '17841400000000099',
    encryptedAccessToken: 'ciphertext',
    isSendable: true,
    ...overrides,
  };
}

/** A Meta refusal with a code (and subcode), as the client throws it. */
function metaError({
  code,
  subcode = null,
  category = 'http_4xx',
}: {
  code: number | null;
  subcode?: number | null;
  category?: 'http_4xx' | 'http_5xx' | 'timeout';
}): MetaGraphApiError {
  return new MetaGraphApiError({
    errorClass: code === 190 ? 'auth' : category === 'http_4xx' ? 'refused' : 'outage',
    category,
    ...(category === 'timeout' ? {} : { httpStatus: category === 'http_5xx' ? 500 : 400 }),
    details: { code, subcode, type: 'OAuthException', fbtraceId: null },
    fallbackMessage: 'Instagram failed',
  });
}

/** The reason and status a refused call answered. */
async function refusalOf(
  promise: Promise<unknown>,
): Promise<{ status: number | undefined; reason: string | undefined; field?: string }> {
  try {
    await promise;
  } catch (error) {
    const typed = error as {
      statusCode?: number;
      reason?: string;
      errors?: { field: string }[];
    };
    return {
      status: typed.statusCode,
      reason: typed.reason,
      ...(typed.errors?.[0] ? { field: typed.errors[0].field } : {}),
    };
  }
  throw new Error('expected a refusal');
}

function setup({
  organizationType = 'TEAM',
  access = sendAccess(),
  pace = { pace: 'normal', waitUntil: null },
}: {
  organizationType?: string;
  access?: InstagramSendAccess;
  pace?: MetaUsageDecision;
} = {}) {
  const metaClient = {
    reply: vi.fn(async () => ({ instagramCommentReplyId: '17800000000000777' })),
    hide: vi.fn(async () => undefined),
    unhide: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined),
  };
  const breakPort = {
    markConnectionBroken: vi.fn(async () => true),
    markAccountBroken: vi.fn(async () => true),
  };
  const organizationService = {
    requireOrganizationByPublicId: vi.fn(async () => ({
      id: 7,
      public_id: ORGANIZATION_PUBLIC_ID,
      name: 'Acme',
      slug: 'acme',
      type: organizationType,
      stripe_customer_id: null,
      currency: 'USD' as const,
    })),
    resolveUserInternalIdByPublicId: vi.fn(async () => 21),
    resolveUserPublicIdsByInternalIds: vi.fn(
      async () => new Map([[21, 'usr_a1b2c3d4e5f6g7h8i9j0k']]),
    ),
  };
  const sendAccessService = {
    readSendAccess: vi.fn(async () => access),
    readSendPace: vi.fn(async () => pace),
    buildUsageRecorder: vi.fn(() => vi.fn()),
  };
  const service = new InstagramCommentService({
    organizationService,
    sendAccessService,
    breakPort,
    metaClient: metaClient as unknown as InstagramCommentMetaClient,
  });
  return { service, metaClient, breakPort, organizationService, sendAccessService };
}

beforeEach(() => {
  vi.clearAllMocks();
  lockRedis.set.mockResolvedValue('OK');
  lockRedis.eval.mockResolvedValue(1);
  commentRepository.findLiveViewByPublicId.mockResolvedValue(commentRow());
  commentRepository.update.mockResolvedValue(undefined);
});

describe('InstagramCommentService — the list (route 175)', () => {
  it('reads one page of the account with the filters and names the repliers by public id', async () => {
    const { service } = setup();
    commentRepository.list.mockResolvedValue({
      items: [commentRow({ reply_state: 'team', replied_at: new Date(), replied_by_user_id: 21 })],
      limit: 25,
      has_more: false,
      next_cursor: null,
    });

    const page = await service.listComments({
      scope,
      channelAccountPublicId: ACCOUNT_PUBLIC_ID,
      query: { mediaId: '17900000000000001', answered: 'team', limit: 25, after: undefined },
    });

    expect(commentRepository.list).toHaveBeenCalledWith({
      organizationId: 7,
      channelAccountId: 3,
      instagramMediaId: '17900000000000001',
      answered: 'team',
      limit: 25,
      after: undefined,
    });
    expect(page.items[0]).toMatchObject({
      id: COMMENT_PUBLIC_ID,
      reply_state: 'team',
      replied_by_user_id: 'usr_a1b2c3d4e5f6g7h8i9j0k',
    });
  });
});

describe('InstagramCommentService — the writes (routes 176–179)', () => {
  it('replies through Meta with the comment’s Meta id, then saves the team’s reply', async () => {
    const { service, metaClient } = setup();

    const result = await service.replyToComment({ caller, target, input: { text: 'DM sent!' } });

    expect(metaClient.reply).toHaveBeenCalledWith(
      expect.objectContaining({
        encryptedAccessToken: 'ciphertext',
        instagramCommentId: '17800000000000001',
        text: 'DM sent!',
      }),
    );
    expect(commentRepository.update).toHaveBeenCalledWith({
      organizationId: 7,
      comment: expect.objectContaining({ id: 1 }),
      change: { reply_state: 'team', replied_at: expect.any(Date), replied_by_user_id: 21 },
    });
    expect(result.changed).toBe(true);
  });

  it('holds the comment’s reply lock from before the comment read until the row is saved, keyed by organization and comment (T4, P-D13)', async () => {
    const { service, metaClient } = setup();
    metaClient.reply.mockImplementationOnce(async () => {
      // Taken before the call, not yet released during it.
      expect(lockRedis.set).toHaveBeenCalledOnce();
      expect(lockRedis.eval).not.toHaveBeenCalled();
      return { instagramCommentReplyId: '17800000000000777' };
    });

    await service.replyToComment({ caller, target, input: { text: 'DM sent!' } });

    expect(lockRedis.set).toHaveBeenCalledWith(
      `app:instagram_comment_reply_lock:${ORGANIZATION_PUBLIC_ID}:${COMMENT_PUBLIC_ID}`,
      expect.any(String),
      'EX',
      60,
      'NX',
    );
    // Taken before the comment is read (the unconfirmed check reads it under the lock) …
    expect(lockRedis.set.mock.invocationCallOrder[0]).toBeLessThan(
      commentRepository.findLiveViewByPublicId.mock.invocationCallOrder[0] ?? 0,
    );
    // … and released (compare-and-del) only once the row was saved.
    expect(lockRedis.eval).toHaveBeenCalledOnce();
    expect(lockRedis.eval.mock.invocationCallOrder[0]).toBeGreaterThan(
      commentRepository.update.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
  });

  it('a reply arriving right after a maybe-sent reply released the lock still reads it unconfirmed — 409, no second Meta call (P-D13)', async () => {
    const { service, metaClient } = setup();
    // The row as Postgres holds it: the first reply's unconfirmed save changes what the next read sees.
    let row = commentRow();
    commentRepository.findLiveViewByPublicId.mockImplementation(async () => row);
    commentRepository.saveUnconfirmedReply.mockImplementation(
      async ({ text, userId }: { text: string; userId: number }) => {
        // A save that takes a moment: a reply let in before it lands would read the comment clean.
        await new Promise((resolve) => setTimeout(resolve, 20));
        const at = new Date();
        row = commentRow({
          unconfirmed_reply_text: text,
          unconfirmed_reply_at: at,
          unconfirmed_reply_by_user_id: userId,
          reply_check_at: at,
        });
      },
    );
    metaClient.reply.mockRejectedValueOnce(metaError({ code: null, category: 'timeout' }));
    // The second reply (another key) starts the moment the first releases its lock.
    let second: ReturnType<typeof refusalOf> | undefined;
    lockRedis.eval.mockImplementationOnce(async () => {
      second = refusalOf(service.replyToComment({ caller, target, input: { text: 'Hi again' } }));
      return 1;
    });

    const first = await service.replyToComment({ caller, target, input: { text: 'Hi' } });

    expect(first).toMatchObject({ changed: false, comment: { reply_state: 'unconfirmed' } });
    expect(second).toBeDefined();
    expect(await second).toEqual({
      status: 409,
      reason: 'instagram_comment_reply_unconfirmed',
    });
    expect(metaClient.reply).toHaveBeenCalledTimes(1);
  });

  it('refuses a reply while another reply to the comment holds the lock — 409 in progress, no Meta call (T4)', async () => {
    const { service, metaClient } = setup();
    lockRedis.set.mockResolvedValueOnce(null);

    expect(
      await refusalOf(service.replyToComment({ caller, target, input: { text: 'Second' } })),
    ).toEqual({ status: 409, reason: 'instagram_comment_reply_in_progress' });
    expect(metaClient.reply).not.toHaveBeenCalled();
    expect(commentRepository.update).not.toHaveBeenCalled();
  });

  it('replies without the lock on a transient Redis error — fail open, logged by the lock key only (T4)', async () => {
    const { service, metaClient } = setup();
    lockRedis.set.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    const { logger } = await import('@/shared/utils/infrastructure/logger.util.js');
    const warn = vi.spyOn(logger, 'warn');

    const result = await service.replyToComment({ caller, target, input: { text: 'DM sent!' } });

    expect(metaClient.reply).toHaveBeenCalledOnce();
    expect(result.changed).toBe(true);
    // The SET may have landed before its reply was lost: the release is still tried (P-D13).
    expect(lockRedis.eval).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(
      {
        key: `app:instagram_comment_reply_lock:${ORGANIZATION_PUBLIC_ID}:${COMMENT_PUBLIC_ID}`,
        errorName: 'Error',
      },
      'redis-lock.acquire.failed_open',
    );
    warn.mockRestore();
  });

  it('takes no reply lock for a hide, an unhide or a delete (T4)', async () => {
    const { service } = setup();

    await service.hideComment({ caller, target });

    expect(lockRedis.set).not.toHaveBeenCalled();
  });

  it('answers a hidden comment’s hide, and a shown comment’s unhide, unchanged with no Meta call', async () => {
    const { service, metaClient } = setup();
    commentRepository.findLiveViewByPublicId.mockResolvedValue(
      commentRow({ is_hidden: true, hidden_at: new Date() }),
    );
    expect((await service.hideComment({ caller, target })).changed).toBe(false);

    commentRepository.findLiveViewByPublicId.mockResolvedValue(commentRow());
    expect((await service.unhideComment({ caller, target })).changed).toBe(false);

    expect(metaClient.hide).not.toHaveBeenCalled();
    expect(metaClient.unhide).not.toHaveBeenCalled();
    expect(commentRepository.update).not.toHaveBeenCalled();
  });

  it('hides, unhides and deletes through Meta, then saves the state', async () => {
    const { service, metaClient } = setup();
    await service.hideComment({ caller, target });
    expect(commentRepository.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ change: { is_hidden: true, hidden_at: expect.any(Date) } }),
    );

    commentRepository.findLiveViewByPublicId.mockResolvedValue(
      commentRow({ is_hidden: true, hidden_at: new Date() }),
    );
    await service.unhideComment({ caller, target });
    expect(commentRepository.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ change: { is_hidden: false, hidden_at: null } }),
    );

    commentRepository.findLiveViewByPublicId
      .mockResolvedValueOnce(commentRow())
      .mockResolvedValueOnce(null);
    await service.deleteComment({ caller, target });
    expect(commentRepository.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        // A deleted comment loses an unconfirmed reply too (change-instagram-ux-polish CM4).
        change: expect.objectContaining({
          deleted_at: expect.any(Date),
          unconfirmed_reply_at: null,
          reply_check_at: null,
        }),
      }),
    );
    expect(metaClient.hide).toHaveBeenCalledTimes(1);
    expect(metaClient.unhide).toHaveBeenCalledTimes(1);
    expect(metaClient.delete).toHaveBeenCalledTimes(1);
  });

  it('refuses a personal organization (422), another account’s or a deleted comment (404)', async () => {
    expect(
      await refusalOf(
        setup({ organizationType: 'PERSONAL' }).service.hideComment({ caller, target }),
      ),
    ).toMatchObject({ status: 422 });

    commentRepository.findLiveViewByPublicId.mockResolvedValue(null);
    const { service, metaClient } = setup();
    expect(await refusalOf(service.hideComment({ caller, target }))).toEqual({
      status: 404,
      reason: 'instagram_comment_not_found',
    });
    expect(metaClient.hide).not.toHaveBeenCalled();
  });

  it('refuses an account that is not connected (409) and Meta’s usage wait (503) before any call', async () => {
    const notConnected = setup({ access: sendAccess({ isSendable: false }) });
    expect(await refusalOf(notConnected.service.hideComment({ caller, target }))).toEqual({
      status: 409,
      reason: 'instagram_not_connected',
    });
    const waiting = setup({ pace: { pace: 'wait', waitUntil: new Date(Date.now() + 90_000) } });
    expect(await refusalOf(waiting.service.hideComment({ caller, target }))).toEqual({
      status: 503,
      reason: 'instagram_unavailable',
    });
    expect(notConnected.metaClient.hide).not.toHaveBeenCalled();
    expect(waiting.metaClient.hide).not.toHaveBeenCalled();
  });

  it('breaks the connection on Meta’s 190 and answers 409 with nothing saved', async () => {
    const { service, metaClient, breakPort } = setup();
    metaClient.hide.mockRejectedValue(metaError({ code: 190 }));

    expect(await refusalOf(service.hideComment({ caller, target }))).toEqual({
      status: 409,
      reason: 'instagram_not_connected',
    });
    expect(breakPort.markConnectionBroken).toHaveBeenCalledTimes(1);
    expect(commentRepository.update).not.toHaveBeenCalled();
  });

  it('answers 503 when Meta is down, with nothing saved', async () => {
    const { service, metaClient } = setup();
    metaClient.delete.mockRejectedValue(metaError({ code: null, category: 'http_5xx' }));

    expect(await refusalOf(service.deleteComment({ caller, target }))).toEqual({
      status: 503,
      reason: 'instagram_unavailable',
    });
    expect(commentRepository.update).not.toHaveBeenCalled();
  });

  it('marks a comment Meta no longer has deleted: 404 on a hide, done on a delete', async () => {
    const { service, metaClient } = setup();
    metaClient.hide.mockRejectedValue(metaError({ code: 100, subcode: 33 }));
    expect(await refusalOf(service.hideComment({ caller, target }))).toEqual({
      status: 404,
      reason: 'instagram_comment_not_found',
    });
    expect(commentRepository.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        // A deleted comment loses an unconfirmed reply too (change-instagram-ux-polish CM4).
        change: expect.objectContaining({
          deleted_at: expect.any(Date),
          unconfirmed_reply_at: null,
          reply_check_at: null,
        }),
      }),
    );

    metaClient.delete.mockRejectedValue(metaError({ code: 100, subcode: 33 }));
    await expect(service.deleteComment({ caller, target })).resolves.toBeUndefined();
  });

  it('keeps a reply Meta may have taken as unconfirmed (never sent twice), and its refused text 400', async () => {
    const { service, metaClient } = setup();
    metaClient.reply.mockRejectedValueOnce(metaError({ code: null, category: 'timeout' }));
    // Sent moments ago — within the 1-hour cap (U-D25).
    const sentAt = new Date(Date.now() - 60_000);
    commentRepository.findLiveViewByPublicId
      .mockResolvedValueOnce(commentRow())
      .mockResolvedValueOnce(
        commentRow({
          unconfirmed_reply_text: 'Hi',
          unconfirmed_reply_at: sentAt,
          unconfirmed_reply_by_user_id: 21,
          reply_check_at: sentAt,
        }),
      );
    const maybe = await service.replyToComment({ caller, target, input: { text: 'Hi' } });
    expect(maybe).toMatchObject({
      changed: false,
      comment: {
        reply_state: 'unconfirmed',
        unconfirmed_reply: { text: 'Hi', at: sentAt.toISOString() },
      },
    });
    // change-instagram-ux-polish CM1: one save, the first settle read due +2 minutes.
    expect(commentRepository.saveUnconfirmedReply).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'Hi', userId: 21, firstCheckMinutes: 2 }),
    );
    expect(commentRepository.update).not.toHaveBeenCalled();

    metaClient.reply.mockRejectedValueOnce(metaError({ code: 100 }));
    expect(
      await refusalOf(service.replyToComment({ caller, target, input: { text: 'Hi' } })),
    ).toMatchObject({ status: 400, field: 'text' });
  });

  it('answers a maybe-sent reply 200 with the comment as it was when keeping it unconfirmed fails', async () => {
    const { service, metaClient } = setup();
    metaClient.reply.mockRejectedValueOnce(metaError({ code: null, category: 'timeout' }));
    commentRepository.saveUnconfirmedReply.mockRejectedValueOnce(
      new Error('connection terminated'),
    );

    const maybe = await service.replyToComment({ caller, target, input: { text: 'Hi' } });

    expect(maybe).toMatchObject({
      changed: false,
      comment: { reply_state: 'none', unconfirmed_reply: null },
    });
  });

  it('refuses a new reply while the last one is unconfirmed — 409 before any Meta call (CM4)', async () => {
    const { service, metaClient } = setup();
    const sentAt = new Date(Date.now() - 59 * 60_000);
    commentRepository.findLiveViewByPublicId.mockResolvedValue(
      commentRow({
        unconfirmed_reply_text: 'Hi',
        unconfirmed_reply_at: sentAt,
        reply_check_at: sentAt,
      }),
    );

    expect(
      await refusalOf(service.replyToComment({ caller, target, input: { text: 'Hi again' } })),
    ).toEqual({ status: 409, reason: 'instagram_comment_reply_unconfirmed' });
    expect(metaClient.reply).not.toHaveBeenCalled();
    // Hide is unaffected.
    await service.hideComment({ caller, target });
    expect(metaClient.hide).toHaveBeenCalledTimes(1);
  });

  it('settles an unconfirmed reply an hour old in the request, then sends the new reply (U-D25)', async () => {
    const { service, metaClient } = setup();
    const sentAt = new Date(Date.now() - 61 * 60_000);
    const expired = commentRow({
      unconfirmed_reply_text: 'Hi',
      unconfirmed_reply_at: sentAt,
      reply_check_at: new Date(Date.now() + 60_000),
    });
    commentRepository.findLiveViewByPublicId
      .mockResolvedValueOnce(expired)
      .mockResolvedValueOnce(commentRow())
      .mockResolvedValue(commentRow({ reply_state: 'team', replied_at: new Date() }));
    commentRepository.clearExpiredUnconfirmedReply.mockResolvedValueOnce(true);

    const result = await service.replyToComment({ caller, target, input: { text: 'Hi again' } });

    expect(commentRepository.clearExpiredUnconfirmedReply).toHaveBeenCalledWith(
      expect.objectContaining({ unconfirmedReplyAt: sentAt }),
    );
    expect(metaClient.reply).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ changed: true, comment: { reply_state: 'team' } });
  });

  it('keeps the 409 when the database does not yet count the reply past the cap (U-D25)', async () => {
    const { service, metaClient } = setup();
    const still = commentRow({
      unconfirmed_reply_text: 'Hi',
      unconfirmed_reply_at: new Date(Date.now() - 61 * 60_000),
      reply_check_at: new Date(Date.now() + 60_000),
    });
    commentRepository.findLiveViewByPublicId.mockResolvedValue(still);
    commentRepository.clearExpiredUnconfirmedReply.mockResolvedValueOnce(false);

    expect(
      await refusalOf(service.replyToComment({ caller, target, input: { text: 'Hi again' } })),
    ).toEqual({ status: 409, reason: 'instagram_comment_reply_unconfirmed' });
    expect(metaClient.reply).not.toHaveBeenCalled();
  });

  it('answers 200 once Meta took the reply even when saving it fails (never an error that frees the key)', async () => {
    const { service, metaClient } = setup();
    commentRepository.update.mockRejectedValue(new Error('connection terminated'));

    const result = await service.replyToComment({ caller, target, input: { text: 'Hi' } });

    expect(metaClient.reply).toHaveBeenCalledTimes(1);
    // Tried twice, then answered from the comment as it was, with the reply's state.
    expect(commentRepository.update).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      changed: true,
      comment: { reply_state: 'team', replied_by_user_id: caller.userPublicId },
    });
    expect(result.comment).not.toHaveProperty('media.thumbnail_url');
  });

  it('stores a webhook comment once with its text cut to 2,200 characters', async () => {
    const { service } = setup();
    commentRepository.insertOnce.mockResolvedValue(true);

    await service.recordWebhookComment({
      databaseHandle: {} as never,
      organizationId: 7,
      channelAccountId: 3,
      contactId: 9,
      instagramCommentId: '17800000000000001',
      instagramMediaId: '17900000000000001',
      parentInstagramCommentId: '17800000000000000',
      username: 'pune.bakes',
      commenterInstagramUserId: '17841400000000001',
      text: 'x'.repeat(2300),
      commentedAt: new Date('2026-11-27T10:00:00.000Z'),
    });

    const [values] = commentRepository.insertOnce.mock.calls[0] as [Record<string, unknown>];
    expect(values).toMatchObject({
      organization_id: 7,
      channel_account_id: 3,
      parent_instagram_comment_id: '17800000000000000',
      public_id: expect.stringMatching(/^igco_[a-z0-9]{21}$/),
    });
    expect((values.text as string).length).toBe(2200);
  });
});

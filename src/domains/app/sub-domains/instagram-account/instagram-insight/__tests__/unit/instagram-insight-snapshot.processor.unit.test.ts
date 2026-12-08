import { describe, expect, it, vi } from 'vitest';

// The unit of work runs its callback in memory with a fake handle — no database.
vi.mock('@/infrastructure/database/contexts/database-context.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/infrastructure/database/contexts/database-context.js')>();
  return {
    ...actual,
    withAppDatabaseContext: ({ callback }: { callback: (handle: unknown) => Promise<unknown> }) =>
      callback({}),
  };
});

// The sweep's account read: a fake listing of connected accounts, no maintenance context.
const sweepListing = vi.hoisted(() => ({ listConnectedForInsightSnapshotSweep: vi.fn() }));
vi.mock(
  '@/infrastructure/queue/worker-runtime/worker-processor.util.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('@/infrastructure/queue/worker-runtime/worker-processor.util.js')
      >();
    return {
      ...actual,
      runGlobalRetentionWorkerJob: (callback: (handle: unknown) => Promise<unknown>) =>
        callback({}),
    };
  },
);
vi.mock(
  '@/domains/app/sub-domains/instagram-account/instagram-account.repository.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('@/domains/app/sub-domains/instagram-account/instagram-account.repository.js')
      >();
    return { ...actual, createRetentionInstagramAccountRepository: () => sweepListing };
  },
);

import { env } from '@/shared/config/env.config.js';
import {
  INSTAGRAM_INSIGHT_CATCH_UP_DAYS,
  INSTAGRAM_INSIGHT_CATCH_UP_USAGE_STOP_PERCENT,
  INSTAGRAM_INSIGHT_SNAPSHOT_PRIORITY,
} from '@/domains/app/sub-domains/instagram-account/instagram-insight/workers/instagram-insight-snapshot.constants.js';
import { MetaGraphApiError } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import { NotFoundError } from '@/shared/errors/index.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';

/** A Meta error of one class and code, as the client throws it. */
function metaError(errorClass: 'auth' | 'refused' | 'outage', code: number | null = null) {
  return new MetaGraphApiError({
    errorClass,
    category: 'unknown',
    httpStatus: 400,
    details: { code, subcode: null, type: null, fbtraceId: null },
    fallbackMessage: 'Instagram error',
  });
}
import {
  chooseInstagramInsightSnapshotMedia,
  type InstagramInsightSnapshotReaders,
  type InstagramInsightSnapshotServices,
  runInstagramInsightSnapshotSweepJob,
  takeInstagramInsightSnapshot,
} from '@/domains/app/sub-domains/instagram-account/instagram-insight/workers/instagram-insight-snapshot.processor.js';

const NOW = new Date('2026-11-29T01:00:00.000Z');
const access = {
  channelAccount: { organizationId: 41, channelAccountId: 7 },
  channelAccountPublicId: 'cha_aaaaaaaaaaaaaaaaaaaaa',
  channelConnection: { organizationId: 41, channelConnectionId: 3 },
  channelConnectionPublicId: 'chc_aaaaaaaaaaaaaaaaaaaaa',
  clientBusinessId: null,
  instagramUserId: '17841400000000001',
  encryptedAccessToken: 'encrypted',
  isSendable: true,
};

/** One missed day of the catch-up, as the insight service lists it (IS5). */
function missedDay(snapshotDate: string, sinceSeconds: number) {
  return { snapshotDate, sinceSeconds, untilSeconds: sinceSeconds + 86_400 };
}

function buildServices({
  isAllowed = true,
  isTaken = false,
  pace = 'normal',
  missedDays = [],
  usagePercent = 0,
}: {
  isAllowed?: boolean;
  isTaken?: boolean;
  pace?: 'normal' | 'wait';
  missedDays?: ReturnType<typeof missedDay>[];
  usagePercent?: number;
} = {}) {
  const recordSnapshot = vi.fn().mockResolvedValue({});
  const services = {
    instagramSendAccessService: {
      readSendAccess: vi.fn().mockResolvedValue(access),
      readSendPace: vi.fn().mockResolvedValue({ pace, waitUntil: null }),
      readUsagePercent: vi.fn().mockResolvedValue(usagePercent),
      buildUsageRecorder: vi.fn().mockReturnValue(undefined),
    },
    channelAccountService: {
      canChannelAccountUseFeature: vi
        .fn()
        .mockResolvedValue(
          isAllowed ? { isAllowed: true } : { isAllowed: false, reason: 'permission_not_granted' },
        ),
      recordFeaturePermissionRefused: vi.fn().mockResolvedValue(true),
      markAccountBroken: vi.fn().mockResolvedValue(undefined),
    },
    instagramInsightService: {
      readSnapshotDay: vi.fn().mockResolvedValue({
        today: '2026-11-29',
        timeZone: 'UTC',
        yesterday: '2026-11-28',
        yesterdayStartSeconds: 1795737600,
        todayStartSeconds: 1795824000,
      }),
      hasAccountSnapshot: vi.fn().mockResolvedValue(isTaken),
      recordSnapshot,
      listAccountMissedDays: vi.fn().mockResolvedValue(missedDays),
    },
    instagramMediaService: { upsertFromInstagram: vi.fn().mockResolvedValue(null) },
    automationService: {
      listLiveCommentAutomations: vi
        .fn()
        .mockResolvedValue([{ target_instagram_media_id: '17900000000000009' }]),
    },
  };
  return { services: services as unknown as InstagramInsightSnapshotServices, raw: services };
}

function buildReaders(overrides: Partial<InstagramInsightSnapshotReaders> = {}) {
  return {
    listMedia: vi.fn().mockResolvedValue({
      items: [
        { id: '17900000000000001', timestamp: '2026-11-20T10:00:00+0000' },
        { id: '17900000000000002', timestamp: '2026-09-01T10:00:00+0000' },
      ],
      nextCursor: null,
    }),
    readMediaInsights: vi.fn().mockResolvedValue({ reach: 50 }),
    readAccountInsights: vi.fn().mockResolvedValue({ reach: 1200 }),
    readAccountDemographics: vi.fn().mockResolvedValue(null),
    ...overrides,
  } as unknown as InstagramInsightSnapshotReaders;
}

function take({
  services,
  readers,
}: {
  services: InstagramInsightSnapshotServices;
  readers: InstagramInsightSnapshotReaders;
}) {
  return takeInstagramInsightSnapshot({
    organizationPublicId: 'org_aaaaaaaaaaaaaaaaaaaaa',
    channelAccountPublicId: access.channelAccountPublicId,
    requestId: 'job-1',
    runInDatabaseSlot: (callback) => callback(),
    services,
    readers,
    now: NOW,
  });
}

describe('the daily insight snapshot (WC-1)', () => {
  it("stores the recent and automated posts, then the account's row last, for the ended day", async () => {
    const { services, raw } = buildServices();
    const readers = buildReaders();

    const result = await take({ services, readers });

    expect(result).toEqual({
      outcome: 'taken',
      snapshotDate: '2026-11-28',
      mediaCount: 2,
      filledDayCount: 0,
    });
    expect(readers.readAccountInsights).toHaveBeenCalledWith(
      expect.objectContaining({ since: 1795737600, until: 1795824000 }),
    );
    // The audience over Meta's documented window, the snapshot's 30 days (fix-instagram-automation-test-run R21, D26).
    expect(readers.readAccountDemographics).toHaveBeenCalledWith(
      expect.objectContaining({
        breakdowns: ['age', 'gender', 'country', 'city'],
        timeframe: 'last_30_days',
      }),
    );
    const written = raw.instagramInsightService.recordSnapshot.mock.calls.map(([call]) => [
      call.snapshot.subject,
      call.snapshot.instagramMediaId,
      call.snapshot.snapshotDate,
    ]);
    expect(written).toEqual([
      ['media', '17900000000000001', '2026-11-28'],
      ['media', '17900000000000009', '2026-11-28'],
      ['account', null, '2026-11-28'],
    ]);
    // Only the recent post is kept as a stored post (the September one is out of the 30 days).
    expect(raw.instagramMediaService.upsertFromInstagram).toHaveBeenCalledTimes(1);
  });

  it('makes no Meta call without the permission, for a day already taken, or when Meta says wait', async () => {
    for (const [options, reason] of [
      [{ isAllowed: false }, 'permission_not_granted'],
      [{ isTaken: true }, 'already_taken'],
      [{ pace: 'wait' as const }, 'usage_wait'],
    ] as const) {
      const { services } = buildServices(options);
      const readers = buildReaders();

      expect(await take({ services, readers })).toEqual({ outcome: 'skipped', reason });
      expect(readers.listMedia).not.toHaveBeenCalled();
    }
  });

  it('stores nothing when Meta is down — the next hour tries again (IN2)', async () => {
    const { services, raw } = buildServices();
    const readers = buildReaders({
      readAccountInsights: vi.fn().mockRejectedValue(
        new MetaGraphApiError({
          errorClass: 'outage',
          category: 'unknown',
          httpStatus: 503,
          fallbackMessage: 'Instagram is down',
        }),
      ),
    });

    expect(await take({ services, readers })).toEqual({ outcome: 'unavailable' });
    expect(raw.instagramInsightService.recordSnapshot).not.toHaveBeenCalled();
  });

  it('stops at the first permission refusal (not 190), records it on the account and skips — no dead letter, no further reads (IS1)', async () => {
    const { services, raw } = buildServices();
    const readers = buildReaders({
      readMediaInsights: vi.fn().mockRejectedValue(metaError('auth', 10)),
    });

    expect(await take({ services, readers })).toEqual({
      outcome: 'skipped',
      reason: 'permission_not_granted',
    });
    expect(readers.readMediaInsights).toHaveBeenCalledTimes(1);
    expect(readers.readAccountInsights).toHaveBeenCalledTimes(1);
    expect(raw.channelAccountService.recordFeaturePermissionRefused).toHaveBeenCalledTimes(1);
    expect(raw.channelAccountService.recordFeaturePermissionRefused).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: 41, channelAccountId: 7, feature: 'insights' }),
    );
    expect(raw.channelAccountService.markAccountBroken).not.toHaveBeenCalled();
    expect(raw.instagramInsightService.recordSnapshot).not.toHaveBeenCalled();
  });

  it("records the refusal when Meta refuses the account's own read, before any post read (IS1)", async () => {
    const { services, raw } = buildServices();
    const readers = buildReaders({
      readAccountInsights: vi.fn().mockRejectedValue(metaError('auth', 10)),
    });

    expect(await take({ services, readers })).toEqual({
      outcome: 'skipped',
      reason: 'permission_not_granted',
    });
    expect(readers.listMedia).not.toHaveBeenCalled();
    expect(raw.channelAccountService.recordFeaturePermissionRefused).toHaveBeenCalledTimes(1);
    expect(raw.channelAccountService.markAccountBroken).not.toHaveBeenCalled();
  });

  it('breaks the account on code 190 and records no refusal (AC-2.4)', async () => {
    const { services, raw } = buildServices();
    const readers = buildReaders({
      readAccountInsights: vi.fn().mockRejectedValue(metaError('auth', 190)),
    });

    expect(await take({ services, readers })).toEqual({ outcome: 'broken' });
    expect(raw.channelAccountService.markAccountBroken).toHaveBeenCalledWith(
      expect.objectContaining({ channelAccountId: 7, stopReason: 'login_expired' }),
    );
    expect(raw.channelAccountService.recordFeaturePermissionRefused).not.toHaveBeenCalled();
    expect(raw.instagramInsightService.recordSnapshot).not.toHaveBeenCalled();
  });

  it("answers refused, logged, when Meta refuses the account's own read — before any post read, never a throw", async () => {
    const { services, raw } = buildServices();
    const readers = buildReaders({
      readAccountInsights: vi.fn().mockRejectedValue(metaError('refused', 100)),
    });

    expect(await take({ services, readers })).toEqual({ outcome: 'refused' });
    expect(readers.listMedia).not.toHaveBeenCalled();
    expect(readers.readMediaInsights).not.toHaveBeenCalled();
    expect(raw.instagramInsightService.recordSnapshot).not.toHaveBeenCalled();
  });

  it("rethrows an error that is not Meta's (a token that cannot be decrypted) instead of calling it unavailable", async () => {
    const { services } = buildServices();
    const readers = buildReaders({
      listMedia: vi.fn().mockRejectedValue(new Error('decrypt failed')),
    });

    await expect(take({ services, readers })).rejects.toThrow('decrypt failed');
  });

  it('skips a revoked or foreign account (404) but lets a database error through', async () => {
    const { services, raw } = buildServices();
    raw.instagramSendAccessService.readSendAccess.mockRejectedValueOnce(
      new NotFoundError('channel_account_not_found'),
    );
    expect(await take({ services, readers: buildReaders() })).toEqual({
      outcome: 'skipped',
      reason: 'not_connected',
    });
    raw.instagramSendAccessService.readSendAccess.mockRejectedValueOnce(
      new Error('connection lost'),
    );
    await expect(take({ services, readers: buildReaders() })).rejects.toThrow('connection lost');
  });

  it("stops with usage_wait when Meta's usage turns wait between post reads", async () => {
    const { services, raw } = buildServices();
    raw.automationService.listLiveCommentAutomations.mockResolvedValue(
      Array.from({ length: 12 }, (_, index) => ({
        target_instagram_media_id: `1790000000000010${String(index).padStart(2, '0')}`,
      })),
    );
    // The first read (before any call) says normal; the look after ten posts says wait.
    raw.instagramSendAccessService.readSendPace
      .mockResolvedValueOnce({ pace: 'normal', waitUntil: null })
      .mockResolvedValueOnce({ pace: 'wait', waitUntil: null });
    const readers = buildReaders();

    expect(await take({ services, readers })).toEqual({ outcome: 'skipped', reason: 'usage_wait' });
    expect(readers.readMediaInsights).toHaveBeenCalledTimes(10);
    expect(raw.instagramInsightService.recordSnapshot).not.toHaveBeenCalled();
  });

  it("fills the account's missed days after the day's rows, oldest first, the account's numbers alone; an empty answer stores nothing (IS5, AC-3.1, AC-3.2)", async () => {
    const { services, raw } = buildServices({
      missedDays: [
        missedDay('2026-11-24', 1795392000),
        missedDay('2026-11-25', 1795478400),
        missedDay('2026-11-26', 1795564800),
      ],
    });
    const readAccountInsights = vi
      .fn()
      .mockResolvedValueOnce({ reach: 1200 })
      .mockResolvedValueOnce({ reach: 300 })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ reach: 500 });
    const readers = buildReaders({ readAccountInsights });

    const result = await take({ services, readers });

    expect(result).toMatchObject({ outcome: 'taken', filledDayCount: 2 });
    expect(raw.instagramInsightService.listAccountMissedDays).toHaveBeenCalledWith(
      expect.objectContaining({
        channelAccount: access.channelAccount,
        windowDays: INSTAGRAM_INSIGHT_CATCH_UP_DAYS,
      }),
    );
    expect(
      readAccountInsights.mock.calls.slice(1).map(([call]) => [call.since, call.until]),
    ).toEqual([
      [1795392000, 1795478400],
      [1795478400, 1795564800],
      [1795564800, 1795651200],
    ]);
    // No posts and no audience for a past day: one listing, one audience read — the day's own.
    expect(readers.listMedia).toHaveBeenCalledTimes(1);
    expect(readers.readAccountDemographics).toHaveBeenCalledTimes(1);
    const filled = raw.instagramInsightService.recordSnapshot.mock.calls
      .map(([call]) => call.snapshot)
      .filter((snapshot) => snapshot.snapshotDate !== '2026-11-28');
    expect(filled).toEqual([
      expect.objectContaining({
        subject: 'account',
        instagramMediaId: null,
        snapshotDate: '2026-11-24',
        metrics: { reach: 300 },
        demographics: null,
      }),
      expect.objectContaining({ snapshotDate: '2026-11-26', metrics: { reach: 500 } }),
    ]);
  });

  it('stops the catch-up at 80 % Meta usage before the next read (K5, AC-3.3)', async () => {
    const { services, raw } = buildServices({
      missedDays: [missedDay('2026-11-25', 1795478400), missedDay('2026-11-26', 1795564800)],
    });
    raw.instagramSendAccessService.readUsagePercent
      .mockResolvedValueOnce(40)
      .mockResolvedValueOnce(INSTAGRAM_INSIGHT_CATCH_UP_USAGE_STOP_PERCENT);
    const readers = buildReaders();

    expect(await take({ services, readers })).toMatchObject({
      outcome: 'taken',
      filledDayCount: 1,
    });
    // The day's own read and the first missed day only.
    expect(readers.readAccountInsights).toHaveBeenCalledTimes(2);
  });

  it('makes no catch-up read without a missed day (before the first snapshot, or none missing)', async () => {
    const { services, raw } = buildServices();
    const readers = buildReaders();

    await take({ services, readers });

    expect(readers.readAccountInsights).toHaveBeenCalledTimes(1);
    expect(raw.instagramSendAccessService.readUsagePercent).not.toHaveBeenCalled();
  });

  it("ends the catch-up on Meta's refusal (recorded), a 190 (broken) or an outage — the day's rows kept", async () => {
    for (const [failure, expectRecorded, expectBroken] of [
      [metaError('auth', 10), true, false],
      [metaError('auth', 190), false, true],
      [metaError('outage'), false, false],
    ] as const) {
      const { services, raw } = buildServices({
        missedDays: [missedDay('2026-11-25', 1795478400), missedDay('2026-11-26', 1795564800)],
      });
      const readAccountInsights = vi
        .fn()
        .mockResolvedValueOnce({ reach: 1200 })
        .mockRejectedValueOnce(failure);
      const readers = buildReaders({ readAccountInsights });

      expect(await take({ services, readers })).toMatchObject({
        outcome: 'taken',
        filledDayCount: 0,
      });
      expect(readAccountInsights).toHaveBeenCalledTimes(2);
      expect(raw.channelAccountService.recordFeaturePermissionRefused).toHaveBeenCalledTimes(
        expectRecorded ? 1 : 0,
      );
      expect(raw.channelAccountService.markAccountBroken).toHaveBeenCalledTimes(
        expectBroken ? 1 : 0,
      );
      // The day's three rows stay stored.
      expect(raw.instagramInsightService.recordSnapshot).toHaveBeenCalledTimes(3);
    }
  });

  it('a catch-up failure part-way (a database error) is logged and the task answers taken with the days filled so far', async () => {
    const warn = vi.spyOn(logger, 'warn');
    const { services, raw } = buildServices({
      missedDays: [
        missedDay('2026-11-24', 1795392000),
        missedDay('2026-11-25', 1795478400),
        missedDay('2026-11-26', 1795564800),
      ],
    });
    const storeError = Object.assign(new Error('connection terminated'), { name: 'DatabaseError' });
    // The day's three rows, the first missed day, then the second missed day's store fails.
    raw.instagramInsightService.recordSnapshot
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(storeError);
    const readers = buildReaders();

    expect(await take({ services, readers })).toMatchObject({
      outcome: 'taken',
      filledDayCount: 1,
    });
    // The third missed day is not read.
    expect(readers.readAccountInsights).toHaveBeenCalledTimes(3);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationPublicId: 'org_aaaaaaaaaaaaaaaaaaaaa',
        channelAccountPublicId: access.channelAccountPublicId,
        filledDayCount: 1,
        errorName: 'DatabaseError',
      }),
      'app.instagram_insight.catch_up_failed',
    );
    const [fields] =
      warn.mock.calls.find(([, event]) => event === 'app.instagram_insight.catch_up_failed') ?? [];
    expect(JSON.stringify(fields)).not.toContain('connection terminated');

    // The missed-day listing itself failing: taken, nothing filled.
    const listing = buildServices();
    listing.raw.instagramInsightService.listAccountMissedDays.mockRejectedValueOnce(storeError);
    expect(await take({ services: listing.services, readers: buildReaders() })).toMatchObject({
      outcome: 'taken',
      filledDayCount: 0,
    });
    warn.mockRestore();
  });

  it('chooses the last 30 days of posts plus the automated ones, without repeats', () => {
    const chosen = chooseInstagramInsightSnapshotMedia({
      listed: [
        { id: '17900000000000001', timestamp: '2026-11-20T10:00:00+0000' },
        { id: '17900000000000002' },
      ],
      automatedMediaIds: ['17900000000000001', '17900000000000009'],
      now: NOW,
    });

    expect(chosen.mediaIds).toEqual(['17900000000000001', '17900000000000009']);
    expect(chosen.recent.map((item) => item.id)).toEqual(['17900000000000001']);
  });
});

describe('runInstagramInsightSnapshotSweepJob — the hourly sweep', () => {
  it('lists nothing and adds nothing while this deployment may not send', async () => {
    const isSendingEnabled = env.SENDING_ENABLED;
    const enqueue = vi.fn();
    try {
      env.SENDING_ENABLED = false;
      await expect(runInstagramInsightSnapshotSweepJob({ now: NOW, enqueue })).resolves.toEqual({
        outcome: 'skipped',
        reason: 'sending_disabled',
      });
    } finally {
      env.SENDING_ENABLED = isSendingEnabled;
    }
    expect(enqueue).not.toHaveBeenCalled();
    expect(sweepListing.listConnectedForInsightSnapshotSweep).not.toHaveBeenCalled();
  });

  it('hands every listed account its task of the hour, at the snapshot priority', async () => {
    const isSendingEnabled = env.SENDING_ENABLED;
    sweepListing.listConnectedForInsightSnapshotSweep.mockResolvedValueOnce([
      {
        id: 12,
        organizationPublicId: 'org_aaaaaaaaaaaaaaaaaaaaa',
        instagramAccountPublicId: 'cha_aaaaaaaaaaaaaaaaaaaaa',
      },
    ]);
    const enqueue = vi.fn().mockResolvedValue(undefined);
    try {
      env.SENDING_ENABLED = true;
      await expect(runInstagramInsightSnapshotSweepJob({ now: NOW, enqueue })).resolves.toEqual({
        outcome: 'swept',
        listedCount: 1,
        addedCount: 1,
        capped: false,
      });
    } finally {
      env.SENDING_ENABLED = isSendingEnabled;
    }
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationPublicId: 'org_aaaaaaaaaaaaaaaaaaaaa',
        taskInput: { channelAccountPublicId: 'cha_aaaaaaaaaaaaaaaaaaaaa' },
        priority: INSTAGRAM_INSIGHT_SNAPSHOT_PRIORITY,
      }),
    );
  });
});

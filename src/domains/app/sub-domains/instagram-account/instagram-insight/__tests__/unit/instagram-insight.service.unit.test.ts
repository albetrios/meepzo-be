import { describe, expect, it, vi } from 'vitest';

// The unit of work runs its callback in memory — no database.
vi.mock('@/infrastructure/database/contexts/database-context.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/infrastructure/database/contexts/database-context.js')>();
  return {
    ...actual,
    withAppDatabaseContext: ({ callback }: { callback: () => Promise<unknown> }) => callback(),
  };
});

import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { NotFoundError, ValidationError } from '@/shared/errors/index.js';
import type { InstagramInsightRepository } from '@/domains/app/sub-domains/instagram-account/instagram-insight/instagram-insight.repository.js';
import { InstagramInsightService } from '@/domains/app/sub-domains/instagram-account/instagram-insight/instagram-insight.service.js';
import type { InstagramInsightDmsStartedReader } from '@/domains/app/sub-domains/instagram-account/instagram-insight/instagram-insight.types.js';

const scope = PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: 'org_aaaaaaaaaaaaaaaaaaaaa' });
const CHANNEL_ACCOUNT_PUBLIC_ID = 'cha_aaaaaaaaaaaaaaaaaaaaa';
const channelAccount = { organizationId: 41, channelAccountId: 7 };
const TODAY = '2026-11-29';

/** The repository's reads, each a fake. */
function buildRepository(overrides: Partial<Record<string, ReturnType<typeof vi.fn>>> = {}) {
  return {
    readOrganizationDay: vi.fn().mockResolvedValue({ today: TODAY, timeZone: 'UTC' }),
    listAccountSeries: vi.fn().mockResolvedValue([
      { snapshot_date: '2026-11-27', metrics: { reach: 10 }, demographics: null },
      { snapshot_date: '2026-11-28', metrics: { reach: 12 }, demographics: { age: [] } },
    ]),
    listLatestMediaSnapshots: vi.fn().mockResolvedValue([
      {
        instagram_media_id: '17900000000000001',
        snapshot_date: '2026-11-28',
        metrics: { reach: 50 },
      },
      {
        instagram_media_id: '17900000000000002',
        snapshot_date: '2026-11-28',
        metrics: { reach: 90 },
      },
    ]),
    listStoredMedia: vi.fn().mockResolvedValue([
      {
        instagram_media_id: '17900000000000001',
        permalink: 'https://www.instagram.com/p/A/',
        thumbnail_url: null,
        media_type: 'image',
        published_at: new Date('2026-11-20T10:00:00.000Z'),
      },
    ]),
    listMediaSeries: vi
      .fn()
      .mockResolvedValue([{ snapshot_date: '2026-11-28', metrics: { reach: 50 } }]),
    ...overrides,
  };
}

/** A reader with no post's DMs started — the day counts are empty. */
const NO_DMS_STARTED: InstagramInsightDmsStartedReader = {
  sumDmsStartedByMedia: async () => new Map(),
  listDmsStartedByDay: async () => [],
};

function buildService({
  repository = buildRepository(),
  isAllowed = true,
  dmsStartedReader = NO_DMS_STARTED,
}: {
  repository?: ReturnType<typeof buildRepository>;
  isAllowed?: boolean;
  dmsStartedReader?: InstagramInsightDmsStartedReader;
} = {}) {
  const findAccountHistoryAccess = vi.fn().mockResolvedValue({ channelAccount, isRevoked: false });
  const canChannelAccountUseFeature = vi
    .fn()
    .mockResolvedValue(
      isAllowed ? { isAllowed: true } : { isAllowed: false, reason: 'permission_not_granted' },
    );
  const service = new InstagramInsightService(
    repository as unknown as InstagramInsightRepository,
    { findAccountHistoryAccess },
    { canChannelAccountUseFeature },
    dmsStartedReader,
  );
  return { service, repository, canChannelAccountUseFeature };
}

const input = { scope, channelAccountPublicId: CHANNEL_ACCOUNT_PUBLIC_ID };

describe('InstagramInsightService', () => {
  it('reads the account series of the default 30 days, the newest day as latest (route 185)', async () => {
    const { service, repository, canChannelAccountUseFeature } = buildService();

    const insights = await service.getAccountInsights({
      ...input,
      query: { from: undefined, to: undefined },
    });

    expect(canChannelAccountUseFeature).toHaveBeenCalledWith(
      expect.objectContaining({ feature: 'insights', channelAccountId: 7 }),
    );
    expect(repository.listAccountSeries).toHaveBeenCalledWith({
      ...channelAccount,
      from: '2026-10-31',
      to: TODAY,
    });
    expect(insights).toEqual({
      insights_status: 'available',
      latest: { snapshot_date: '2026-11-28', metrics: { reach: 12 }, demographics: { age: [] } },
      series: [
        { snapshot_date: '2026-11-27', metrics: { reach: 10 } },
        { snapshot_date: '2026-11-28', metrics: { reach: 12 } },
      ],
    });
  });

  it('answers empty data and permission_not_granted without the permission, reading nothing (§ 2.5)', async () => {
    const { service, repository } = buildService({ isAllowed: false });

    const insights = await service.getAccountInsights({
      ...input,
      query: { from: undefined, to: undefined },
    });
    const page = await service.listMediaInsights({
      ...input,
      query: { sort: 'reach', from: undefined, to: undefined, limit: 25, after: undefined },
    });

    expect(insights).toEqual({
      insights_status: 'permission_not_granted',
      latest: null,
      series: [],
    });
    expect(page).toEqual({
      items: [],
      limit: 25,
      has_more: false,
      next_cursor: null,
      insights_status: 'permission_not_granted',
    });
    expect(repository.listAccountSeries).not.toHaveBeenCalled();
    expect(repository.listLatestMediaSnapshots).not.toHaveBeenCalled();
  });

  it('refuses a range into the future or past 13 months (400)', async () => {
    const { service } = buildService();

    await expect(
      service.getAccountInsights({ ...input, query: { from: undefined, to: '2026-11-30' } }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      service.getAccountInsights({ ...input, query: { from: '2025-10-28', to: undefined } }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('ranks the posts by reach, then by DMs started from the day counts (route 186)', async () => {
    const dmsStartedReader: InstagramInsightDmsStartedReader = {
      sumDmsStartedByMedia: vi.fn().mockResolvedValue(
        new Map([
          ['17900000000000001', 4],
          ['17900000000000003', 9],
        ]),
      ),
      listDmsStartedByDay: vi.fn(),
    };
    const { service } = buildService({ dmsStartedReader });
    const query = { from: undefined, to: undefined, limit: 25, after: undefined };

    const byReach = await service.listMediaInsights({
      ...input,
      query: { ...query, sort: 'reach' },
    });
    const byDms = await service.listMediaInsights({
      ...input,
      query: { ...query, sort: 'dms_started' },
    });

    // A post with no snapshot ranks last by reach (rank_value null).
    expect(byReach.items.map((item) => [item.media.id, item.rank_value])).toEqual([
      ['17900000000000002', 90],
      ['17900000000000001', 50],
      ['17900000000000003', null],
    ]);
    expect(byDms.items.map((item) => [item.media.id, item.dms_started])).toEqual([
      ['17900000000000003', 9],
      ['17900000000000001', 4],
      ['17900000000000002', 0],
    ]);
    // The stored post's link and type; a post not stored has empty fields.
    expect(byReach.items[1]?.media).toEqual({
      id: '17900000000000001',
      permalink: 'https://www.instagram.com/p/A/',
      thumbnail_url: null,
      media_type: 'image',
      posted_at: '2026-11-20T10:00:00.000Z',
    });
    expect(byReach.items[0]?.media.permalink).toBeNull();
  });

  it('answers one stored post with its series and DMs started by day (route 187)', async () => {
    const dmsStartedReader: InstagramInsightDmsStartedReader = {
      sumDmsStartedByMedia: vi.fn(),
      listDmsStartedByDay: vi.fn().mockResolvedValue([{ day_date: '2026-11-28', dms_started: 3 }]),
    };
    const { service } = buildService({ dmsStartedReader });

    const detail = await service.getMediaInsight({
      ...input,
      instagramMediaId: '17900000000000001',
      query: { from: undefined, to: undefined },
    });

    expect(detail.series).toEqual([{ snapshot_date: '2026-11-28', metrics: { reach: 50 } }]);
    expect(detail.dms_started_series).toEqual([{ day_date: '2026-11-28', dms_started: 3 }]);
    expect(detail.insights_status).toBe('available');
  });

  it('answers 404 instagram_media_not_found for a post the account has not stored (route 187)', async () => {
    const { service } = buildService({
      repository: buildRepository({ listStoredMedia: vi.fn().mockResolvedValue([]) }),
    });

    const read = service.getMediaInsight({
      ...input,
      instagramMediaId: '17900000000000099',
      query: { from: undefined, to: undefined },
    });

    await expect(read).rejects.toBeInstanceOf(NotFoundError);
    await expect(read).rejects.toMatchObject({ reason: 'instagram_media_not_found' });
  });
});

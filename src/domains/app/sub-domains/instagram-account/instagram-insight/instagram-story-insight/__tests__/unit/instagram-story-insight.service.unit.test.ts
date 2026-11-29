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
import type { InstagramStoryInsightRepository } from '@/domains/app/sub-domains/instagram-account/instagram-insight/instagram-story-insight/instagram-story-insight.repository.js';
import { InstagramStoryInsightService } from '@/domains/app/sub-domains/instagram-account/instagram-insight/instagram-story-insight/instagram-story-insight.service.js';

const scope = PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: 'org_aaaaaaaaaaaaaaaaaaaaa' });
const channelAccount = { organizationId: 41, channelAccountId: 7 };

const STORY_ROW = {
  id: 3,
  public_id: 'igsi_aaaaaaaaaaaaaaaaaaaaa',
  organization_id: 41,
  channel_account_id: 7,
  instagram_story_id: '17900000000000006',
  permalink: null,
  media_type: 'image',
  metrics: { reach: 40, replies: 1 },
  story_posted_at: null,
  received_at: new Date('2026-11-28T09:00:00.000Z'),
  updated_at: new Date('2026-11-28T09:00:00.000Z'),
  cursor_created_at: '2026-11-28T09:00:00.000000Z',
};

function buildService(insightsStatus: 'available' | 'permission_not_granted' = 'available') {
  const list = vi.fn().mockResolvedValue({
    items: [STORY_ROW],
    limit: 25,
    has_more: false,
    next_cursor: null,
  });
  const store = vi.fn().mockResolvedValue({ row: STORY_ROW, isNew: true });
  const readInsightsAccess = vi
    .fn()
    .mockResolvedValue({ channelAccount, insightsStatus, today: '2026-11-29' });
  const service = new InstagramStoryInsightService(
    { list, store } as unknown as InstagramStoryInsightRepository,
    { readInsightsAccess },
  );
  return { service, list, store };
}

const listInput = {
  scope,
  channelAccountPublicId: 'cha_aaaaaaaaaaaaaaaaaaaaa',
  query: { limit: 25, after: undefined },
};

describe('InstagramStoryInsightService', () => {
  it('lists the ended stories newest first with their numbers (route 188)', async () => {
    const { service, list } = buildService();

    const page = await service.listStoryInsights(listInput);

    expect(list).toHaveBeenCalledWith({ ...channelAccount, limit: 25, after: undefined });
    expect(page).toEqual({
      items: [
        {
          id: 'igsi_aaaaaaaaaaaaaaaaaaaaa',
          instagram_story_id: '17900000000000006',
          permalink: null,
          media_type: 'image',
          metrics: { reach: 40, replies: 1 },
          story_posted_at: null,
          received_at: '2026-11-28T09:00:00.000Z',
        },
      ],
      limit: 25,
      has_more: false,
      next_cursor: null,
      insights_status: 'available',
    });
  });

  it('answers an empty page without the permission, reading nothing (§ 2.5)', async () => {
    const { service, list } = buildService('permission_not_granted');

    const page = await service.listStoryInsights(listInput);

    expect(page.items).toEqual([]);
    expect(page.insights_status).toBe('permission_not_granted');
    expect(list).not.toHaveBeenCalled();
  });
});

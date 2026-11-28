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
import { NotFoundError } from '@/shared/errors/index.js';
import type { InstagramAccountReadAccess } from '@/domains/app/sub-domains/instagram-account/instagram-account.types.js';
import type {
  InstagramMentionListRow,
  InstagramMentionRepository,
} from '@/domains/app/sub-domains/instagram-account/instagram-mention/instagram-mention.repository.js';
import { InstagramMentionService } from '@/domains/app/sub-domains/instagram-account/instagram-mention/instagram-mention.service.js';

const scope = PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: 'org_aaaaaaaaaaaaaaaaaaaaa' });
const CHANNEL_ACCOUNT_PUBLIC_ID = 'cha_aaaaaaaaaaaaaaaaaaaaa';
const access = {
  channelAccount: { organizationId: 41, channelAccountId: 7 },
} as unknown as InstagramAccountReadAccess;

/** One stored comment mention as the list reads it, its run started. */
const MENTION_ROW = {
  id: 3,
  public_id: 'igmn_aaaaaaaaaaaaaaaaaaaaa',
  organization_id: 41,
  channel_account_id: 7,
  source: 'comment',
  instagram_media_id: '17900000000000001',
  instagram_comment_id: '17800000000000001',
  contact_id: 9,
  mentioned_by_username: 'maria.makes',
  mentioned_by_instagram_user_id: '8724000000000009',
  text: 'cc @acme.shop',
  is_text_read: true,
  permalink: null,
  media_type: null,
  mentioned_at: new Date('2026-11-28T09:00:00.000Z'),
  created_at: new Date('2026-11-28T09:00:01.000Z'),
  channel_account_public_id: CHANNEL_ACCOUNT_PUBLIC_ID,
  contact_public_id: 'con_aaaaaaaaaaaaaaaaaaaaa',
  automation_run_public_id: 'run_aaaaaaaaaaaaaaaaaaaaa',
  automation_run_status: 'completed',
  cursor_created_at: '2026-11-28T09:00:00.000000Z',
} as unknown as InstagramMentionListRow;

function buildService({
  findAccountReadAccess = vi.fn().mockResolvedValue(access),
  list = vi.fn().mockResolvedValue({
    items: [MENTION_ROW],
    limit: 25,
    has_more: true,
    next_cursor: 'cursor-next',
  }),
  listTaggedMedia = vi.fn(),
}: {
  findAccountReadAccess?: ReturnType<typeof vi.fn>;
  list?: ReturnType<typeof vi.fn>;
  listTaggedMedia?: ReturnType<typeof vi.fn>;
} = {}) {
  const service = new InstagramMentionService(
    { list } as unknown as InstagramMentionRepository,
    { findAccountReadAccess } as unknown as ConstructorParameters<
      typeof InstagramMentionService
    >[1],
    { listTaggedMedia } as unknown as ConstructorParameters<typeof InstagramMentionService>[2],
  );
  return { service, findAccountReadAccess, list, listTaggedMedia };
}

/**
 * {@link InstagramMentionService} (feat-instagram-engage routes 180–181) with its ports mocked: the
 * account read before the list, the list's keys and filter, the mention shape with its run, and the
 * tagged media's page mapping.
 */
describe('InstagramMentionService', () => {
  describe('listMentions (route 180)', () => {
    it("reads the account, lists its mentions by the account's internal keys and shapes each", async () => {
      const { service, findAccountReadAccess, list } = buildService();

      const page = await service.listMentions({
        scope,
        channelAccountPublicId: CHANNEL_ACCOUNT_PUBLIC_ID,
        query: { source: 'comment', limit: 25, after: undefined },
      });

      expect(findAccountReadAccess).toHaveBeenCalledWith({
        scope,
        channelAccountPublicId: CHANNEL_ACCOUNT_PUBLIC_ID,
      });
      expect(list).toHaveBeenCalledWith({
        organizationId: 41,
        channelAccountId: 7,
        source: 'comment',
        limit: 25,
        after: undefined,
      });
      expect(page).toEqual({
        items: [
          {
            id: 'igmn_aaaaaaaaaaaaaaaaaaaaa',
            channel_account_id: CHANNEL_ACCOUNT_PUBLIC_ID,
            source: 'comment',
            media: { instagram_media_id: '17900000000000001', permalink: null, media_type: null },
            comment_id: '17800000000000001',
            mentioned_by: { username: 'maria.makes', contact_id: 'con_aaaaaaaaaaaaaaaaaaaaa' },
            text: 'cc @acme.shop',
            is_text_read: true,
            mentioned_at: '2026-11-28T09:00:00.000Z',
            automation_run: { id: 'run_aaaaaaaaaaaaaaaaaaaaa', status: 'completed' },
          },
        ],
        limit: 25,
        has_more: true,
        next_cursor: 'cursor-next',
      });
    });

    it('never lists when the account read refuses (another organization, revoked)', async () => {
      const refused = new NotFoundError('errors.channel_account_not_found');
      const { service, list } = buildService({
        findAccountReadAccess: vi.fn().mockRejectedValue(refused),
      });

      await expect(
        service.listMentions({
          scope,
          channelAccountPublicId: CHANNEL_ACCOUNT_PUBLIC_ID,
          query: { source: 'any', limit: 25, after: undefined },
        }),
      ).rejects.toBe(refused);
      expect(list).not.toHaveBeenCalled();
    });
  });

  describe('listTaggedMedia (route 181)', () => {
    it("shapes Meta's tagged posts and turns its cursor into the page's next", async () => {
      const listTaggedMedia = vi.fn().mockResolvedValue({
        items: [{ id: '17900000000000004', media_type: 'VIDEO', username: 'maria.makes' }],
        limit: 10,
        nextCursor: 'QVFIUnext',
      });
      const { service } = buildService({ listTaggedMedia });

      const page = await service.listTaggedMedia({
        scope,
        channelAccountPublicId: CHANNEL_ACCOUNT_PUBLIC_ID,
        limit: 10,
        after: 'QVFIUprev',
        requestId: 'request-1',
      });

      expect(listTaggedMedia).toHaveBeenCalledWith({
        scope,
        channelAccountPublicId: CHANNEL_ACCOUNT_PUBLIC_ID,
        limit: 10,
        after: 'QVFIUprev',
        requestId: 'request-1',
      });
      expect(page).toEqual({
        items: [
          {
            instagram_media_id: '17900000000000004',
            owner_username: 'maria.makes',
            caption: null,
            media_type: 'video',
            media_url: null,
            thumbnail_url: null,
            permalink: null,
            timestamp: null,
          },
        ],
        limit: 10,
        has_more: true,
        next_cursor: 'QVFIUnext',
      });
    });

    it('ends the page when Meta names no next cursor', async () => {
      const { service } = buildService({
        listTaggedMedia: vi.fn().mockResolvedValue({ items: [], limit: 25, nextCursor: null }),
      });

      const page = await service.listTaggedMedia({
        scope,
        channelAccountPublicId: CHANNEL_ACCOUNT_PUBLIC_ID,
        limit: 25,
        after: undefined,
        requestId: 'request-2',
      });

      expect(page).toEqual({ items: [], limit: 25, has_more: false, next_cursor: null });
    });
  });
});

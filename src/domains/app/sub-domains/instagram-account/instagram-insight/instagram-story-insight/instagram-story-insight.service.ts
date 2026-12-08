import { withAppDatabaseContext } from '@/infrastructure/database/contexts/database-context.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import type { InstagramInsightService } from '@/domains/app/sub-domains/instagram-account/instagram-insight/instagram-insight.service.js';
import {
  createWorkerInstagramStoryInsightRepository,
  type InstagramStoryInsightRepository,
  type InstagramStoryInsightRow,
} from './instagram-story-insight.repository.js';
import { serializeInstagramStoryInsight } from './instagram-story-insight.serializer.js';
import type {
  InstagramStoryInsightIntake,
  InstagramStoryInsightListInput,
  InstagramStoryInsightPage,
} from './instagram-story-insight.types.js';

/**
 * The Instagram story insight service (feat-instagram-insights routes-final § 2.B): the account's
 * ended stories with their final numbers (route 188), and the `story_insights` webhook's one write
 * (WC-3).
 *
 * @remarks
 * Algorithm:
 * - Route 188: the insight service's access ({@link InstagramInsightService.readInsightsAccess} — the
 *   team check, a revoked account still read, the `insights` permission), then the keyset page in one
 *   unit. Never Meta (K1, N-D7). Without the permission: an empty page and
 *   `insights_status: permission_not_granted`.
 * - The write: one row per story; a repeat delivery refreshes its numbers (IN4).
 *
 * Failure modes:
 * - `404 team_organization_required`, `404 channel_account_not_found`.
 *
 * Side effects:
 * - Route 188 none; {@link InstagramStoryInsightService.recordStoryInsight} one row.
 */
export class InstagramStoryInsightService {
  constructor(
    private readonly storyInsightRepository: InstagramStoryInsightRepository,
    private readonly insightService: Pick<InstagramInsightService, 'readInsightsAccess'>,
  ) {}

  /**
   * Route 188: one page of the account's ended stories, newest first.
   *
   * @remarks
   * Algorithm: the access, then the keyset page. Failure modes: as the class lists. Side effects: none.
   */
  async listStoryInsights(
    input: InstagramStoryInsightListInput,
  ): Promise<InstagramStoryInsightPage> {
    const access = await this.insightService.readInsightsAccess({
      scope: input.scope,
      channelAccountPublicId: input.channelAccountPublicId,
    });
    if (access.insightsStatus !== 'available') {
      return {
        items: [],
        limit: input.query.limit,
        has_more: false,
        next_cursor: null,
        insights_status: access.insightsStatus,
      };
    }
    const page = await withAppDatabaseContext({
      scope: input.scope,
      callback: () =>
        this.storyInsightRepository.list({
          ...access.channelAccount,
          limit: input.query.limit,
          after: input.query.after,
        }),
    });
    return {
      items: page.items.map(serializeInstagramStoryInsight),
      limit: page.limit,
      has_more: page.has_more,
      next_cursor: page.next_cursor,
      insights_status: access.insightsStatus,
    };
  }

  /**
   * Stores one story's final numbers in the webhook event's unit (WC-3, IN4): a new row, or the
   * stored story's numbers refreshed on a repeat.
   *
   * @remarks
   * Algorithm: a new `igsi_` id, then the store (a look-up by account and story first, whatever the
   * time). Failure modes: a database error propagates (the event's retry). Side effects: one
   * `app.instagram_story_insights` row.
   */
  async recordStoryInsight({
    databaseHandle,
    storyInsight,
  }: {
    databaseHandle: WorkerDatabaseHandle;
    storyInsight: InstagramStoryInsightIntake;
  }): Promise<{ row: InstagramStoryInsightRow; isNew: boolean }> {
    return createWorkerInstagramStoryInsightRepository(databaseHandle).store({
      public_id: generatePublicId('instagramStoryInsight'),
      organization_id: storyInsight.channelAccount.organizationId,
      channel_account_id: storyInsight.channelAccount.channelAccountId,
      instagram_story_id: storyInsight.instagramStoryId,
      metrics: storyInsight.metrics,
      received_at: storyInsight.receivedAt,
    });
  }
}

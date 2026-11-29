import { and, eq, getTableColumns, sql } from 'drizzle-orm';
import {
  assertWorkerDatabaseContext,
  type RequestScopedPostgresDatabase,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  type CursorTimestampRow,
  cursorTimestampSelection,
} from '@/shared/utils/http/pagination.util.js';
import { finishKeysetPage, resolveKeysetSort } from '@/shared/utils/http/list-query.util.js';
import { instagram_media } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.schema.js';
import type { ChannelAccountKey } from '@/domains/app/sub-domains/channel-account/channel-account.repository.js';
import { instagram_story_insights } from './instagram-story-insight.schema.js';

/** One `app.instagram_story_insights` row as stored. */
export type InstagramStoryInsightRow = typeof instagram_story_insights.$inferSelect;

/** A list row: the stored row and the cursor timestamp. */
export type InstagramStoryInsightListRow = InstagramStoryInsightRow & CursorTimestampRow;

/** One page of route 188 as the repository returns it. */
export interface InstagramStoryInsightRowPage {
  items: InstagramStoryInsightListRow[];
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
}

/** What the webhook processing stores for one story (WC-3, IN4). */
export interface InstagramStoryInsightValues {
  public_id: string;
  organization_id: number;
  channel_account_id: number;
  instagram_story_id: string;
  metrics: Record<string, number>;
  received_at: Date;
}

/** A column of the account's stored story with this Meta id, when kept (no Meta read — N-D7). */
function storedStory<TValue>({
  values,
  column,
}: {
  values: InstagramStoryInsightValues;
  column: 'permalink' | 'media_type' | 'published_at';
}) {
  return sql<TValue>`(
    SELECT ${sql.identifier(column)} FROM ${instagram_media}
    WHERE ${instagram_media.organization_id} = ${values.organization_id}
      AND ${instagram_media.channel_account_id} = ${values.channel_account_id}
      AND ${instagram_media.instagram_media_id} = ${values.instagram_story_id}
    LIMIT 1
  )`;
}

/**
 * Reads and writes `app.instagram_story_insights` (feat-instagram-insights routes-final § 2.B): route
 * 188's list and the webhook processing's store (WC-3). Organization-scoped through the caller's unit
 * of work.
 *
 * @remarks
 * - **Algorithm:** every statement names `organization_id` and `channel_account_id`.
 * - **Failure modes:** none of its own.
 * - **Side effects:** the store inserts one row per story, or refreshes its numbers on a repeat.
 */
export class InstagramStoryInsightRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /** Route 188's page: the account's ended stories, newest first, then id. */
  async list({
    organizationId,
    channelAccountId,
    limit,
    after,
  }: ChannelAccountKey & {
    limit: number;
    after: string | undefined;
  }): Promise<InstagramStoryInsightRowPage> {
    const { orderBy, cursorCondition, sortValueFor, filterFingerprint } =
      resolveKeysetSort<InstagramStoryInsightListRow>({
        columns: {
          created_at: { column: instagram_story_insights.received_at, kind: 'created_at' },
        },
        idColumn: instagram_story_insights.id,
        defaultSort: 'created_at',
        sort: undefined,
        order: 'desc',
        filters: { channel_account_id: channelAccountId },
        after,
      });
    const rows = await this.db()
      .select({
        ...getTableColumns(instagram_story_insights),
        cursor_created_at: cursorTimestampSelection(instagram_story_insights.received_at),
      })
      .from(instagram_story_insights)
      .where(
        and(
          eq(instagram_story_insights.organization_id, organizationId),
          eq(instagram_story_insights.channel_account_id, channelAccountId),
          cursorCondition,
        ),
      )
      .orderBy(...orderBy)
      .limit(limit + 1);
    const page = finishKeysetPage({ rows, args: { limit, sortValueFor, filterFingerprint } });
    return {
      items: page.items,
      limit: page.limit,
      has_more: page.has_more,
      next_cursor: page.next_cursor,
    };
  }

  /**
   * Stores one story's numbers (WC-3, IN4): a repeat of a story already stored — whenever it was —
   * refreshes its numbers; else one new row, its link, type and time taken from the stored story when
   * we have it. Returns the stored row and whether it was new.
   */
  async store(
    values: InstagramStoryInsightValues,
  ): Promise<{ row: InstagramStoryInsightRow; isNew: boolean }> {
    const [existing] = await this.db()
      .update(instagram_story_insights)
      .set({ metrics: values.metrics, updated_at: sql`now()` })
      .where(
        and(
          eq(instagram_story_insights.organization_id, values.organization_id),
          eq(instagram_story_insights.channel_account_id, values.channel_account_id),
          eq(instagram_story_insights.instagram_story_id, values.instagram_story_id),
        ),
      )
      .returning();
    if (existing !== undefined) return { row: existing, isNew: false };
    const [inserted] = await this.db()
      .insert(instagram_story_insights)
      .values({
        ...values,
        permalink: storedStory<string | null>({ values, column: 'permalink' }),
        media_type: storedStory<string | null>({ values, column: 'media_type' }),
        story_posted_at: storedStory<Date | null>({ values, column: 'published_at' }),
      })
      .returning();
    if (inserted === undefined) throw new Error('instagram_story_insight.not_stored');
    return { row: inserted, isNew: true };
  }
}

/**
 * {@link InstagramStoryInsightRepository} bound to a job's organization handle — the webhook
 * processing stores the story in the event's unit (WC-3).
 */
export function createWorkerInstagramStoryInsightRepository(
  databaseHandle: WorkerDatabaseHandle,
): InstagramStoryInsightRepository {
  assertWorkerDatabaseContext(['organization']);
  return new InstagramStoryInsightRepository(databaseHandle);
}

import { and, eq, sql } from 'drizzle-orm';
import {
  type RequestScopedPostgresDatabase,
  assertWorkerDatabaseContext,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  type BatchDeleteResult,
  readOldestOverdueSeconds,
} from '@/infrastructure/database/utils/batch-delete.util.js';
import { DEFAULT_BATCH_DELETE_ROW_COUNT } from '@/shared/constants/limits.constants.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import type { ChannelAccountKey } from '@/domains/app/sub-domains/channel-account/channel-account.repository.js';
import { instagram_send_day_counts } from './instagram-send-day-count.schema.js';

/** One account's counters of one day (S8). */
export interface InstagramSendDayCounts {
  sent: number;
  unknown: number;
  skipped: number;
  skippedWindowClosed: number;
  expired: number;
}

/** Today in the organization's time zone, as a `date`. */
function organizationToday(organizationId: number) {
  return sql`(SELECT (now() AT TIME ZONE ${organizations.timezone})::date
    FROM ${organizations} WHERE ${organizations.id} = ${organizationId})`;
}

/**
 * Drizzle access to `app.instagram_send_day_counts` (feat-instagram-dm-sending scale review S8,
 * P97): route 63's "today" line, and the add the one shared result save makes (ROUTE row R42).
 *
 * @remarks
 * - **Algorithm:** the day is the organization's (`now()` in `tenancy.organizations.timezone`, read
 *   in the same statement); every statement names `organization_id` and `channel_account_id`.
 * - **Failure modes:** none of its own; a day with no row reads all zeros.
 * - **Side effects:** the add upserts one row.
 * - **Notes:** only today's row is read; the hourly clean-up deletes the days older than
 *   `INSTAGRAM_SEND_DAY_COUNT_KEEP_DAYS` ({@link createRetentionInstagramSendDayCountRepository},
 *   fix-loose-ends R1).
 */
export class InstagramSendDayCountRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /** Today's counters of the account (all zeros when nothing happened yet). */
  async readToday(key: ChannelAccountKey): Promise<InstagramSendDayCounts> {
    const rows = await this.db()
      .select()
      .from(instagram_send_day_counts)
      .where(
        and(
          eq(instagram_send_day_counts.organization_id, key.organizationId),
          eq(instagram_send_day_counts.channel_account_id, key.channelAccountId),
          sql`${instagram_send_day_counts.day_date} = ${organizationToday(key.organizationId)}`,
        ),
      )
      .limit(1);
    const row = rows[0];
    return {
      sent: row?.sent_count ?? 0,
      unknown: row?.unknown_count ?? 0,
      skipped: row?.skipped_count ?? 0,
      skippedWindowClosed: row?.skipped_window_closed_count ?? 0,
      expired: row?.expired_count ?? 0,
    };
  }

  /** Adds results to today's row of the account (the result save's commit, S8). */
  async addToToday({
    counts,
    ...key
  }: ChannelAccountKey & { counts: Partial<InstagramSendDayCounts> }): Promise<void> {
    const values = {
      sent_count: counts.sent ?? 0,
      unknown_count: counts.unknown ?? 0,
      skipped_count: counts.skipped ?? 0,
      skipped_window_closed_count: counts.skippedWindowClosed ?? 0,
      expired_count: counts.expired ?? 0,
    };
    await this.db()
      .insert(instagram_send_day_counts)
      .values({
        organization_id: key.organizationId,
        channel_account_id: key.channelAccountId,
        day_date: sql`${organizationToday(key.organizationId)}`,
        ...values,
      })
      .onConflictDoUpdate({
        target: [
          instagram_send_day_counts.organization_id,
          instagram_send_day_counts.channel_account_id,
          instagram_send_day_counts.day_date,
        ],
        set: {
          sent_count: sql`${instagram_send_day_counts.sent_count} + excluded.sent_count`,
          unknown_count: sql`${instagram_send_day_counts.unknown_count} + excluded.unknown_count`,
          skipped_count: sql`${instagram_send_day_counts.skipped_count} + excluded.skipped_count`,
          skipped_window_closed_count: sql`${instagram_send_day_counts.skipped_window_closed_count} + excluded.skipped_window_closed_count`,
          expired_count: sql`${instagram_send_day_counts.expired_count} + excluded.expired_count`,
          updated_at: sql`greatest(${instagram_send_day_counts.updated_at}, now())`,
        },
      });
  }

  /**
   * The day counts' clean-up (fix-loose-ends R1, P414): deletes the days before `cutoff`, at most
   * `maxBatches` batches of {@link DEFAULT_BATCH_DELETE_ROW_COUNT} rows in this unit of work
   * (`idx_instagram_send_day_counts_day`). The key is organization, account and day, so each batch
   * deletes by `ctid` from a capped pick. Needs the retention context
   * ({@link createRetentionInstagramSendDayCountRepository}).
   */
  async deleteDaysBefore({
    cutoff,
    maxBatches,
  }: {
    cutoff: Date;
    maxBatches: number;
  }): Promise<BatchDeleteResult> {
    let deletedCount = 0;
    for (let batch = 0; batch < maxBatches; batch += 1) {
      const result = await this.db().execute(sql`
        DELETE FROM app.instagram_send_day_counts
        WHERE ctid IN (
          SELECT ctid FROM app.instagram_send_day_counts
          WHERE day_date < ${cutoff.toISOString()}::timestamptz::date
          LIMIT ${DEFAULT_BATCH_DELETE_ROW_COUNT}
        )`);
      const deleted = result.rowCount ?? 0;
      deletedCount += deleted;
      if (deleted < DEFAULT_BATCH_DELETE_ROW_COUNT) {
        return { deletedCount, blockedCount: 0, hasMore: false };
      }
    }
    return { deletedCount, blockedCount: 0, hasMore: true };
  }

  /** Seconds the oldest day before `cutoff` is past it — the clean-up's gauge (P92). */
  async readDaysOverdueSeconds(cutoff: Date): Promise<number> {
    return readOldestOverdueSeconds({
      databaseHandle: this.db(),
      table: instagram_send_day_counts,
      column: instagram_send_day_counts.day_date,
      cutoff,
      whereCondition: sql`${instagram_send_day_counts.day_date} < ${cutoff.toISOString()}::timestamptz::date`,
    });
  }
}

/**
 * {@link InstagramSendDayCountRepository} bound to a retention handle (`runGlobalRetentionWorkerJob`) —
 * the day counts' clean-up (fix-loose-ends R1), which only reads and deletes (the policy's sweep arm
 * is in `USING`).
 *
 * @remarks
 * Asserts the worker context kind, as the other retention repositories do.
 */
export function createRetentionInstagramSendDayCountRepository(
  databaseHandle: WorkerDatabaseHandle,
): InstagramSendDayCountRepository {
  assertWorkerDatabaseContext(['global_retention_cleanup']);
  return new InstagramSendDayCountRepository(databaseHandle);
}

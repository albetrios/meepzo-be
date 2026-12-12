import { and, eq, getTableColumns, isNull, sql, type SQL } from 'drizzle-orm';
import {
  type RequestScopedPostgresDatabase,
  assertWorkerDatabaseContext,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  type BatchDeleteResult,
  deleteInBatchesByCondition,
  readOldestOverdueSeconds,
} from '@/infrastructure/database/utils/batch-delete.util.js';
import { countWithCap } from '@/infrastructure/database/utils/capped-count.util.js';
import { databaseUpdatedAtTimestamp } from '@/shared/utils/infrastructure/database-timestamp.util.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { runInsertWithPublicIdentifierRetry } from '@/shared/utils/infrastructure/postgres-error.util.js';
import {
  type CursorTimestampRow,
  cursorTimestampSelection,
} from '@/shared/utils/http/pagination.util.js';
import {
  buildSearchCondition,
  finishKeysetPage,
  resolveKeysetSort,
} from '@/shared/utils/http/list-query.util.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import { contact_activities } from '@/domains/app/sub-domains/contact/contact-activity.schema.js';
import { contactChatWindowOpenSql } from '@/domains/app/sub-domains/contact/contact-chat-window.repository.js';
import { contactHoldsOpenRunSql } from '@/domains/app/sub-domains/contact/contact-open-run.repository.js';
import { SEGMENT_AUDIENCE_COUNT_STATEMENT_TIMEOUT_MS } from './broadcast-segment.constants.js';
import type { SegmentConditions } from './broadcast-segment-condition.dto.js';
import { segments } from './broadcast-segment.schema.js';
import type {
  SegmentAudienceCount,
  SegmentRepositoryListQuery,
} from './broadcast-segment.types.js';

/** `updated_at` for every change of a segment — never before the row's `created_at`. */
const segmentUpdatedAtTimestamp = databaseUpdatedAtTimestamp(segments.created_at);

/** One `app.segments` row as Drizzle reads it. */
export type SegmentRow = typeof segments.$inferSelect;

/** A segment with its account's public id (`cha_…`), as every read returns it. */
export type SegmentViewRow = SegmentRow & { channel_account_public_id: string };

/** A list row: the view row and the cursor timestamp. */
export type SegmentListRow = SegmentViewRow & CursorTimestampRow;

/** One page of route 77 as the repository returns it. */
export interface SegmentListPage {
  items: SegmentListRow[];
  total: number | null;
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
}

/** The organization's channel account a segment names: its internal id and channel. */
export interface SegmentChannelAccount {
  id: number;
  public_id: string;
  channel: string;
}

/** The two keys every single-segment statement names. */
export interface SegmentKey {
  organizationId: number;
  segmentId: number;
}

/** A segment's account (for its public id). */
const SEGMENT_CHANNEL_ACCOUNT_JOIN = and(
  eq(channel_accounts.organization_id, segments.organization_id),
  eq(channel_accounts.id, segments.channel_account_id),
);

/** The live-segment guard every read and write carries (BC4). */
const LIVE_SEGMENT = isNull(segments.deleted_at);

/** The contact's activity row (1:1, S5) — the audience reads its times. */
const CONTACT_ACTIVITY_JOIN = and(
  eq(contact_activities.organization_id, contacts.organization_id),
  eq(contact_activities.contact_id, contacts.id),
);

export {
  segmentAutomationPublicIds,
  segmentClickedLinkPublicIds,
} from './broadcast-segment-condition.repository.js';

/**
 * Drizzle access to `app.segments` (feat-instagram-dm-sending routes-final § 7.B — routes 77–82)
 * and the audience count over the account's contacts (BC13) — its `WHERE` built by the condition
 * service (feat-audience BSC5).
 *
 * @remarks
 * - **Algorithm:** every statement names `organization_id`, and a single-segment statement its
 *   internal `id` too, so tenant isolation does not rest on RLS alone; every read and write carries
 *   `deleted_at IS NULL` (BC4). The list keysets on `(name, id)` or `(created_at, id)` through
 *   `finishKeysetPage`. The audience count runs under its own `SET LOCAL statement_timeout` (BC14).
 * - **Failure modes:** an audience count past {@link SEGMENT_AUDIENCE_COUNT_STATEMENT_TIMEOUT_MS} is
 *   cancelled (Postgres 57014) — the service sends it to the background; the transaction is then
 *   aborted, so the count runs in its own unit of work.
 * - **Side effects:** reads `app.channel_accounts` (the account), `app.contacts` and
 *   `app.contact_activities` (the audience; the tree's own reads come with its `WHERE`) — join-only
 *   uses inside the app domain; writes `app.segments` only.
 * - **Notes:** HTTP paths run inside the caller's `withAppDatabaseContext`.
 */
export class BroadcastSegmentRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /** The organization's channel account with this public id (any status — BC5), or `null`. */
  async findChannelAccount({
    organizationId,
    channelAccountPublicId,
  }: {
    organizationId: number;
    channelAccountPublicId: string;
  }): Promise<SegmentChannelAccount | null> {
    const rows = await this.db()
      .select({
        id: channel_accounts.id,
        public_id: channel_accounts.public_id,
        channel: channel_accounts.channel,
      })
      .from(channel_accounts)
      .where(
        and(
          eq(channel_accounts.organization_id, organizationId),
          eq(channel_accounts.public_id, channelAccountPublicId),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /** One page of one account's live segments (route 77), with the capped total on the first page. */
  async list({
    organizationId,
    query,
  }: {
    organizationId: number;
    query: SegmentRepositoryListQuery;
  }): Promise<SegmentListPage> {
    const where = and(
      eq(segments.organization_id, organizationId),
      eq(segments.channel_account_id, query.channelAccountId),
      LIVE_SEGMENT,
      buildSearchCondition({ columns: [segments.name], q: query.q }),
    );
    const { orderBy, cursorCondition, sortValueFor, filterFingerprint } =
      resolveKeysetSort<SegmentListRow>({
        columns: {
          name: { column: segments.name, kind: 'text', getSortValue: (row) => row.name },
          created_at: { column: segments.created_at, kind: 'created_at' },
        },
        idColumn: segments.id,
        defaultSort: 'name',
        sort: query.sort,
        order: query.order,
        q: query.q,
        filters: { channel_account_id: query.channelAccountId },
        after: query.after,
      });
    const rows = (await this.db()
      .select({
        ...getTableColumns(segments),
        channel_account_public_id: channel_accounts.public_id,
        cursor_created_at: cursorTimestampSelection(segments.created_at),
      })
      .from(segments)
      .innerJoin(channel_accounts, SEGMENT_CHANNEL_ACCOUNT_JOIN)
      .where(and(where, cursorCondition))
      .orderBy(...orderBy)
      .limit(query.limit + 1)) as SegmentListRow[];
    const page = finishKeysetPage({
      rows,
      args: { limit: query.limit, sortValueFor, filterFingerprint },
    });
    const total =
      query.after === undefined
        ? await countWithCap({ database: this.db(), table: segments, where })
        : null;
    return { ...page, total };
  }

  /**
   * The organization's live segment with this public id and its account's public id (routes 79–82);
   * `null` when absent, deleted or another organization's. `lock` takes `FOR UPDATE` (edit, delete).
   */
  async findLiveByPublicId({
    organizationId,
    segmentPublicId,
    lock = false,
  }: {
    organizationId: number;
    segmentPublicId: string;
    lock?: boolean;
  }): Promise<SegmentViewRow | null> {
    // The account's public id as a scalar sub-select, so `FOR UPDATE` locks the segment row only.
    const query = this.db()
      .select({
        ...getTableColumns(segments),
        channel_account_public_id: sql<string>`(
          SELECT ${channel_accounts.public_id} FROM ${channel_accounts}
          WHERE ${SEGMENT_CHANNEL_ACCOUNT_JOIN}
        )`,
      })
      .from(segments)
      .where(
        and(
          eq(segments.organization_id, organizationId),
          eq(segments.public_id, segmentPublicId),
          LIVE_SEGMENT,
        ),
      )
      .limit(1);
    const rows = lock ? await query.for('update') : await query;
    return rows[0] ?? null;
  }

  /** Saves a new segment (route 78). */
  async insert({
    organizationId,
    channelAccount,
    name,
    conditions,
    createdByUserId,
  }: {
    organizationId: number;
    channelAccount: SegmentChannelAccount;
    name: string;
    conditions: SegmentConditions;
    createdByUserId: number | null;
  }): Promise<SegmentRow> {
    const rows = await runInsertWithPublicIdentifierRetry({
      insert: () =>
        this.db()
          .insert(segments)
          .values({
            public_id: generatePublicId('segment'),
            organization_id: organizationId,
            channel_account_id: channelAccount.id,
            channel: channelAccount.channel,
            name,
            conditions,
            created_by_user_id: createdByUserId,
            updated_by_user_id: createdByUserId,
          })
          .returning(),
    });
    const row = rows[0];
    if (row === undefined) throw new Error('segment insert returned no row');
    return row;
  }

  /** Writes a live segment's name and conditions (route 80, BC15); `null` when it was deleted. */
  async update({
    organizationId,
    segmentId,
    values,
    updatedByUserId,
  }: SegmentKey & {
    values: { name?: string; conditions?: SegmentConditions };
    updatedByUserId: number | null;
  }): Promise<SegmentRow | null> {
    const rows = await this.db()
      .update(segments)
      .set({
        ...values,
        updated_by_user_id: updatedByUserId,
        updated_at: segmentUpdatedAtTimestamp,
      })
      .where(
        and(eq(segments.organization_id, organizationId), eq(segments.id, segmentId), LIVE_SEGMENT),
      )
      .returning();
    return rows[0] ?? null;
  }

  /** Soft-deletes a live segment (route 81, BC4); `false` when it was not live. */
  async softDelete({
    organizationId,
    segmentId,
    updatedByUserId,
  }: SegmentKey & { updatedByUserId: number | null }): Promise<boolean> {
    const rows = await this.db()
      .update(segments)
      .set({
        deleted_at: sql`now()`,
        updated_by_user_id: updatedByUserId,
        updated_at: segmentUpdatedAtTimestamp,
      })
      .where(
        and(eq(segments.organization_id, organizationId), eq(segments.id, segmentId), LIVE_SEGMENT),
      )
      .returning({ id: segments.id });
    return rows.length > 0;
  }

  /**
   * Counts one account's audience (route 82, BC13, BC14): the contacts `where` matches — the
   * audience SQL the condition service built (feat-audience BSC5) — of them, those whose chat is
   * open now (her last direct message within 24 hours less 15 minutes), and of those, the ones who
   * hold an open automation run (feat-audience BS5 — what a `now` build with `skip_in_automation`
   * would skip; the contact folder's one definition, `contactHoldsOpenRunSql`), under a
   * {@link SEGMENT_AUDIENCE_COUNT_STATEMENT_TIMEOUT_MS} statement timeout.
   */
  async countAudience({
    where,
    statementTimeoutMilliseconds = SEGMENT_AUDIENCE_COUNT_STATEMENT_TIMEOUT_MS,
  }: {
    /** `BroadcastSegmentConditionService.buildAudienceSql` — the exclusions and the tree. */
    where: SQL | undefined;
    /** The inline count's 2 s (BC14), or the background count's 30 s (WC-39). */
    statementTimeoutMilliseconds?: number;
  }): Promise<SegmentAudienceCount> {
    await this.db().execute(
      sql`SET LOCAL statement_timeout = ${sql.raw(String(Math.trunc(statementTimeoutMilliseconds)))}`,
    );
    const chatOpen = contactChatWindowOpenSql({
      lastDirectMessageReceivedAt: sql`${contact_activities.last_direct_message_received_at}`,
      adConversationStartedAt: sql`${contact_activities.ad_conversation_started_at}`,
    });
    const holdsOpenRun = contactHoldsOpenRunSql({
      organizationId: contacts.organization_id,
      contactId: contacts.id,
    });
    const rows = await this.db()
      .select({
        matched: sql<number>`count(*)::int`,
        can_receive_now: sql<number>`(count(*) FILTER (WHERE ${chatOpen}))::int`,
        skipped_in_automation: sql<number>`(count(*) FILTER (WHERE ${chatOpen} AND ${holdsOpenRun}))::int`,
        counted_at: sql<string>`now()`,
      })
      .from(contacts)
      .innerJoin(contact_activities, CONTACT_ACTIVITY_JOIN)
      .where(where);
    const row = rows[0];
    return {
      matched: row?.matched ?? 0,
      canReceiveNow: row?.can_receive_now ?? 0,
      skippedInAutomation: row?.skipped_in_automation ?? 0,
      countedAt: row === undefined ? new Date() : new Date(row.counted_at),
    };
  }

  /**
   * The deleted segments' purge (WC-62, BC4, P75): deletes the segments deleted before `cutoff`
   * that no live broadcast points at (a deleted one's key is set null), at most `maxBatches`
   * batches in this unit of work (`idx_segments_tombstoned`, `idx_broadcasts_segment`). Needs the
   * retention context ({@link createRetentionBroadcastSegmentRepository}).
   */
  async deleteTombstonedBefore({
    cutoff,
    maxBatches,
  }: {
    cutoff: Date;
    maxBatches: number;
  }): Promise<BatchDeleteResult> {
    return deleteInBatchesByCondition({
      databaseHandle: this.db(),
      table: segments,
      idColumn: segments.id,
      whereCondition: this.purgeableBefore(cutoff),
      maxBatches,
      logContext: 'segment-tombstone-retention',
      tableLabel: 'app.segments',
    });
  }

  /** Seconds the oldest purgeable segment deleted before `cutoff` is past it — the purge's gauge (P92). */
  async readTombstonedOverdueSeconds(cutoff: Date): Promise<number> {
    return readOldestOverdueSeconds({
      databaseHandle: this.db(),
      table: segments,
      column: segments.deleted_at,
      cutoff,
      whereCondition: this.purgeableBefore(cutoff),
    });
  }

  private purgeableBefore(cutoff: Date): SQL {
    return sql`${segments.deleted_at} IS NOT NULL AND ${segments.deleted_at} < ${cutoff.toISOString()}::timestamptz
      AND NOT EXISTS (
        SELECT 1 FROM app.broadcasts AS live_broadcast
        WHERE live_broadcast.organization_id = ${segments.organization_id}
          AND live_broadcast.segment_id = ${segments.id}
          AND live_broadcast.deleted_at IS NULL
      )`;
  }
}

/**
 * {@link BroadcastSegmentRepository} bound to a retention handle (`runGlobalRetentionWorkerJob`) — the deleted segments' 90-day purge (WC-62), which only
 * deletes (the policy's sweep arm is in `USING`).
 */
export function createRetentionBroadcastSegmentRepository(
  databaseHandle: WorkerDatabaseHandle,
): BroadcastSegmentRepository {
  assertWorkerDatabaseContext(['global_retention_cleanup']);
  return new BroadcastSegmentRepository(databaseHandle);
}

import { and, asc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  type RequestScopedPostgresDatabase,
  assertWorkerDatabaseContext,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import {
  type BatchDeleteResult,
  deleteInBatchesByCondition,
  readOldestOverdueSeconds,
} from '@/infrastructure/database/utils/batch-delete.util.js';
import { databaseNowTimestamp } from '@/shared/utils/infrastructure/database-timestamp.util.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import type {
  ChannelConnectionCheckReason,
  ChannelConnectionCheckResult,
} from './channel-connection-check.constants.js';
import { channel_connection_checks } from './channel-connection-check.schema.js';
import { channel_connections } from './channel-connection.schema.js';

/** One pending check the paced duty works (fix-dm-engine-hardening CC4): its keys and why. */
export interface ChannelConnectionPendingCheck {
  /** `app.channel_connection_checks.id`. */
  checkId: number;
  organizationId: number;
  organizationPublicId: string;
  channelConnectionId: number;
  channelConnectionPublicId: string;
  reason: ChannelConnectionCheckReason;
  /** The tries so far that Meta answered busy or down (B-02). */
  attemptCount: number;
}

/**
 * Drizzle access to `app.channel_connection_checks` (fix-dm-engine-hardening R20, routes-final § 2
 * CC1, CC4, CCC1): a callback's pending checks, the paced duty's cross-organization read of the
 * due pending ones (earliest next try first, B-02), the deferral of a try, and each check's guarded result.
 *
 * @remarks
 * - **Algorithm:** every row statement names `organization_id`, so tenant isolation does not rest on
 *   RLS alone. One pending check per connection (`idx_channel_connection_checks_channel_connection_pending`): a repeated
 *   callback joins it — a `data_deletion` request upgrades a pending `deauthorize` or `scheduled`
 *   one (its business data then goes with a confirmed revoke), and a callback names a `scheduled`
 *   one its own. The result write re-checks `pending`, so a check is decided once.
 * - **Failure modes:** none of its own; constraint failures propagate.
 * - **Side effects:** writes `app.channel_connection_checks` only.
 * - **Notes:** the callbacks run inside each organization's verified unit; the duty binds a
 *   retention handle for its read ({@link createRetentionChannelConnectionCheckRepository}) and a
 *   job handle for each result ({@link createWorkerChannelConnectionCheckRepository}).
 */
export class ChannelConnectionCheckRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /**
   * One pending check per given connection of the organization (CC1) — joining a connection's
   * pending check when it has one (a `data_deletion` reason wins; a `scheduled` one takes the
   * callback's). Answers how many checks are now pending for them.
   */
  async insertPendingChecks({
    organizationId,
    channelConnectionIds,
    reason,
  }: {
    organizationId: number;
    channelConnectionIds: readonly number[];
    reason: ChannelConnectionCheckReason;
  }): Promise<number> {
    if (channelConnectionIds.length === 0) return 0;
    const rows = await this.db()
      .insert(channel_connection_checks)
      .values(
        [...new Set(channelConnectionIds)].map((channelConnectionId) => ({
          organization_id: organizationId,
          channel_connection_id: channelConnectionId,
          reason,
        })),
      )
      .onConflictDoUpdate({
        target: [
          channel_connection_checks.organization_id,
          channel_connection_checks.channel_connection_id,
        ],
        targetWhere: sql`${channel_connection_checks.result} = 'pending'`,
        set: {
          reason: sql`CASE
            WHEN excluded.reason = 'data_deletion' THEN 'data_deletion'
            WHEN ${channel_connection_checks.reason} = 'scheduled' THEN excluded.reason
            ELSE ${channel_connection_checks.reason} END`,
        },
      })
      .returning({ id: channel_connection_checks.id });
    return rows.length;
  }

  /**
   * The paced duty's read across organizations (CC4, WC-21; B-02): the pending checks of live
   * organizations whose next try is due, earliest first, at most `limit`, with the public ids the
   * job scope and the log need — a check Meta keeps deferring waits out its backoff instead of
   * holding the front. Runs only on a retention handle (the sweep arm in `USING`): it reads and
   * changes nothing. Served by `idx_channel_connection_checks_next_attempt_pending`.
   */
  async listPendingChecks({ limit }: { limit: number }): Promise<ChannelConnectionPendingCheck[]> {
    if (limit <= 0) return [];
    return this.db()
      .select({
        checkId: channel_connection_checks.id,
        organizationId: channel_connection_checks.organization_id,
        organizationPublicId: organizations.public_id,
        channelConnectionId: channel_connection_checks.channel_connection_id,
        channelConnectionPublicId: channel_connections.public_id,
        reason: channel_connection_checks.reason,
        attemptCount: channel_connection_checks.attempt_count,
      })
      .from(channel_connection_checks)
      .innerJoin(organizations, eq(organizations.id, channel_connection_checks.organization_id))
      .innerJoin(
        channel_connections,
        and(
          eq(channel_connections.organization_id, channel_connection_checks.organization_id),
          eq(channel_connections.id, channel_connection_checks.channel_connection_id),
        ),
      )
      .where(
        and(
          eq(channel_connection_checks.result, 'pending'),
          lte(channel_connection_checks.next_attempt_at, databaseNowTimestamp),
          isNull(organizations.deleted_at),
        ),
      )
      .orderBy(asc(channel_connection_checks.next_attempt_at), asc(channel_connection_checks.id))
      .limit(limit);
  }

  /**
   * How many checks still wait, across organizations — the duty's backlog (K3). A retention handle.
   */
  async countPendingChecks(): Promise<number> {
    const [row] = await this.db()
      .select({ count: sql<number>`count(*)::int` })
      .from(channel_connection_checks)
      .where(eq(channel_connection_checks.result, 'pending'));
    return Number(row?.count ?? 0);
  }

  /**
   * A check's result (CC1): `valid` · `invalid` · `failed` with `checked_at` now — only while it is
   * still `pending`; `isAttempt` also counts this try (B-02: the try that gives a check up). Answers
   * whether this call decided it.
   */
  async recordCheckResult({
    organizationId,
    checkIds,
    result,
    isAttempt = false,
  }: {
    organizationId: number;
    checkIds: readonly number[];
    result: Exclude<ChannelConnectionCheckResult, 'pending'>;
    isAttempt?: boolean;
  }): Promise<boolean> {
    if (checkIds.length === 0) return false;
    const rows = await this.db()
      .update(channel_connection_checks)
      .set({
        result,
        ...(isAttempt
          ? { attempt_count: sql`${channel_connection_checks.attempt_count} + 1` }
          : {}),
        checked_at: sql`greatest(${channel_connection_checks.requested_at}, ${databaseNowTimestamp})`,
      })
      .where(
        and(
          eq(channel_connection_checks.organization_id, organizationId),
          inArray(channel_connection_checks.id, [...checkIds]),
          eq(channel_connection_checks.result, 'pending'),
        ),
      )
      .returning({ id: channel_connection_checks.id });
    return rows.length > 0;
  }

  /**
   * A deferred try of a pending check (B-02): one more try counted and the next one moved
   * `retryDelayMs` past now, so the duty reads newer checks first meanwhile. Only while it is still
   * `pending`; answers whether it moved.
   */
  async recordCheckDeferral({
    organizationId,
    checkId,
    retryDelayMs,
  }: {
    organizationId: number;
    checkId: number;
    retryDelayMs: number;
  }): Promise<boolean> {
    const rows = await this.db()
      .update(channel_connection_checks)
      .set({
        attempt_count: sql`${channel_connection_checks.attempt_count} + 1`,
        next_attempt_at: sql`${databaseNowTimestamp} + make_interval(secs => ${retryDelayMs / 1000})`,
      })
      .where(
        and(
          eq(channel_connection_checks.organization_id, organizationId),
          eq(channel_connection_checks.id, checkId),
          eq(channel_connection_checks.result, 'pending'),
        ),
      )
      .returning({ id: channel_connection_checks.id });
    return rows.length > 0;
  }

  /**
   * The hourly clean-up (fix-dm-engine-hardening WC-23, AW3, D23, D55): deletes decided checks asked
   * for before `cutoff` (90 days ago), at most `maxBatches` batches in this unit of work
   * (`idx_channel_connection_checks_requested_at`). A check still `pending` is never removed — the
   * paced duty has yet to ask Meta. Needs the retention context.
   */
  async deleteDecidedRequestedBefore({
    cutoff,
    maxBatches,
  }: {
    cutoff: Date;
    maxBatches: number;
  }): Promise<BatchDeleteResult> {
    return deleteInBatchesByCondition({
      databaseHandle: this.db(),
      table: channel_connection_checks,
      idColumn: channel_connection_checks.id,
      whereCondition: decidedRequestedBefore(cutoff),
      maxBatches,
      logContext: 'channel-connection-check-retention',
      tableLabel: 'app.channel_connection_checks',
    });
  }

  /** Seconds the oldest decided check asked for before `cutoff` is past it — the clean-up's gauge (P92). */
  async readDecidedRequestedOverdueSeconds(cutoff: Date): Promise<number> {
    return readOldestOverdueSeconds({
      databaseHandle: this.db(),
      table: channel_connection_checks,
      column: channel_connection_checks.requested_at,
      cutoff,
      whereCondition: decidedRequestedBefore(cutoff),
    });
  }
}

/** The clean-up's due rows: decided checks (not `pending`) asked for before `cutoff`. */
function decidedRequestedBefore(cutoff: Date) {
  return sql`${channel_connection_checks.requested_at} < ${cutoff.toISOString()}::timestamptz
    AND ${channel_connection_checks.result} <> 'pending'`;
}

/**
 * {@link ChannelConnectionCheckRepository} bound to a job's organization handle — the paced duty's
 * result write in each organization's own scope (K12).
 */
export function createWorkerChannelConnectionCheckRepository(
  databaseHandle: WorkerDatabaseHandle,
): ChannelConnectionCheckRepository {
  assertWorkerDatabaseContext(['organization']);
  return new ChannelConnectionCheckRepository(databaseHandle);
}

/**
 * {@link ChannelConnectionCheckRepository} bound to a retention maintenance handle — the paced
 * duty's read of the due pending checks across organizations and the hourly clean-up's delete
 * (WC-23), through the sweep arm the policy carries in `USING` only.
 */
export function createRetentionChannelConnectionCheckRepository(
  databaseHandle: WorkerDatabaseHandle,
): ChannelConnectionCheckRepository {
  assertWorkerDatabaseContext(['global_retention_cleanup']);
  return new ChannelConnectionCheckRepository(databaseHandle);
}

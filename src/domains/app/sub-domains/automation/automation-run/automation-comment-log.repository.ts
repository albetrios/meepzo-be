import { type SQL, and, asc, eq, gte, inArray, sql } from 'drizzle-orm';
import type { PgColumn, PgUpdateSetSource } from 'drizzle-orm/pg-core';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  type RequestScopedPostgresDatabase,
  assertWorkerDatabaseContext,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import { databaseUpdatedAtTimestamp } from '@/shared/utils/infrastructure/database-timestamp.util.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { runInsertWithPublicIdentifierRetry } from '@/shared/utils/infrastructure/postgres-error.util.js';
import type {
  AutomationCommentLogIgnoredReason,
  AutomationCommentLogOverallStatus,
} from './automation-run.constants.js';
import { automation_comment_logs } from './automation-comment-log.schema.js';

/** `updated_at` for every change of a comment log — never before the row's `created_at`. */
const commentLogUpdatedAtTimestamp = databaseUpdatedAtTimestamp(automation_comment_logs.created_at);

/** One `app.automation_comment_logs` row as Drizzle reads it. */
export type AutomationCommentLogRow = typeof automation_comment_logs.$inferSelect;

/** The columns one comment-log change may set. */
export type AutomationCommentLogChanges = PgUpdateSetSource<typeof automation_comment_logs>;

/** One comment and automation log as the comment's choice writes it (AU23, AU28). */
export interface AutomationCommentLogInsertValues {
  organizationId: number;
  /** `null` only for `nothing_matched` (feat-never-silent TR3). */
  automationId: number | null;
  /** `null` only for `nothing_matched`. */
  automationName: string | null;
  /** The run it started, with its start month; `null` when ignored. */
  automationRun: { id: number; startedAt: Date } | null;
  contactId: number;
  mediaId: string;
  commentId: string;
  commentOccurredAt: Date;
  commentText: string | null;
  commenterUsername: string | null;
  commenterUserId: string | null;
  overallStatus: Extract<
    AutomationCommentLogOverallStatus,
    'started' | 'ignored' | 'nothing_matched'
  >;
  ignoredReason: AutomationCommentLogIgnoredReason | null;
}

/**
 * How a run cancel ends one comment step (public reply or hide) it finds still `waiting`
 * (fix-comment-log-run-cancel F-D7): `skipped` with the cancel's reason, or `expired`.
 */
export type AutomationCommentLogWaitingStepEnd =
  | { status: 'skipped'; skipReason: string }
  | { status: 'expired'; skipReason: null };

/**
 * The end of each comment step a run cancel writes when the step still waits; `null` leaves that
 * step as it is (a reason outside its list — fix-comment-log-run-cancel F-D3).
 */
export interface AutomationCommentLogWaitingStepEnds {
  publicReply: AutomationCommentLogWaitingStepEnd | null;
  hide: AutomationCommentLogWaitingStepEnd | null;
}

/** One step's status and reason set to `end` only where the row still has it `waiting` (F-D8). */
function waitingStepChanges({
  statusColumn,
  reasonColumn,
  end,
}: {
  statusColumn: PgColumn;
  reasonColumn: PgColumn;
  end: AutomationCommentLogWaitingStepEnd;
}): { status: SQL; reason: SQL } {
  return {
    status: sql`CASE WHEN ${statusColumn} = 'waiting' THEN ${end.status}::varchar ELSE ${statusColumn} END`,
    reason: sql`CASE WHEN ${statusColumn} = 'waiting' THEN ${end.skipReason}::varchar ELSE ${reasonColumn} END`,
  };
}

/**
 * A cancelled run's comment-log changes: `overall_status = cancelled`, the wait cleared, and each
 * comment step still `waiting` ended by `ends` in the same statement (fix-comment-log-run-cancel R1).
 *
 * @remarks
 * - **Algorithm:** a `CASE` per step column, so only a step the row still has `waiting` changes — a
 *   `sent`, `skipped`, `failed`, `expired` or `off` one keeps its value, read in the same statement.
 * - **Failure modes:** none of its own; a reason outside the step's CHECK list is a programming error
 *   the database refuses (the caller maps only listed reasons).
 * - **Side effects:** none — it builds the `SET` values for {@link AutomationCommentLogRepository}.
 * - **Notes:** the step's late `sent` result still overwrites a `skipped` it wrote (AR1, F-D10).
 */
export function cancelledCommentLogChanges(
  ends: AutomationCommentLogWaitingStepEnds,
): AutomationCommentLogChanges {
  const changes: AutomationCommentLogChanges = { overall_status: 'cancelled', waiting_for: null };
  if (ends.publicReply !== null) {
    const reply = waitingStepChanges({
      statusColumn: automation_comment_logs.public_reply_status,
      reasonColumn: automation_comment_logs.public_reply_skip_reason,
      end: ends.publicReply,
    });
    changes.public_reply_status = reply.status;
    changes.public_reply_skip_reason = reply.reason;
  }
  if (ends.hide !== null) {
    const hide = waitingStepChanges({
      statusColumn: automation_comment_logs.hide_status,
      reasonColumn: automation_comment_logs.hide_skip_reason,
      end: ends.hide,
    });
    changes.hide_status = hide.status;
    changes.hide_skip_reason = hide.reason;
  }
  return changes;
}

/** The run a log belongs to — its id and start month (a copy, AU36). */
export interface AutomationCommentLogRunKey {
  organizationId: number;
  runId: number;
  runStartedAt: Date;
}

/**
 * Drizzle access to `app.automation_comment_logs` (routes-final § 4.B.3, AU28): the logs of one
 * comment's choice, their step results, the erase of their personal copies.
 *
 * @remarks
 * - **Algorithm:** every statement names `organization_id`. The table is split by month of
 *   `created_at` (AU36): a comment's logs are read in the last two month parts (`since`), the one log
 *   rule is the engine's under the contact lock; a run's log by the run's id and start (a copy, no
 *   reference).
 * - **Failure modes:** a broken CHECK throws 23514.
 * - **Side effects:** writes `app.automation_comment_logs` only. Parts are dropped by the shared
 *   upkeep (ROUTE row R49), never row by row.
 */
export class AutomationCommentLogRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /** Inserts the logs of one comment's choice in one statement; returns them. */
  async insertMany(
    values: readonly AutomationCommentLogInsertValues[],
  ): Promise<AutomationCommentLogRow[]> {
    if (values.length === 0) return [];
    return runInsertWithPublicIdentifierRetry({
      insert: () =>
        this.db()
          .insert(automation_comment_logs)
          .values(
            values.map((value) => ({
              public_id: generatePublicId('automationCommentLog'),
              organization_id: value.organizationId,
              automation_id: value.automationId,
              automation_name: value.automationName,
              automation_run_id: value.automationRun?.id ?? null,
              automation_run_started_at: value.automationRun?.startedAt ?? null,
              contact_id: value.contactId,
              instagram_media_id: value.mediaId,
              instagram_comment_id: value.commentId,
              comment_occurred_at: value.commentOccurredAt,
              comment_text: value.commentText,
              commenter_username: value.commenterUsername,
              commenter_instagram_user_id: value.commenterUserId,
              overall_status: value.overallStatus,
              ignored_reason: value.ignoredReason,
            })),
          )
          .returning(),
    });
  }

  /**
   * Every log of one comment written since `since`, oldest first — a retried comment finds its
   * choice here, and the duplicate public reply rule reads it (AU28: the last two month parts).
   */
  async listForComment({
    organizationId,
    commentId,
    since,
  }: {
    organizationId: number;
    commentId: string;
    since: Date;
  }): Promise<AutomationCommentLogRow[]> {
    return this.db()
      .select()
      .from(automation_comment_logs)
      .where(
        and(
          eq(automation_comment_logs.organization_id, organizationId),
          eq(automation_comment_logs.instagram_comment_id, commentId),
          gte(automation_comment_logs.created_at, since),
        ),
      )
      .orderBy(asc(automation_comment_logs.created_at), asc(automation_comment_logs.id));
  }

  /** The log a run writes its steps to; `null` off a comment run. */
  async findForRun({
    organizationId,
    runId,
    runStartedAt,
  }: AutomationCommentLogRunKey): Promise<AutomationCommentLogRow | null> {
    const rows = await this.db()
      .select()
      .from(automation_comment_logs)
      .where(
        and(
          eq(automation_comment_logs.organization_id, organizationId),
          eq(automation_comment_logs.automation_run_id, runId),
          eq(automation_comment_logs.automation_run_started_at, runStartedAt),
          // A run's log is written in its start commit, so it lives in that month's part or later.
          gte(automation_comment_logs.created_at, runStartedAt),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /** Writes `changes` to the log of one run, stamping `updated_at`; returns it, or `null`. */
  async updateForRun({
    changes,
    ...key
  }: AutomationCommentLogRunKey & {
    changes: AutomationCommentLogChanges;
  }): Promise<AutomationCommentLogRow | null> {
    const rows = await this.db()
      .update(automation_comment_logs)
      .set({ ...changes, updated_at: commentLogUpdatedAtTimestamp })
      .where(
        and(
          eq(automation_comment_logs.organization_id, key.organizationId),
          eq(automation_comment_logs.automation_run_id, key.runId),
          eq(automation_comment_logs.automation_run_started_at, key.runStartedAt),
          gte(automation_comment_logs.created_at, key.runStartedAt),
        ),
      )
      .returning();
    return rows[0] ?? null;
  }

  /**
   * Marks the logs of the given runs `cancelled`, the wait cleared, and ends each comment step still
   * `waiting` by `waitingStepEnds` ({@link cancelledCommentLogChanges}); returns how many.
   */
  async markRunsCancelled({
    organizationId,
    runIds,
    waitingStepEnds,
  }: {
    organizationId: number;
    runIds: readonly number[];
    waitingStepEnds: AutomationCommentLogWaitingStepEnds;
  }): Promise<number> {
    if (runIds.length === 0) return 0;
    const rows = await this.db()
      .update(automation_comment_logs)
      .set({
        ...cancelledCommentLogChanges(waitingStepEnds),
        updated_at: commentLogUpdatedAtTimestamp,
      })
      .where(
        and(
          eq(automation_comment_logs.organization_id, organizationId),
          inArray(automation_comment_logs.automation_run_id, [...runIds]),
        ),
      )
      .returning({ id: automation_comment_logs.id });
    return rows.length;
  }

  /**
   * Clears the personal copies on every log of the contact: the comment text, the commenter's
   * username and id, the email and phone received. The post and comment ids stay (the duplicate rule
   * needs them). Returns how many logs it changed.
   */
  async eraseContactCopies({
    organizationId,
    contactId,
  }: {
    organizationId: number;
    contactId: number;
  }): Promise<number> {
    const rows = await this.db()
      .update(automation_comment_logs)
      .set({
        comment_text: null,
        commenter_username: null,
        commenter_instagram_user_id: null,
        email_received: null,
        phone_received: null,
        updated_at: commentLogUpdatedAtTimestamp,
      })
      .where(
        and(
          eq(automation_comment_logs.organization_id, organizationId),
          eq(automation_comment_logs.contact_id, contactId),
        ),
      )
      .returning({ id: automation_comment_logs.id });
    return rows.length;
  }
}

/** {@link AutomationCommentLogRepository} bound to a job's organization handle — the run engine. */
export function createWorkerAutomationCommentLogRepository(
  databaseHandle: WorkerDatabaseHandle,
): AutomationCommentLogRepository {
  assertWorkerDatabaseContext(['organization']);
  return new AutomationCommentLogRepository(databaseHandle);
}

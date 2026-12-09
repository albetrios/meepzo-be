import { ORGANIZATION_ACTIVE_CONDITION } from '@/domains/app/app-organization-active.repository.js';
import { and, eq, sql } from 'drizzle-orm';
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
import type { ContactBulkActionKind } from '@/domains/app/sub-domains/contact/contact.constants.js';
import { contact_bulk_actions } from './contact-bulk-action.schema.js';
import type {
  ContactBulkActionSelection,
  ContactBulkActionStalledRow,
} from './contact-bulk-action.types.js';

/** One `app.contact_bulk_actions` row as Drizzle reads it. */
export type ContactBulkActionRow = typeof contact_bulk_actions.$inferSelect;

/** The rows of a raw `execute` — postgres-js answers an array, node-postgres `{ rows }`. */
function rowsOf<Row>(result: unknown): Row[] {
  return (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as Row[];
}

/**
 * Drizzle access to `app.contact_bulk_actions` (fix-dm-engine-hardening R11, routes-final § 4
 * CT1–CT2): the row route 21 writes, the cursor each piece commits, the resume duty's scan.
 *
 * @remarks
 * - **Algorithm:** every single-row statement names `organization_id`; a piece locks its row
 *   `FOR UPDATE` first, so two jobs of one action (a stalled one and its resume) take turns and the
 *   second reads the first's committed cursor. The scan is one keyset read by id across
 *   organizations, the cutoff from the database clock (K13).
 * - **Failure modes:** none of its own; a CHECK violation would be a caller's bug.
 * - **Side effects:** writes `app.contact_bulk_actions` only; the scan joins
 *   `tenancy.organizations` and `app.channel_accounts` for their public ids and state.
 * - **Notes:** the route and the pieces run inside their own unit of work (resolved handle); the
 *   duty binds a retention handle ({@link createRetentionContactBulkActionRepository}) to read and an
 *   organization job handle ({@link createWorkerContactBulkActionRepository}) to fail a row.
 */
export class ContactBulkActionRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /**
   * Route 21's or the bulk-deletions route's row (CT1, feat-audience CBC5): `running`, no cursor
   * yet, in the route's commit; the kind is one of route 21's actions or `delete`.
   */
  async insert({
    organizationId,
    channelAccountId,
    token,
    action,
    tag,
    selection,
    actorUserPublicId,
  }: {
    organizationId: number;
    channelAccountId: number;
    token: string;
    action: ContactBulkActionKind;
    tag: string | null;
    selection: ContactBulkActionSelection;
    actorUserPublicId: string | null;
  }): Promise<void> {
    await this.db().insert(contact_bulk_actions).values({
      organization_id: organizationId,
      channel_account_id: channelAccountId,
      token,
      action,
      tag,
      selection,
      actor_user_public_id: actorUserPublicId,
    });
  }

  /**
   * The action a piece works, locked `FOR UPDATE` for the piece's commit; `null` when there is no
   * row (a job added before the flag) — the piece then follows its job's own cursor.
   */
  async lockByToken({
    organizationId,
    token,
  }: {
    organizationId: number;
    token: string;
  }): Promise<Pick<ContactBulkActionRow, 'id' | 'status' | 'cursor'> | null> {
    const [row] = await this.db()
      .select({
        id: contact_bulk_actions.id,
        status: contact_bulk_actions.status,
        cursor: contact_bulk_actions.cursor,
      })
      .from(contact_bulk_actions)
      .where(
        and(
          eq(contact_bulk_actions.organization_id, organizationId),
          eq(contact_bulk_actions.token, token),
        ),
      )
      .for('update')
      .limit(1);
    return row ?? null;
  }

  /**
   * A piece's cursor, in the commit of its contacts (CT1): the new cursor, the changed count added,
   * `last_piece_at` now — and on the last piece `done` with `finished_at`. Guarded on `running`.
   */
  async commitPiece({
    organizationId,
    bulkActionId,
    cursor,
    changedCount,
    isLastPiece,
  }: {
    organizationId: number;
    bulkActionId: number;
    cursor: string | null;
    changedCount: number;
    isLastPiece: boolean;
  }): Promise<void> {
    await this.db()
      .update(contact_bulk_actions)
      .set({
        cursor,
        done_count: sql`${contact_bulk_actions.done_count} + ${changedCount}`,
        last_piece_at: sql`now()`,
        ...(isLastPiece ? { status: 'done' as const, finished_at: sql`now()` } : {}),
      })
      .where(
        and(
          eq(contact_bulk_actions.organization_id, organizationId),
          eq(contact_bulk_actions.id, bulkActionId),
          eq(contact_bulk_actions.status, 'running'),
        ),
      );
  }

  /**
   * Ends a running action `failed`: the resume duty's, for an organization that is no longer active
   * (K12), and a piece's, for a stored filter that no longer reads or names a gone reference
   * (feat-audience CBC3). Answers whether this call moved it.
   */
  async markFailed({
    organizationId,
    bulkActionId,
  }: {
    organizationId: number;
    bulkActionId: number;
  }): Promise<boolean> {
    const rows = await this.db()
      .update(contact_bulk_actions)
      .set({ status: 'failed', finished_at: sql`now()` })
      .where(
        and(
          eq(contact_bulk_actions.organization_id, organizationId),
          eq(contact_bulk_actions.id, bulkActionId),
          eq(contact_bulk_actions.status, 'running'),
        ),
      )
      .returning({ id: contact_bulk_actions.id });
    return rows.length > 0;
  }

  /**
   * Running actions whose last piece is older than `resumeAfterSeconds` (CT2,
   * `idx_contact_bulk_actions_running`), of an organization not soft-deleted, keyset by id — read
   * across organizations on a retention handle, the cutoff on the database clock (K13).
   *
   * @remarks
   * Notes: a soft-deleted organization's rows are left out — its own scope can no longer see them,
   * and they go with its hard delete (`CASCADE`).
   */
  async listStalled({
    resumeAfterSeconds,
    afterBulkActionId,
    limit,
  }: {
    resumeAfterSeconds: number;
    afterBulkActionId: number;
    limit: number;
  }): Promise<ContactBulkActionStalledRow[]> {
    const rows = rowsOf<ContactBulkActionStalledRow>(
      await this.db().execute(sql`
        SELECT b.id, b.organization_id, o.public_id AS organization_public_id,
          ${ORGANIZATION_ACTIVE_CONDITION} AS organization_is_active,
          a.public_id AS channel_account_public_id, b.token, b.action, b.tag, b.selection,
          b.actor_user_public_id, b.cursor
        FROM app.contact_bulk_actions b
        JOIN tenancy.organizations o ON o.id = b.organization_id
        JOIN app.channel_accounts a ON a.organization_id = b.organization_id
          AND a.id = b.channel_account_id
        WHERE b.status = 'running'
          AND b.last_piece_at < now() - make_interval(secs => ${resumeAfterSeconds})
          AND o.deleted_at IS NULL AND b.id > ${afterBulkActionId}
        ORDER BY b.id
        LIMIT ${limit}`),
    );
    return rows.map((row) => ({
      ...row,
      id: Number(row.id),
      organization_id: Number(row.organization_id),
    }));
  }

  /**
   * The hourly clean-up (fix-dm-engine-hardening WC-23, AW3, D23, D52): deletes actions that finished
   * before `cutoff` (90 days ago), at most `maxBatches` batches in this unit of work
   * (`idx_contact_bulk_actions_finished`); a running action is never due. Needs the retention context.
   */
  async deleteFinishedBefore({
    cutoff,
    maxBatches,
  }: {
    cutoff: Date;
    maxBatches: number;
  }): Promise<BatchDeleteResult> {
    return deleteInBatchesByCondition({
      databaseHandle: this.db(),
      table: contact_bulk_actions,
      idColumn: contact_bulk_actions.id,
      whereCondition: finishedBefore(cutoff),
      maxBatches,
      logContext: 'contact-bulk-action-retention',
      tableLabel: 'app.contact_bulk_actions',
    });
  }

  /** Seconds the oldest action finished before `cutoff` is past it — the clean-up's gauge (P92). */
  async readFinishedOverdueSeconds(cutoff: Date): Promise<number> {
    return readOldestOverdueSeconds({
      databaseHandle: this.db(),
      table: contact_bulk_actions,
      column: contact_bulk_actions.finished_at,
      cutoff,
      whereCondition: finishedBefore(cutoff),
    });
  }
}

/** The clean-up's due rows: finished (`done` / `failed`) before `cutoff` (running rows have none). */
function finishedBefore(cutoff: Date) {
  return sql`${contact_bulk_actions.finished_at} < ${cutoff.toISOString()}::timestamptz`;
}

/**
 * {@link ContactBulkActionRepository} bound to a job's organization handle
 * (`runOrganizationScopedWorkerJob`) — the resume duty's `failed`.
 */
export function createWorkerContactBulkActionRepository(
  databaseHandle: WorkerDatabaseHandle,
): ContactBulkActionRepository {
  assertWorkerDatabaseContext(['organization']);
  return new ContactBulkActionRepository(databaseHandle);
}

/**
 * {@link ContactBulkActionRepository} on the retention handle (`runGlobalRetentionWorkerJob`) — the
 * resume duty's cross-organization scan and the hourly clean-up's delete (WC-23).
 */
export function createRetentionContactBulkActionRepository(
  databaseHandle: WorkerDatabaseHandle,
): ContactBulkActionRepository {
  assertWorkerDatabaseContext(['global_retention_cleanup']);
  return new ContactBulkActionRepository(databaseHandle);
}

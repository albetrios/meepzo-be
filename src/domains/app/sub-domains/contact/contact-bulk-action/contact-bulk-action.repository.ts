import { ORGANIZATION_ACTIVE_CONDITION } from '@/domains/app/app-organization-active.repository.js';
import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';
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

/** The row a piece locks: its key, state and committed cursor, and whether it holds a snapshot. */
export type ContactBulkActionLockedRow = Pick<ContactBulkActionRow, 'id' | 'status' | 'cursor'> & {
  /** Whether `selected_contact_ids` is set — a delete's snapshot (feat-audience AU-D34). */
  has_selected_contact_ids: boolean;
};

/** One id of a delete's snapshot a piece picked, with her public id (`null` if her row is gone). */
export interface ContactBulkActionSelectedContact {
  id: number;
  public_id: string | null;
}

/**
 * Drizzle access to `app.contact_bulk_actions` (fix-dm-engine-hardening R11, routes-final § 4
 * CT1–CT2): the row route 21 writes, the cursor each piece commits, the resume duty's scan — and a
 * bulk delete's snapshot, written at the click and read a piece at a time (feat-audience AU-D34).
 *
 * @remarks
 * - **Algorithm:** every single-row statement names `organization_id`; a piece locks its row
 *   `FOR UPDATE` first, so two jobs of one action (a stalled one and its resume) take turns and the
 *   second reads the first's committed cursor. The scan is one keyset read by id across
 *   organizations, the cutoff from the database clock (K13). A delete's piece reads the next ids of
 *   its row's sorted snapshot after the cursor's id — never the whole array into the process; the
 *   snapshot is cleared (`NULL`) in the statement that ends the row `done` or `failed`.
 * - **Failure modes:** none of its own; a CHECK violation would be a caller's bug.
 * - **Side effects:** writes `app.contact_bulk_actions` only; the scan joins
 *   `tenancy.organizations` and `app.channel_accounts` for their public ids and state, the
 *   snapshot's pick `app.contacts` for the picked contacts' public ids (join-only).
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
   * yet, in the route's commit; the kind is one of route 21's actions or `delete`. A delete passes
   * its snapshot as `selectedContactIds` — the contact repository's `ARRAY(SELECT …)` of the matched
   * ids (AU-D34), evaluated inside this one statement. Answers the row's id and how many ids the
   * snapshot holds (`null` without one).
   */
  async insert({
    organizationId,
    channelAccountId,
    token,
    action,
    tag,
    targetTag = null,
    selection,
    selectedContactIds,
    actorUserPublicId,
  }: {
    organizationId: number;
    channelAccountId: number;
    token: string;
    action: ContactBulkActionKind;
    tag: string | null;
    /** `rename_tag`'s new name (CG6); `null` (the default) for every other action. */
    targetTag?: string | null;
    selection: ContactBulkActionSelection;
    /** A delete's snapshot expression; `null` for the tag and pause actions. */
    selectedContactIds: SQL | null;
    actorUserPublicId: string | null;
  }): Promise<{ id: number; selectedContactCount: number | null }> {
    const [row] = await this.db()
      .insert(contact_bulk_actions)
      .values({
        organization_id: organizationId,
        channel_account_id: channelAccountId,
        token,
        action,
        tag,
        target_tag: targetTag,
        selection,
        selected_contact_ids: selectedContactIds,
        actor_user_public_id: actorUserPublicId,
      })
      .returning({
        id: contact_bulk_actions.id,
        selectedContactCount: sql<
          number | null
        >`cardinality(${contact_bulk_actions.selected_contact_ids})`,
      });
    if (row === undefined) throw new Error('contact bulk action insert returned no row');
    return {
      id: row.id,
      selectedContactCount:
        row.selectedContactCount === null ? null : Number(row.selectedContactCount),
    };
  }

  /**
   * The action a piece works, locked `FOR UPDATE` for the piece's commit — whether it holds a
   * snapshot, never the snapshot itself; `null` when there is no row (a tag or pause job added
   * before the flag) — the piece then follows its job's own cursor.
   */
  async lockByToken({
    organizationId,
    token,
  }: {
    organizationId: number;
    token: string;
  }): Promise<ContactBulkActionLockedRow | null> {
    const [row] = await this.db()
      .select({
        id: contact_bulk_actions.id,
        status: contact_bulk_actions.status,
        cursor: contact_bulk_actions.cursor,
        has_selected_contact_ids: sql<boolean>`${contact_bulk_actions.selected_contact_ids} IS NOT NULL`,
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
   * The next ids of a delete's snapshot (feat-audience AU-D34): up to `limit` ids after
   * `afterContactId`, ascending, each with her public id — her row joined by the organization and
   * id, so an id whose row is gone answers `null`. Only ids: the caller locks the live ones. The
   * snapshot is sorted and the cursor moves past every picked id, so a retried or resumed piece
   * neither skips nor repeats one, and an empty answer is the snapshot's end.
   *
   * @remarks
   * Notes (cost): each call unnests the row's whole snapshot — up to
   * `CONTACT_BULK_ACTION_MATCH_MAX_COUNT` (100,000) ids, about 800 KB of `bigint` detoasted — to
   * keep the next `limit` (100) after the cursor, so a full chain of 1,000 pieces reads the array
   * 1,000 times: O(N²/100) ids over the chain. Bounded by the cap and accepted at it (one piece's
   * unnest is far cheaper than its 100 erasures). If the cap grows, read by array position instead
   * (`array_position` of the cursor's id, then a slice of the next `limit`), or move the snapshot to
   * a child table keyed `(bulk_action_id, contact_id)` and keyset it.
   */
  async pickSelectedContacts({
    organizationId,
    bulkActionId,
    afterContactId,
    limit,
  }: {
    organizationId: number;
    bulkActionId: number;
    afterContactId: number;
    limit: number;
  }): Promise<ContactBulkActionSelectedContact[]> {
    const rows = rowsOf<{ id: number | string; public_id: string | null }>(
      await this.db().execute(sql`
        SELECT picked.contact_id AS id, contact.public_id
        FROM (
          SELECT selected.contact_id
          FROM app.contact_bulk_actions b
          CROSS JOIN LATERAL unnest(b.selected_contact_ids) AS selected(contact_id)
          WHERE b.organization_id = ${organizationId} AND b.id = ${bulkActionId}
            AND selected.contact_id > ${afterContactId}
          ORDER BY selected.contact_id
          LIMIT ${limit}
        ) picked
        LEFT JOIN app.contacts contact ON contact.organization_id = ${organizationId}
          AND contact.id = picked.contact_id
        ORDER BY picked.contact_id`),
    );
    return rows.map((row) => ({ id: Number(row.id), public_id: row.public_id }));
  }

  /**
   * A piece's cursor, in the commit of its contacts (CT1): the new cursor, the changed count added,
   * `last_piece_at` now — and on the last piece `done` with `finished_at` and a delete's snapshot
   * cleared (`selected_contact_ids` `NULL` — nothing reads it once the row is not `running`: a stray
   * piece stops on the status check before it would). Guarded on `running`.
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
        ...(isLastPiece
          ? { status: 'done' as const, finished_at: sql`now()`, selected_contact_ids: null }
          : {}),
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
   * Ends a running action `failed`, a delete's snapshot cleared in the same statement
   * (`selected_contact_ids` `NULL` — a failed row erases nobody, and a stray piece stops on the
   * status check before it would read it): the resume duty's, for an organization that is no longer
   * active (K12) or a delete that never started within `CONTACT_BULK_DELETE_START_DEADLINE_SECONDS`
   * (`requireNeverStarted` — guarded on no cursor and nothing done, so a piece that commits first
   * keeps the row running); a piece's, for a stored filter that no longer reads or names a gone
   * reference (feat-audience CBC3) or a delete without its snapshot (AU-D34); and the bulk-deletions
   * route's, when its first piece could not be queued with `RESUME_SWEEPS_ENABLED` off. Answers
   * whether this call moved it.
   */
  async markFailed({
    organizationId,
    bulkActionId,
    requireNeverStarted = false,
  }: {
    organizationId: number;
    bulkActionId: number;
    /** Fail it only while no piece has committed (no cursor, `done_count` 0). */
    requireNeverStarted?: boolean;
  }): Promise<boolean> {
    const rows = await this.db()
      .update(contact_bulk_actions)
      .set({ status: 'failed', finished_at: sql`now()`, selected_contact_ids: null })
      .where(
        and(
          eq(contact_bulk_actions.organization_id, organizationId),
          eq(contact_bulk_actions.id, bulkActionId),
          eq(contact_bulk_actions.status, 'running'),
          ...(requireNeverStarted
            ? [isNull(contact_bulk_actions.cursor), eq(contact_bulk_actions.done_count, 0)]
            : []),
        ),
      )
      .returning({ id: contact_bulk_actions.id });
    return rows.length > 0;
  }

  /**
   * Running actions whose last piece is older than `resumeAfterSeconds` (CT2,
   * `idx_contact_bulk_actions_running`), of an organization not soft-deleted, keyset by id — read
   * across organizations on a retention handle, the cutoffs on the database clock (K13) — each with
   * whether it is a delete that never started (no cursor, nothing done) and began more than
   * `deleteStartDeadlineSeconds` ago: the duty fails that one instead of re-queuing it.
   *
   * @remarks
   * Notes: a soft-deleted organization's rows are left out — its own scope can no longer see them,
   * and they go with its hard delete (`CASCADE`).
   */
  async listStalled({
    resumeAfterSeconds,
    deleteStartDeadlineSeconds,
    afterBulkActionId,
    limit,
  }: {
    resumeAfterSeconds: number;
    /** `CONTACT_BULK_DELETE_START_DEADLINE_SECONDS`: how long a delete may wait for its first piece. */
    deleteStartDeadlineSeconds: number;
    afterBulkActionId: number;
    limit: number;
  }): Promise<ContactBulkActionStalledRow[]> {
    const rows = rowsOf<ContactBulkActionStalledRow>(
      await this.db().execute(sql`
        SELECT b.id, b.organization_id, o.public_id AS organization_public_id,
          ${ORGANIZATION_ACTIVE_CONDITION} AS organization_is_active,
          a.public_id AS channel_account_public_id, b.token, b.action, b.tag, b.target_tag, b.selection,
          b.actor_user_public_id, b.cursor,
          (b.action = 'delete' AND b.cursor IS NULL AND b.done_count = 0
            AND b.started_at < now() - make_interval(secs => ${deleteStartDeadlineSeconds}))
            AS is_delete_past_start_deadline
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

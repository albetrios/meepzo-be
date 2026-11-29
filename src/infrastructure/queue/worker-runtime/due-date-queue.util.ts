import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { getPostgresErrorCode } from '@/shared/utils/infrastructure/postgres-error.util.js';
import {
  REPAIR_DUTY_PIECE_SIZE,
  type RepairDutyContext,
  type RepairDutyOutcome,
  runRepairDutyPieces,
} from './repair-duty.util.js';
import { groupScanRowsByOrganization } from './worker-organization-group.util.js';

/**
 * One due row a due-date queue lists (fix-dm-engine-hardening K11): its id, the time it fell due
 * (the queue's order and cursor) and its organization.
 *
 * @remarks
 * Notes: `dueAt` is whatever the caller's listing orders by — a stored `next_*_at`, or a time a
 * due date is derived from (a wait's start, when every row waits the same length).
 */
export interface DueDateRow {
  id: number;
  dueAt: Date;
  organizationId: number;
  organizationPublicId: string;
}

/** Where a due-date queue's next listing starts: after this row in `(dueAt, id)` order. */
export interface DueDateCursor {
  dueAt: Date;
  id: number;
}

/** One organization's due rows of one listing, in the listing's order. */
export interface DueDateOrganizationGroup<TRow extends DueDateRow> {
  organizationId: number;
  organizationPublicId: string;
  rows: TRow[];
}

/**
 * Works a due-date queue inside one repair duty round (fix-dm-engine-hardening K11, F4, F13): the
 * rows whose due time has passed, oldest due first, in pieces until the round's budget is spent —
 * each piece listed across organizations, then worked one organization at a time.
 *
 * @remarks
 * - **Algorithm:** {@link runRepairDutyPieces} over a `(dueAt, id)` keyset cursor: each piece
 *   calls `listDue` for at most `pieceSize` rows after the cursor (the caller's cross-organization
 *   read, its due test by the database clock), groups them by organization (scan order kept), and
 *   calls `workOrganization` per group — where the caller re-checks and takes each row
 *   `FOR UPDATE SKIP LOCKED` in that organization's own context and answers how many it worked. A
 *   short listing ends the round; a full one moves the cursor past its last row.
 * - **Failure modes:** one organization's error is logged (`failureLogEvent`, ids and counts only)
 *   and skipped — its rows stay due for the next round; a listing error propagates and ends the
 *   round.
 * - **Side effects:** the callbacks'; a warning per failed organization.
 * - **Notes:** the cursor keeps a round moving past rows it listed but left (held by another
 *   transaction, or no longer due when re-checked), so a round never spins on them; the next round
 *   starts from the oldest again. The round's `backlog` is at least the last full piece's size (a
 *   lower bound, no count query). L1: no domain import — the SQL is the caller's.
 */
export async function runDueDateQueue<TRow extends DueDateRow>({
  context,
  pieceSize = REPAIR_DUTY_PIECE_SIZE,
  listDue,
  workOrganization,
  failureLogEvent,
}: {
  context: RepairDutyContext;
  pieceSize?: number;
  listDue: (options: { after: DueDateCursor | null; limit: number }) => Promise<TRow[]>;
  workOrganization: (group: DueDateOrganizationGroup<TRow>) => Promise<number>;
  failureLogEvent: string;
}): Promise<RepairDutyOutcome> {
  return runRepairDutyPieces<DueDateCursor>({
    context,
    runPiece: async (cursor) => {
      const rows = await listDue({ after: cursor, limit: pieceSize });
      const rowsById = new Map(rows.map((row) => [row.id, row]));
      const groups = groupScanRowsByOrganization(
        rows.map((row) => ({
          organizationId: row.organizationId,
          organizationPublicId: row.organizationPublicId,
          rowId: row.id,
        })),
      );
      let done = 0;
      for (const [organizationPublicId, group] of groups) {
        try {
          done += await workOrganization({
            organizationId: group.organizationId,
            organizationPublicId,
            rows: group.rowIds.flatMap((rowId) => {
              const row = rowsById.get(rowId);
              return row === undefined ? [] : [row];
            }),
          });
        } catch (error) {
          logger.warn(
            {
              organizationPublicId,
              rowCount: group.rowIds.length,
              errorName: error instanceof Error ? error.name : typeof error,
              errorCode: getPostgresErrorCode(error) ?? null,
            },
            failureLogEvent,
          );
        }
      }
      const last = rows.at(-1);
      return {
        done,
        size: rows.length,
        nextCursor:
          last === undefined || rows.length < pieceSize ? null : { dueAt: last.dueAt, id: last.id },
      };
    },
  });
}

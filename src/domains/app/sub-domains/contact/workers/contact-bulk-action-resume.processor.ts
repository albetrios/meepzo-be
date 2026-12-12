import {
  REPAIR_DUTY_PIECE_SIZE,
  type RepairDutyContext,
  type RepairDutyOutcome,
  runRepairDutyPieces,
} from '@/infrastructure/queue/worker-runtime/repair-duty.util.js';
import {
  runGlobalRetentionWorkerJob,
  runOrganizationScopedWorkerJob,
} from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { env } from '@/shared/config/env.config.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  CONTACT_BULK_DELETE_START_DEADLINE_SECONDS,
  type ContactBulkActionKind,
} from '@/domains/app/sub-domains/contact/contact.constants.js';
import type { ContactBulkActionQueue } from '@/domains/app/sub-domains/contact/contact.types.js';
import {
  createRetentionContactBulkActionRepository,
  createWorkerContactBulkActionRepository,
} from '@/domains/app/sub-domains/contact/contact-bulk-action/contact-bulk-action.repository.js';
import {
  CONTACT_BULK_ACTION_RESUME_AFTER_SECONDS,
  type ContactBulkActionStalledRow,
} from '@/domains/app/sub-domains/contact/contact-bulk-action/contact-bulk-action.types.js';

/**
 * The repair duty's job name: resume stalled bulk contact actions from their row
 * (fix-dm-engine-hardening R11, CT2, WC-12).
 *
 * @remarks
 * Notes: one of the every-minute repair duties (`INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES`), ungated —
 * it never sends; the backlog alert tier is "repairs and sweeps" (D14).
 */
export const CONTACT_BULK_ACTION_RESUME_JOB_NAME = 'repair-bulk-action-resume';

/** What one stalled row became in the round. */
type ResumeOutcome = 'resumed' | 'failed' | 'skipped';

/**
 * Fails a stalled row in its organization's own scope — its snapshot cleared with it — answering
 * whether this call moved it; with `requireNeverStarted`, only while no piece has committed.
 */
async function failStalledRow({
  row,
  requireNeverStarted,
  runInDatabaseSlot,
}: {
  row: ContactBulkActionStalledRow;
  requireNeverStarted: boolean;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
}): Promise<boolean> {
  return runInDatabaseSlot(() =>
    runOrganizationScopedWorkerJob({
      job: { organizationPublicId: row.organization_public_id },
      processor: (databaseHandle) =>
        createWorkerContactBulkActionRepository(databaseHandle).markFailed({
          organizationId: row.organization_id,
          bulkActionId: row.id,
          requireNeverStarted,
        }),
    }),
  );
}

/**
 * One stalled row's turn: an organization no longer active → `failed` (K12); a delete that never
 * started past its deadline → `failed`, nobody erased (feat-audience AU-D34); else its next piece
 * re-added from the row's committed cursor. A fail that finds the row moved on (finished, or a
 * piece committed meanwhile) is `skipped` — the next round sees it as it is now.
 */
async function settleStalledRow({
  row,
  queue,
  resumedAt,
  runInDatabaseSlot,
}: {
  row: ContactBulkActionStalledRow;
  queue: Pick<ContactBulkActionQueue, 'resumeContactBulkAction'>;
  resumedAt: Date;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
}): Promise<ResumeOutcome> {
  const logFields = {
    organizationPublicId: row.organization_public_id,
    bulkActionToken: row.token,
  };
  if (!row.organization_is_active) {
    const isFailed = await failStalledRow({ row, requireNeverStarted: false, runInDatabaseSlot });
    if (isFailed) logger.info(logFields, 'app.contact.bulk_action.failed_organization_inactive');
    return isFailed ? 'failed' : 'skipped';
  }
  if (row.is_delete_past_start_deadline) {
    const isFailed = await failStalledRow({ row, requireNeverStarted: true, runInDatabaseSlot });
    if (isFailed) logger.warn(logFields, 'app.contact.bulk_action.failed_never_started');
    return isFailed ? 'failed' : 'skipped';
  }
  await queue.resumeContactBulkAction({
    organizationPublicId: row.organization_public_id,
    channelAccountPublicId: row.channel_account_public_id,
    action: row.action as ContactBulkActionKind,
    tag: row.tag,
    targetTag: row.target_tag,
    contactPublicIds: row.selection.contactPublicIds,
    filter: row.selection.filter,
    ...(row.selection.selectedAt === undefined ? {} : { selectedAt: row.selection.selectedAt }),
    actorUserPublicId: row.actor_user_public_id ?? '',
    bulkActionToken: row.token,
    afterContactPublicId: row.cursor,
    resumedAt,
  });
  return 'resumed';
}

/**
 * Re-enqueues every running bulk contact action — a bulk delete included (feat-audience CB7, WC-4)
 * — whose last piece is older than 2 minutes, from the cursor its row committed
 * (fix-dm-engine-hardening R11, routes-final § 4 CT2, WC-12; AC-8); a bulk delete that never
 * started within {@link CONTACT_BULK_DELETE_START_DEADLINE_SECONDS} is failed instead.
 *
 * @remarks
 * - **Algorithm:** off unless `RESUME_SWEEPS_ENABLED`. A repair duty ({@link runRepairDutyPieces}):
 *   each piece reads up to {@link REPAIR_DUTY_PIECE_SIZE} stalled rows across organizations
 *   (retention scope, `idx_contact_bulk_actions_running`, the database clock), the organization
 *   resolved first (K12) — an organization suspended, archived or being erased gets its row
 *   `failed` in its own scope, a soft-deleted one is never listed (its rows go with it). A `delete`
 *   row with no cursor and nothing done whose `started_at` is older than
 *   {@link CONTACT_BULK_DELETE_START_DEADLINE_SECONDS} (15 minutes, the database clock) is ended
 *   `failed` in its own scope, its snapshot cleared, nobody erased (feat-audience AU-D34): its
 *   first piece was never taken — with the flag off the route answered its owner the error, and a
 *   `failed` write that failed too left the row `running` — so starting it now would erase what
 *   the owner was told was not erased; the fail is guarded on no cursor and nothing done, so a
 *   piece that commits first keeps it running. Every other row, after the read's context closed, is
 *   handed to the queue port's `resumeContactBulkAction` with its token, kind, selection (a
 *   delete's click time included) and committed cursor — a job id unique to the round,
 *   deduplicated per action. A resumed delete piece erases from its row's snapshot; one without a
 *   snapshot fails.
 * - **Failure modes:** one row's failure is logged and skipped (it stays stalled for the next
 *   round); a database error on the list ends the round. A queue outage longer than 15 minutes
 *   fails a delete whose first add was lost with the flag on (fail closed: the owner deletes
 *   again).
 * - **Side effects:** a resume job per stalled action; `failed` rows (logged
 *   `app.contact.bulk_action.failed_organization_inactive` / `.failed_never_started`).
 * - **Notes:** safe to run twice at once: a second add of a live resume is deduplicated, and a
 *   piece locks its row before it reads the cursor — a resume that meets a running chain redoes
 *   nothing. A healthy action never stalls: each piece moves `last_piece_at`. The cursor's
 *   keyset keeps a round moving past rows it only re-enqueued.
 */
export async function runContactBulkActionResumeDuty({
  context,
  queue,
  runInDatabaseSlot,
}: {
  context: RepairDutyContext;
  queue: Pick<ContactBulkActionQueue, 'resumeContactBulkAction'>;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
}): Promise<RepairDutyOutcome> {
  if (!env.RESUME_SWEEPS_ENABLED) return { done: 0, backlog: 0 };
  return runRepairDutyPieces<number>({
    context,
    runPiece: async (cursor) => {
      const stalled = await runInDatabaseSlot(() =>
        runGlobalRetentionWorkerJob((databaseHandle) =>
          createRetentionContactBulkActionRepository(databaseHandle).listStalled({
            resumeAfterSeconds: CONTACT_BULK_ACTION_RESUME_AFTER_SECONDS,
            deleteStartDeadlineSeconds: CONTACT_BULK_DELETE_START_DEADLINE_SECONDS,
            afterBulkActionId: cursor ?? 0,
            limit: REPAIR_DUTY_PIECE_SIZE,
          }),
        ),
      );
      let done = 0;
      for (const row of stalled) {
        try {
          const outcome = await settleStalledRow({
            row,
            queue,
            resumedAt: context.now,
            runInDatabaseSlot,
          });
          if (outcome !== 'skipped') done += 1;
        } catch (error) {
          logger.warn(
            {
              error_name: (error as Error | null)?.name,
              organizationPublicId: row.organization_public_id,
              bulkActionToken: row.token,
            },
            'app.contact.bulk_action.resume_failed',
          );
        }
      }
      const last = stalled.at(-1);
      return {
        done,
        size: stalled.length,
        nextCursor: last === undefined || stalled.length < REPAIR_DUTY_PIECE_SIZE ? null : last.id,
      };
    },
  });
}

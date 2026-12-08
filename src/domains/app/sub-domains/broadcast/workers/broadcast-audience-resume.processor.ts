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
import { BROADCAST_AUDIENCE_RESUME_AFTER_SECONDS } from '@/domains/app/sub-domains/broadcast/broadcast.constants.js';
import {
  type BroadcastDutyRow,
  BroadcastRepository,
} from '@/domains/app/sub-domains/broadcast/broadcast.repository.js';
import type { BroadcastAudienceResumeQueuePort } from '@/domains/app/sub-domains/broadcast/broadcast.types.js';

/**
 * The job name of the audience resume duty (fix-dm-engine-hardening R12, WC-11), one repeat job of
 * its own on the repair queue (P94).
 *
 * @remarks
 * Notes: one of the every-minute repair duties (`INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES`), behind the
 * sending gate like the start duty.
 */
export const BROADCAST_AUDIENCE_RESUME_DUTY_JOB_NAME = 'repair-broadcast-audience-resume';

/** A stalled broadcast of an organization no longer active: `cancelled` · `organization_off`. */
async function cancelInactiveOrganizationBroadcast({
  broadcast,
  runInDatabaseSlot,
}: {
  broadcast: BroadcastDutyRow;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
}): Promise<boolean> {
  const isCancelled = await runInDatabaseSlot(() =>
    runOrganizationScopedWorkerJob({
      job: { organizationPublicId: broadcast.organization_public_id },
      processor: (databaseHandle) =>
        new BroadcastRepository(databaseHandle).cancelForOrganizationOff({
          organizationId: Number(broadcast.organization_id),
          broadcastId: Number(broadcast.broadcast_id),
        }),
    }),
  );
  if (isCancelled) {
    logger.info(
      {
        organizationPublicId: broadcast.organization_public_id,
        broadcastPublicId: broadcast.broadcast_public_id,
      },
      'app.broadcast.cancelled_organization_inactive',
    );
  }
  return isCancelled;
}

/**
 * Re-enqueues the audience build of every `sending` broadcast that stalled — no "built" mark and
 * its last piece (or its start) older than 2 minutes — from the cursor its row committed
 * (fix-dm-engine-hardening R12, routes-final § 7 BC1, BC5, WC-11; AC-8). With
 * `RESUME_SWEEPS_ENABLED` off only a lost first piece is re-added (fix-instagram-automation-test-run
 * SN5, D8): a broadcast whose audience was never started, after the same wait.
 *
 * @remarks
 * - **Algorithm:** without the queue port nothing is resumed. Flag off: only the broadcasts whose
 *   audience was never started (no piece committed, no recipient — `isFirstPieceOnly`), their
 *   first piece re-added from the start; an inactive organization's is left as it is (its cancel
 *   stays behind the flag). Flag on: every stalled build, as follows. A repair duty ({@link runRepairDutyPieces}): each piece reads up to {@link REPAIR_DUTY_PIECE_SIZE}
 *   stalled broadcasts across organizations (retention scope, `idx_broadcasts_audience_resume`, the
 *   database clock), the organization resolved first (K12) — an organization suspended, archived
 *   or being erased gets the broadcast `cancelled` · `organization_off` in its own scope (the end
 *   duty settles its waiting recipients), a soft-deleted one is never listed; every other
 *   broadcast, after the read's context closed, is handed to the port's `resumeBroadcastAudience`
 *   with its committed `audience_cursor`.
 * - **Failure modes:** one broadcast's failure is logged and skipped (it stays stalled for the next
 *   round); a database error on the list ends the round.
 * - **Side effects:** a resume job per stalled broadcast; cancelled broadcasts.
 * - **Notes:** this is the repair the start duty and route 75 promised for a lost audience add (F5):
 *   a send-now whose first add failed has no piece yet, so its start time is its clock. Safe to
 *   run twice: a live resume is deduplicated, and a piece locks the broadcast before it reads the
 *   cursor.
 */
export async function runBroadcastAudienceResumeDuty({
  context,
  resumeQueue,
  runInDatabaseSlot,
}: {
  context: RepairDutyContext;
  resumeQueue: BroadcastAudienceResumeQueuePort | undefined;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
}): Promise<RepairDutyOutcome> {
  if (resumeQueue === undefined) return { done: 0, backlog: 0 };
  // SN5: a lost first piece is recovered whatever the flag; the cursor resume stays behind it.
  const isFirstPieceOnly = !env.RESUME_SWEEPS_ENABLED;
  return runRepairDutyPieces<number>({
    context,
    runPiece: async (cursor) => {
      const stalled = await runInDatabaseSlot(() =>
        runGlobalRetentionWorkerJob((databaseHandle) =>
          new BroadcastRepository(databaseHandle).listAudienceToResume({
            resumeAfterSeconds: BROADCAST_AUDIENCE_RESUME_AFTER_SECONDS,
            afterBroadcastId: cursor ?? 0,
            limit: REPAIR_DUTY_PIECE_SIZE,
            isFirstPieceOnly,
          }),
        ),
      );
      let done = 0;
      for (const broadcast of stalled) {
        try {
          if (!broadcast.organization_is_active) {
            if (isFirstPieceOnly) continue;
            if (await cancelInactiveOrganizationBroadcast({ broadcast, runInDatabaseSlot })) {
              done += 1;
            }
            continue;
          }
          await resumeQueue.resumeBroadcastAudience({
            organizationPublicId: broadcast.organization_public_id,
            broadcastPublicId: broadcast.broadcast_public_id,
            channelAccountPublicId: broadcast.channel_account_public_id,
            afterContactPublicId: broadcast.audience_cursor,
            resumedAt: context.now,
          });
          done += 1;
        } catch (error) {
          logger.warn(
            {
              error_name: (error as Error | null)?.name,
              organizationPublicId: broadcast.organization_public_id,
              broadcastPublicId: broadcast.broadcast_public_id,
            },
            'app.broadcast.audience_resume_failed',
          );
        }
      }
      const last = stalled.at(-1);
      return {
        done,
        size: stalled.length,
        nextCursor:
          last === undefined || stalled.length < REPAIR_DUTY_PIECE_SIZE
            ? null
            : Number(last.broadcast_id),
      };
    },
  });
}

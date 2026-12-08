import { captureException } from '@/infrastructure/observability/sentry/sentry.js';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import { runDueDateQueue } from '@/infrastructure/queue/worker-runtime/due-date-queue.util.js';
import type {
  RepairDutyContext,
  RepairDutyOutcome,
} from '@/infrastructure/queue/worker-runtime/repair-duty.util.js';
import {
  runGlobalRetentionWorkerJob,
  runOrganizationScopedWorkerJob,
  type WorkerDatabaseHandle,
} from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { groupScanRowsByOrganization } from '@/infrastructure/queue/worker-runtime/worker-organization-group.util.js';
import { env } from '@/shared/config/env.config.js';
import { MILLISECONDS_PER_DAY } from '@/shared/constants/ttl.constants.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  AUTOMATION_RUN_WAIT_MAX_DAYS,
  AUTOMATION_RUN_WAIT_MAX_MILLISECONDS,
} from '@/domains/app/sub-domains/automation/automation-run/automation-run.constants.js';
import type { AutomationRunService } from '@/domains/app/sub-domains/automation/automation-run/automation-run.service.js';
import { createRetentionAutomationRunRepository } from '@/domains/app/sub-domains/automation/automation-run/automation-run.repository.js';
import { AUTOMATION_RUN_WAIT_EXPIRY_BATCH } from './automation-run-wait-expiry.constants.js';

/**
 * The one run-service step the check drives — `AutomationRunService.cancelExpiredWaitingRuns`.
 *
 * @remarks Structural (not the full `AutomationRunService`) so the processor depends only on the
 * one idempotent method it calls and stays unit-testable with a stub.
 */
export interface AutomationRunWaitExpiryService {
  cancelExpiredWaitingRuns(options: {
    databaseHandle: WorkerDatabaseHandle;
    /** The job's organization scope — the run end's hook passes it on (B-08). */
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    runIds: readonly number[];
    waitingSinceBefore: Date;
  }): Promise<number>;
}

/**
 * Outcome of one check.
 *
 * @remarks `scanned` is the number of runs the scan found still waiting since before the cutoff
 * (at most {@link AUTOMATION_RUN_WAIT_EXPIRY_BATCH}); `cancelled` the ones cancelled — a run that
 * got its answer, moved on or was cancelled in between is left as it is; `failedOrganizationCount`
 * the organizations whose cancel threw.
 */
export interface AutomationRunWaitExpiryResult {
  scanned: number;
  cancelled: number;
  failedOrganizationCount: number;
}

/**
 * The repair duty's job name: the 7-day wait expiry, every minute (fix-dm-engine-hardening AU2,
 * WC-13).
 *
 * @remarks
 * Notes: one of the every-minute repair duties (`INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES`), ungated —
 * it sends nothing; its backlog alert tier is "expiry and clean-ups" (D14: 1 h / 6 h).
 */
export const AUTOMATION_RUN_WAIT_EXPIRY_DUTY_JOB_NAME = 'repair-run-wait-expiry';

/**
 * Ends the runs that have waited 7 days, every minute within the repair duty's budget
 * (fix-dm-engine-hardening AU1–AU3, WC-13, F4): a due-date queue over the waiting runs, oldest wait
 * first, each organization's piece in its own context.
 *
 * @remarks
 * - **Algorithm:** off (`{ done: 0, backlog: 0 }`) unless `SCALED_SWEEPS_ENABLED` — the hourly job
 *   runs instead. {@link runDueDateQueue}: each piece lists up to 500 runs whose
 *   `waiting_since_at + 7 days` has passed by the database's `now()` (retention scope, live
 *   organizations, `idx_automation_runs_waiting_since`), then per organization
 *   `AutomationRunService.expireWaitingRuns` in its `PRINCIPAL_SCOPE.JOB` context
 *   (`runOrganizationScopedWorkerJob`) — her contact, the automation, the run
 *   `FOR UPDATE SKIP LOCKED`, the late-answer hold, then `endRun('wait_expired')`.
 * - **Failure modes:** an organization's failure is logged
 *   (`app.automation_run.wait_expiry_failed`) and its runs stay due; a listing error ends the round.
 * - **Side effects:** the ended runs, their keys, events, logs, the end hook and their waiting
 *   messages cancelled.
 * - **Notes:** the round's backlog goes to `repair_duty_backlog` and the duty's seconds-behind gauge
 *   (K3, D14). Every database unit in the repair worker's limiter slot.
 */
export async function runAutomationRunWaitExpiryDuty({
  context,
  runService,
  runInDatabaseSlot,
}: {
  context: RepairDutyContext;
  runService: Pick<AutomationRunService, 'expireWaitingRuns'>;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
}): Promise<RepairDutyOutcome> {
  if (!env.SCALED_SWEEPS_ENABLED) return { done: 0, backlog: 0 };
  return runDueDateQueue({
    context,
    failureLogEvent: 'app.automation_run.wait_expiry_failed',
    listDue: ({ after, limit }) =>
      runInDatabaseSlot(() =>
        runGlobalRetentionWorkerJob((databaseHandle) =>
          createRetentionAutomationRunRepository(databaseHandle).listWaitExpiryDue({
            after,
            limit,
            waitLimitMilliseconds: AUTOMATION_RUN_WAIT_MAX_MILLISECONDS,
          }),
        ),
      ),
    workOrganization: ({ organizationId, organizationPublicId, rows }) => {
      const runs = rows.map((row) => ({ id: row.id, startedAt: row.startedAt }));
      return runInDatabaseSlot(() =>
        runOrganizationScopedWorkerJob({
          job: { organizationPublicId },
          processor: (databaseHandle) =>
            runService.expireWaitingRuns({
              databaseHandle,
              // The job's own scope, as the context above opened it — the end hook passes it on.
              scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
              organizationId,
              runs,
            }),
        }),
      );
    },
  });
}

/**
 * Cancels every run that has waited more than {@link AUTOMATION_RUN_WAIT_MAX_DAYS} (7) days — for
 * a tap, any message, a follow, an email or a phone (feat-instagram-dm-sending routes-final § 4.B
 * AU30, WC-45 — CHANGED, P99, P100): a scan across organizations, then each organization's cancel in
 * its own context.
 *
 * @remarks
 * - **Algorithm:** a cutoff `now - 7 days`; under the global-retention cleanup context (a
 *   cross-organization read — the sweep arm is in the policy's `USING` only, so it can read but
 *   never update), up to {@link AUTOMATION_RUN_WAIT_EXPIRY_BATCH} runs still `waiting` whose
 *   `waiting_since_at` is before it, longest wait first (`idx_automation_runs_waiting_since`) — a
 *   deleted organization's runs left out (they go with its purge);
 *   then, per organization, `cancelExpiredWaitingRuns` in its own `PRINCIPAL_SCOPE.JOB` context
 *   (`runOrganizationScopedWorkerJob`) — the cancel of an automation delete or a contact erase,
 *   with `wait_expired`: the same condition checked again in the update, **its open-run key deleted in
 *   the same commit** (AU37), one `status_changed` event each, their comment logs `cancelled`, their
 *   waiting messages cancelled through the channel's sending port.
 * - **Failure modes:** an organization's failure is counted, warn-logged and reported to Sentry;
 *   its runs stay due for the next hour. A scan error propagates to BullMQ retry / DLQ.
 * - **Side effects:** the cancelled runs, their run events and comment logs; an `info` log with
 *   counts only — never a trigger or message text (K7).
 * - **Notes:** with `SCALED_SWEEPS_ENABLED` on it does nothing — {@link runAutomationRunWaitExpiryDuty}
 *   ends the runs every minute. Idempotent and safe to skip — the next hour catches up, and a repeat changes
 *   nothing. A run that got its answer just before is not cancelled: it no longer waits, or its new
 *   wait started after the cutoff. The contact can start that automation again (its key is
 *   gone). Nobody is told (WC-45). `now` is injectable for tests.
 */
export async function runAutomationRunWaitExpiryJob({
  runService,
  now = new Date(),
}: {
  runService: AutomationRunWaitExpiryService;
  now?: Date | undefined;
}): Promise<AutomationRunWaitExpiryResult> {
  // fix-dm-engine-hardening AU2: the every-minute repair duty owns the expiry once the flag is on.
  if (env.SCALED_SWEEPS_ENABLED) {
    return { scanned: 0, cancelled: 0, failedOrganizationCount: 0 };
  }
  const waitingSinceBefore = new Date(
    now.getTime() - AUTOMATION_RUN_WAIT_MAX_DAYS * MILLISECONDS_PER_DAY,
  );

  const candidates = await runGlobalRetentionWorkerJob((databaseHandle) =>
    createRetentionAutomationRunRepository(databaseHandle).listWaitExpiryCandidates({
      waitingSinceBefore,
      limit: AUTOMATION_RUN_WAIT_EXPIRY_BATCH,
    }),
  );

  const groups = groupScanRowsByOrganization(
    candidates.map((candidate) => ({
      organizationId: candidate.organizationId,
      organizationPublicId: candidate.organizationPublicId,
      rowId: candidate.runId,
    })),
  );

  let cancelled = 0;
  let failedOrganizationCount = 0;
  for (const [organizationPublicId, group] of groups) {
    try {
      cancelled += await runOrganizationScopedWorkerJob({
        job: { organizationPublicId },
        processor: (databaseHandle) =>
          runService.cancelExpiredWaitingRuns({
            databaseHandle,
            scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
            organizationId: group.organizationId,
            runIds: group.rowIds,
            waitingSinceBefore,
          }),
      });
    } catch (error) {
      failedOrganizationCount += 1;
      logger.warn(
        { error, organizationPublicId, runCount: group.rowIds.length },
        'automation-run-wait-expiry.organization_failed',
      );
      captureException({
        error,
        context: {
          organizationId: organizationPublicId,
          tags: { source: 'automation-run-wait-expiry' },
        },
      });
    }
  }

  if (candidates.length > 0) {
    logger.info(
      { scanned: candidates.length, cancelled, failedOrganizationCount },
      'automation-run-wait-expiry.completed',
    );
  }

  return { scanned: candidates.length, cancelled, failedOrganizationCount };
}

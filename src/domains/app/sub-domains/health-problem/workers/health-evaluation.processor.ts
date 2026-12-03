import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { runGlobalRetentionWorkerJob } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import type { InstagramTaskHandler } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';
import { enqueueInstagramDatabaseTask } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-database-tasks.queue.js';
import { createRetentionHealthProblemRepository } from '@/domains/app/sub-domains/health-problem/health-problem.repository.js';
import type { HealthProblemService } from '@/domains/app/sub-domains/health-problem/health-problem.service.js';
import {
  HEALTH_EVALUATION_JOB_NAME,
  healthEvaluationJobId,
  healthEvaluationTaskInputSchema,
} from '@/domains/app/sub-domains/health-problem/queues/health-evaluation.job.schema.js';

/**
 * The health evaluation's sweep (feat-automation-health HPC3): lists the organizations to evaluate
 * under the retention sweep's arm — a live automation, a connection not revoked or an open episode —
 * and adds one organization-scoped task each (`organizationPublicId`), one per five-minute window.
 *
 * @remarks
 * - **Algorithm:** one cross-organization read, then one enqueue per organization, its job id the
 *   organization and the window — a repeated sweep adds nothing twice.
 * - **Failure modes:** a database or Redis error propagates; the next sweep starts afresh.
 * - **Side effects:** the tasks on `instagram-database-tasks`.
 * - **Notes:** no payload; the tasks run in the organization's job scope.
 */
export async function runHealthEvaluationSweepJob({
  now = new Date(),
  enqueue = enqueueInstagramDatabaseTask,
}: {
  now?: Date;
  enqueue?: typeof enqueueInstagramDatabaseTask;
} = {}): Promise<{ organizationCount: number }> {
  const organizationPublicIds = await runGlobalRetentionWorkerJob((databaseHandle) =>
    createRetentionHealthProblemRepository(databaseHandle).listOrganizationsToEvaluate(),
  );
  for (const organizationPublicId of organizationPublicIds) {
    await enqueue({
      jobName: HEALTH_EVALUATION_JOB_NAME,
      jobId: healthEvaluationJobId({ organizationPublicId, now }),
      organizationPublicId,
      taskInput: {},
    });
  }
  logger.info({ organizationCount: organizationPublicIds.length }, 'app.health_problem.sweep_done');
  return { organizationCount: organizationPublicIds.length };
}

/**
 * The evaluation task's handler (HP3): one organization's evaluation in its job scope — no Meta call.
 *
 * @remarks
 * Algorithm: {@link HealthProblemService.evaluateOrganization}. Failure modes: a database error
 * fails the task (its retries, then the next window). Side effects: the evaluation's. Notes: the
 * counts go to the run log.
 */
export function createHealthEvaluationTaskHandler({
  healthProblemService,
}: {
  healthProblemService: Pick<HealthProblemService, 'evaluateOrganization'>;
}): InstagramTaskHandler {
  return {
    callsMeta: false,
    inputSchema: healthEvaluationTaskInputSchema,
    run: async ({ organizationPublicId }) => {
      const result = await healthProblemService.evaluateOrganization({
        scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
      });
      logger.info({ organizationPublicId, ...result }, 'app.health_problem.evaluated');
    },
  };
}

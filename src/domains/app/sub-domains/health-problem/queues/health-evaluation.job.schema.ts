import { z } from 'zod';
import { MILLISECONDS_PER_MINUTE } from '@/shared/constants/ttl.constants.js';

/**
 * The every-five-minutes sweep of the health evaluation (feat-automation-health HPC3), on the intake
 * queue (no payload): it lists the organizations to evaluate and adds one task each.
 */
export const HEALTH_EVALUATION_SWEEP_JOB_NAME = 'sweep-health-evaluation';

/** One organization's evaluation (HP3) — a task on `instagram-database-tasks` (no Meta call). */
export const HEALTH_EVALUATION_JOB_NAME = 'health-evaluation';

/** The sweep's cron: every five minutes (HP3). */
export const HEALTH_EVALUATION_SWEEP_CRON = '*/5 * * * *';

/** The evaluation task's input: nothing beyond the organization the task carries. */
export const healthEvaluationTaskInputSchema = z.object({}).strict();

/** The parsed input of {@link healthEvaluationTaskInputSchema}. */
export type HealthEvaluationTaskInput = z.infer<typeof healthEvaluationTaskInputSchema>;

/** The length of one sweep's window: an organization's task is added once per window. */
export const HEALTH_EVALUATION_WINDOW_MILLISECONDS = 5 * MILLISECONDS_PER_MINUTE;

/**
 * The evaluation task's job id: one per organization and five-minute window, so a repeated sweep
 * adds nothing twice (safe to repeat, HPC3).
 */
export function healthEvaluationJobId({
  organizationPublicId,
  now,
}: {
  organizationPublicId: string;
  now: Date;
}): string {
  const window = Math.floor(now.getTime() / HEALTH_EVALUATION_WINDOW_MILLISECONDS);
  return `${HEALTH_EVALUATION_JOB_NAME}-${organizationPublicId}-${String(window)}`;
}

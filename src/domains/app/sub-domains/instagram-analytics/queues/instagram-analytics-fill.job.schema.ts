import { z } from 'zod';
import { MILLISECONDS_PER_SECOND } from '@/shared/constants/ttl.constants.js';
import { INSTAGRAM_INTAKE_LOW_PRIORITY } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook.constants.js';

/**
 * Job name of one organization's one-time analytics fill (feat-instagram-insights WC-5, AN4, N-D4)
 * on the database-heavy task queue (`instagram-database-tasks`, S19).
 *
 * @remarks
 * Notes: the key of `instagramSendWork.taskHandlers` the app container registers the handler under;
 * the operator starts it once per organization at release (`pnpm ops:instagram-analytics-fill`).
 */
export const INSTAGRAM_ANALYTICS_FILL_JOB_NAME = 'instagram-analytics-fill';

/** The fill's `taskInput`: nothing — the job's organization is the whole input. Strict. */
export const instagramAnalyticsFillTaskInputSchema = z.object({}).strict();

/** Type inferred from {@link instagramAnalyticsFillTaskInputSchema}. */
export type InstagramAnalyticsFillTaskInput = z.infer<typeof instagramAnalyticsFillTaskInputSchema>;

/**
 * The job id of one organization's fill in one run of the command — the run's nonce in it, so a new
 * run after a failed or finished one is added (the queue keeps finished jobs 7 days and would
 * silently drop a repeated id), while one run never adds an organization twice.
 */
export function instagramAnalyticsFillJobId({
  organizationPublicId,
  runNonce,
}: {
  organizationPublicId: string;
  runNonce: string;
}): string {
  return `${INSTAGRAM_ANALYTICS_FILL_JOB_NAME}-${organizationPublicId}-${runNonce}`;
}

/**
 * Milliseconds between two organizations' fills in one run — the enqueues are spread so a release
 * never starts every organization's fill at once (each fill unit also runs one at a time per process).
 */
export const INSTAGRAM_ANALYTICS_FILL_ENQUEUE_SPACING_MILLISECONDS = 5 * MILLISECONDS_PER_SECOND;

/**
 * BullMQ priority of a fill task on `instagram-database-tasks` — below the queue's other tasks (twice
 * the intake's low priority; a larger number runs later), so a plan change, a month wake, a retry or
 * a bulk contact task never waits behind more than one fill that already started.
 */
export const INSTAGRAM_ANALYTICS_FILL_PRIORITY = 2 * INSTAGRAM_INTAKE_LOW_PRIORITY;

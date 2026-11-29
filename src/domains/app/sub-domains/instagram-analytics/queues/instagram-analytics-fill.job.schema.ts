import { z } from 'zod';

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
 * The job id of one organization's fill — one per organization while it waits or runs, so starting
 * the fill again adds nothing new for an organization still queued.
 */
export function instagramAnalyticsFillJobId(organizationPublicId: string): string {
  return `${INSTAGRAM_ANALYTICS_FILL_JOB_NAME}-${organizationPublicId}`;
}

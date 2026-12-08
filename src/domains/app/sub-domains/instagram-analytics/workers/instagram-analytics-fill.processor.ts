import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import type { InstagramTaskHandler } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';
import type { InstagramAnalyticsService } from '@/domains/app/sub-domains/instagram-analytics/instagram-analytics.service.js';
import { instagramAnalyticsFillTaskInputSchema } from '@/domains/app/sub-domains/instagram-analytics/queues/instagram-analytics-fill.job.schema.js';

/** The tail of this process's fill units — each waits for the one before it. */
let fillUnitTail: Promise<unknown> = Promise.resolve();

/**
 * Runs one fill unit at a time in this process — the fill's own limiter, never the shared Instagram
 * database slots that sending and intake use: a fill month can hold its connection for minutes on a
 * large account, and only one does at once per worker process.
 */
function runOneFillUnitAtATime<T>(callback: () => Promise<T>): Promise<T> {
  const run = fillUnitTail.then(callback, callback);
  fillUnitTail = run.catch(() => undefined);
  return run;
}

/**
 * Runs one organization's one-time analytics fill (feat-instagram-insights WC-5, AN4 — the
 * `instagram-analytics-fill` task): every live Instagram account's past days rebuilt from what is
 * still stored, one month at a time.
 *
 * @remarks
 * - **Algorithm:** in the job's organization scope, each unit of work through the fill's own
 *   one-at-a-time limiter (`analyticsService.fillOrganizationPastDays`, `runInUnit` defaults to it);
 *   then one run-log line for the operator.
 * - **Failure modes:** a database error propagates (the task's one attempt, then the dead letter);
 *   a new run rebuilds every month again — each month's rows are deleted then rebuilt, so nothing is
 *   counted twice. Run it away from an organization's midnight: a commit that started a moment
 *   before it is kept (added), but one whose source row the month's read missed is not rebuilt.
 * - **Side effects:** `app.instagram_analytics_day_counts` rows; one info log with counts only.
 */
export async function runInstagramAnalyticsFillTask({
  analyticsService,
  organizationPublicId,
  runInUnit = runOneFillUnitAtATime,
}: {
  analyticsService: Pick<InstagramAnalyticsService, 'fillOrganizationPastDays'>;
  organizationPublicId: string;
  /** Runs one unit of the fill; the fill's own one-at-a-time limiter unless a test passes one. */
  runInUnit?: <T>(callback: () => Promise<T>) => Promise<T>;
}): Promise<void> {
  const result = await analyticsService.fillOrganizationPastDays({
    scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
    runInUnit,
  });
  logger.info(
    { organizationPublicId, accountCount: result.accountCount, rowCount: result.rowCount },
    'app.instagram_analytics.fill_done',
  );
}

/**
 * The fill's handler on `instagram-database-tasks` (WC-5): calls no Meta, takes an empty strict input.
 *
 * @remarks
 * Notes: channel-neutral wiring stays in the app container (`createAppTaskHandlers`).
 */
export function createInstagramAnalyticsFillTaskHandler({
  analyticsService,
}: {
  analyticsService: Pick<InstagramAnalyticsService, 'fillOrganizationPastDays'>;
}): InstagramTaskHandler {
  return {
    callsMeta: false,
    inputSchema: instagramAnalyticsFillTaskInputSchema,
    run: ({ organizationPublicId }) =>
      runInstagramAnalyticsFillTask({ analyticsService, organizationPublicId }),
  };
}

import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import type { InstagramTaskHandler } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';
import type { InstagramAnalyticsService } from '@/domains/app/sub-domains/instagram-analytics/instagram-analytics.service.js';
import { instagramAnalyticsFillTaskInputSchema } from '@/domains/app/sub-domains/instagram-analytics/queues/instagram-analytics-fill.job.schema.js';

/**
 * Runs one organization's one-time analytics fill (feat-instagram-insights WC-5, AN4 — the
 * `instagram-analytics-fill` task): every live Instagram account's past days rebuilt from what is
 * still stored, written as absolute values.
 *
 * @remarks
 * - **Algorithm:** in the job's organization scope, each unit of work in a database slot
 *   (`analyticsService.fillOrganizationPastDays`); then one run-log line for the operator.
 * - **Failure modes:** a database error propagates (the task's one attempt, then the dead letter);
 *   running it again is safe — the same sources give the same values.
 * - **Side effects:** `app.instagram_analytics_day_counts` rows; one info log with counts only.
 */
export async function runInstagramAnalyticsFillTask({
  analyticsService,
  organizationPublicId,
  runInDatabaseSlot,
}: {
  analyticsService: Pick<InstagramAnalyticsService, 'fillOrganizationPastDays'>;
  organizationPublicId: string;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
}): Promise<void> {
  const result = await analyticsService.fillOrganizationPastDays({
    scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
    runInUnit: runInDatabaseSlot,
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
    run: ({ organizationPublicId, context }) =>
      runInstagramAnalyticsFillTask({
        analyticsService,
        organizationPublicId,
        runInDatabaseSlot: (callback) => context.runInDatabaseSlot(callback),
      }),
  };
}

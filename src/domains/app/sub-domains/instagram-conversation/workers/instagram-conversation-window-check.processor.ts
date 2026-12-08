import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { runGlobalRetentionWorkerJob } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { createRetentionInstagramConversationNoticeRepository } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-notice.repository.js';
import {
  type InstagramConversationNoticeService,
  instagramConversationClosingWindowLookback,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-notice.service.js';
import { INSTAGRAM_CONVERSATION_WINDOW_CHECK_BUDGET_MILLISECONDS } from './instagram-conversation-window-check.constants.js';

/**
 * What one window-closing check did.
 *
 * @remarks
 * Notes: `checkedCount` counts conversations read; `notifiedCount` people told now (0 when every
 * window was told already); `isBudgetSpent` — the rest waits for the next run.
 */
export interface InstagramConversationWindowCheckResult {
  organizationCount: number;
  checkedCount: number;
  notifiedCount: number;
  failedCount: number;
  isBudgetSpent: boolean;
}

/**
 * The team inbox's window-closing check (feat-instagram-inbox WC-9, CV10, ROUTE row R12): every few
 * minutes, each held conversation waiting on the team whose window — the 24-hour or the ad one,
 * whichever ends later (fix-automation-leftovers L-D5) — ends within two hours tells its holder (else
 * the `contact:update` holders), once per window.
 *
 * @remarks
 * - **Algorithm:** one read under the retention sweep arm — the organizations that may hold such a
 *   conversation (`listOrganizationsWithClosingWindows`, a superset: her window's start lives in
 *   `app.contact_activities`, which has no retention arm) — then per organization
 *   `InstagramConversationNoticeService.tellClosingWindows` in its job scope (the exact window),
 *   until the 40 s budget is spent.
 * - **Failure modes:** one organization failing is logged and the rest go on; the first read's error
 *   propagates (the next run reads again).
 * - **Side effects:** notices and emails; log lines with ids and counts only (K2).
 * - **Notes:** rides the intake queue (`instagram-webhook`) like the month notices' check; the
 *   notice's key (`…:<igcv_…>:<window start>`) keeps a repeat run from telling twice.
 */
export async function runInstagramConversationWindowCheckJob({
  notice,
  now = new Date(),
  budgetMilliseconds = INSTAGRAM_CONVERSATION_WINDOW_CHECK_BUDGET_MILLISECONDS,
}: {
  notice: Pick<InstagramConversationNoticeService, 'tellClosingWindows'>;
  now?: Date;
  budgetMilliseconds?: number;
}): Promise<InstagramConversationWindowCheckResult> {
  const startedAt = Date.now();
  const startedAfter = instagramConversationClosingWindowLookback(now);
  const organizationPublicIds = await runGlobalRetentionWorkerJob((databaseHandle) =>
    createRetentionInstagramConversationNoticeRepository(
      databaseHandle,
    ).listOrganizationsWithClosingWindows({ startedAfter }),
  );
  const result: InstagramConversationWindowCheckResult = {
    organizationCount: organizationPublicIds.length,
    checkedCount: 0,
    notifiedCount: 0,
    failedCount: 0,
    isBudgetSpent: false,
  };
  for (const organizationPublicId of organizationPublicIds) {
    if (Date.now() - startedAt > budgetMilliseconds) {
      result.isBudgetSpent = true;
      break;
    }
    try {
      const told = await notice.tellClosingWindows({
        scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
        now,
      });
      result.checkedCount += told.checkedCount;
      result.notifiedCount += told.notifiedCount;
    } catch (error) {
      result.failedCount += 1;
      logger.warn(
        {
          organizationPublicId,
          errorName: error instanceof Error ? error.name : typeof error,
        },
        'app.instagram_conversation.window_check_failed',
      );
    }
  }
  logger.info(result, 'app.instagram_conversation.window_checked');
  return result;
}

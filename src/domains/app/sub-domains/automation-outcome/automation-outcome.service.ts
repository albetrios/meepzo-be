import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { MILLISECONDS_PER_DAY } from '@/shared/constants/ttl.constants.js';
import { INSTAGRAM_WEBHOOK_EVENT_KEEP_DAYS } from '@/shared/constants/instagram.constants.js';
import type { AnalyticsDayCountAdd } from '@/domains/app/app.channel-ports.js';
import { AUTOMATION_RUN_KEEP_DAYS } from '@/domains/app/sub-domains/automation/automation-run/automation-run.constants.js';
import { INSTAGRAM_MESSAGE_KEEP_DAYS } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.constants.js';
import {
  AUTOMATION_OUTCOME_LOOKUP_LIMIT,
  AUTOMATION_OUTCOME_REASONS,
  AUTOMATION_OUTCOMES,
  type AutomationOutcome,
} from './automation-outcome.constants.js';
import {
  type AutomationOutcomeLookupRow,
  type AutomationOutcomeLookupTarget,
  AutomationOutcomeRepository,
  createWorkerAutomationOutcomeRepository,
} from './automation-outcome.repository.js';
import {
  type AutomationOutcomesOutput,
  serializeAutomationOutcomes,
} from './automation-outcome.serializer.js';
import type { AutomationOutcomeCount, AutomationOutcomeEntry } from './automation-outcome.types.js';

/** Whether `reason` is one its outcome takes (AO2) — `''` exactly for an outcome that takes none. */
function isAllowedReason({ outcome, reason }: AutomationOutcomeCount): boolean {
  const reasons = AUTOMATION_OUTCOME_REASONS[outcome];
  return reasons.length === 0 ? reason === '' : reasons.includes(reason);
}

/**
 * The automation-outcome half of the analytics day-count seam (AO3, AO4): adds one source commit's
 * outcomes to today's rows on that commit's own handle — only for an automation's event.
 *
 * @remarks
 * Algorithm: no automation or no outcome → nothing; an outcome whose reason its list does not take
 * is left out with a warning (ids and the values only, K2) — a count must never roll back the
 * source commit that carries it; then one upsert. Failure modes: a database error propagates and
 * rolls the source commit back with it (K1); a statement that wrote no row logs
 * `app.automation_outcome.count_not_written` at error. Side effects: outcome day-count rows. Notes:
 * stateless — `addAnalyticsDayCounts` calls it on the same handle.
 */
export async function addAutomationOutcomeCounts({
  databaseHandle,
  organizationId,
  channelAccountId,
  automationId,
  contactId,
  outcomes,
}: Pick<
  AnalyticsDayCountAdd,
  | 'databaseHandle'
  | 'organizationId'
  | 'channelAccountId'
  | 'automationId'
  | 'contactId'
  | 'outcomes'
>): Promise<void> {
  if (automationId === undefined || automationId === null) return;
  if (outcomes === undefined || outcomes.length === 0) return;
  const allowed = outcomes.filter((entry) => {
    if (AUTOMATION_OUTCOMES.includes(entry.outcome) && isAllowedReason(entry)) return true;
    logger.warn(
      {
        event: 'app.automation_outcome.reason_not_allowed',
        organizationId,
        automationId,
        outcome: entry.outcome,
        reason: entry.reason,
      },
      'An automation outcome carried a reason its list does not take; it was not counted',
    );
    return false;
  });
  if (allowed.length === 0) return;
  const isWritten = await createWorkerAutomationOutcomeRepository(
    databaseHandle as WorkerDatabaseHandle,
  ).addToToday({ organizationId, channelAccountId, automationId, contactId, outcomes: allowed });
  if (!isWritten) {
    logger.error(
      {
        event: 'app.automation_outcome.count_not_written',
        organizationId,
        channelAccountId,
        automationId,
      },
      'A source commit added no automation outcome: its organization row was not visible',
    );
  }
}

/** One merged row as a lookup entry (§ 1.6), the retry hint from the failed message's verdict (AO7). */
function entryOf(row: AutomationOutcomeLookupRow): AutomationOutcomeEntry {
  const isFailed = row.outcome === 'failed';
  return {
    at: row.at,
    automation:
      row.automationPublicId === null
        ? null
        : { publicId: row.automationPublicId, name: row.automationName ?? '' },
    outcome: row.outcome as AutomationOutcome,
    reason: row.reason === '' ? null : row.reason,
    source: row.source,
    runPublicId: row.runPublicId,
    messageType: row.messageType,
    metaError: isFailed ? { code: row.errorCode, subcode: row.errorSubcode } : null,
    retry: isFailed
      ? {
          is_possible: row.verdict === 'retryable',
          why_not: row.verdict === 'retryable' ? null : row.verdict,
        }
      : null,
  };
}

/**
 * The automation outcomes (feat-automation-health routes-final § 1, AO1–AO8): the "why did — or
 * didn't — she get it" lookup for one contact or one comment (routes 1–2), and the one-time fill's
 * rebuild of one account's past days (AO8). The counts' add is {@link addAutomationOutcomeCounts}.
 *
 * @remarks
 * - **Algorithm:** a lookup runs in the caller's unit (the contact or comment service resolved and
 *   checked the target): the four sources merged newest first, at most
 *   {@link AUTOMATION_OUTCOME_LOOKUP_LIMIT} entries plus one to tell `is_truncated`, and the oldest
 *   moment each source still covers (`windows`).
 * - **Failure modes:** a database error propagates.
 * - **Side effects:** a lookup none; the rebuild deletes and inserts one account's month.
 * - **Notes:** reads only (K3) — retrying stays on the failed-messages retry routes; no personal
 *   data beyond what the contact routes already return (K2).
 */
export class AutomationOutcomeService {
  constructor(private readonly repository = new AutomationOutcomeRepository()) {}

  /**
   * One target's outcomes (routes 1–2), in the caller's unit of work.
   *
   * @remarks
   * Algorithm: one merged read of `limit + 1` rows; the extra row only sets `is_truncated`. Failure
   * modes: a database error propagates. Side effects: none.
   */
  async lookup({
    organizationId,
    target,
    now = new Date(),
  }: {
    organizationId: number;
    target: AutomationOutcomeLookupTarget;
    now?: Date;
  }): Promise<AutomationOutcomesOutput> {
    const rows = await this.repository.listLookupRows({
      organizationId,
      target,
      limit: AUTOMATION_OUTCOME_LOOKUP_LIMIT + 1,
    });
    const daysBack = (days: number) => new Date(now.getTime() - days * MILLISECONDS_PER_DAY);
    return serializeAutomationOutcomes({
      entries: rows.slice(0, AUTOMATION_OUTCOME_LOOKUP_LIMIT).map(entryOf),
      isTruncated: rows.length > AUTOMATION_OUTCOME_LOOKUP_LIMIT,
      windows: {
        runsFrom: daysBack(AUTOMATION_RUN_KEEP_DAYS),
        messagesFrom: daysBack(INSTAGRAM_MESSAGE_KEEP_DAYS),
        eventsFrom: daysBack(INSTAGRAM_WEBHOOK_EVENT_KEEP_DAYS),
        commentLogsFrom: daysBack(AUTOMATION_RUN_KEEP_DAYS),
      },
    });
  }

  /**
   * Rebuilds one account's outcome days of one month from what is still kept (AO8) — the analytics
   * one-time fill's outcomes step, on the fill's unit handle.
   *
   * @remarks
   * Algorithm: {@link AutomationOutcomeRepository.rebuildAccountDays}. Failure modes: a database
   * error rolls the month back. Side effects: the account's outcome rows of those days.
   */
  async rebuildAccountDays(input: {
    organizationId: number;
    channelAccountId: number;
    fromDay: string;
    toDay: string;
  }): Promise<number> {
    return this.repository.rebuildAccountDays(input);
  }
}

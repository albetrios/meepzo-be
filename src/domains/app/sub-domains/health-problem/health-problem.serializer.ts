import {
  AUTOMATION_OUTCOMES,
  type AutomationOutcome,
} from '@/domains/app/sub-domains/automation-outcome/automation-outcome.constants.js';
import type { AutomationOutcomeSumRow } from '@/domains/app/sub-domains/automation-outcome/automation-outcome.repository.js';
import type { HealthProblemKind, HealthProblemSubject } from './health-problem.constants.js';
import type { HealthProblemViewRow } from './health-problem.repository.js';
import type {
  AutomationHealthFunnelOutput,
  AutomationHealthReasonCountOutput,
  HealthProblemOutput,
} from './health-problem.types.js';

/** A timestamp as ISO 8601, or `null`. */
function isoOrNull(value: Date | string | null): string | null {
  return value === null ? null : new Date(value).toISOString();
}

/** Shapes one episode as the Health problem object (§ 2.6): public ids only, no personal data (K2). */
export function serializeHealthProblem(row: HealthProblemViewRow): HealthProblemOutput {
  return {
    id: row.public_id,
    subject: row.subject as HealthProblemSubject,
    kind: row.kind as HealthProblemKind,
    automation:
      row.automation_public_id === null
        ? null
        : { id: row.automation_public_id, name: row.automation_name ?? '' },
    channel_account_id: row.channel_account_public_id,
    channel_connection_id: row.channel_connection_public_id,
    detail: row.detail,
    opened_at: new Date(row.opened_at).toISOString(),
    last_seen_at: new Date(row.last_seen_at).toISOString(),
    resolved_at: isoOrNull(row.resolved_at),
    notified_at: isoOrNull(row.notified_at),
    is_open: row.resolved_at === null,
  };
}

/** The outcomes that split by reason (§ 2.6). */
const REASONED_OUTCOMES = ['ignored', 'skipped', 'failed', 'expired'] as const;

/**
 * One period's funnel from the summed outcome rows (§ 2.6, HP9): a count per outcome, the four with
 * reasons split by reason, largest first.
 */
export function serializeAutomationHealthFunnel(
  rows: readonly AutomationOutcomeSumRow[],
): AutomationHealthFunnelOutput {
  const totals = Object.fromEntries(AUTOMATION_OUTCOMES.map((outcome) => [outcome, 0])) as Record<
    AutomationOutcome,
    number
  >;
  const reasons = new Map<AutomationOutcome, Map<string, number>>();
  for (const row of rows) {
    totals[row.outcome] += row.count;
    if (row.reason === '') continue;
    const byReason = reasons.get(row.outcome) ?? new Map<string, number>();
    byReason.set(row.reason, (byReason.get(row.reason) ?? 0) + row.count);
    reasons.set(row.outcome, byReason);
  }
  const split = (
    outcome: (typeof REASONED_OUTCOMES)[number],
  ): AutomationHealthReasonCountOutput => ({
    total: totals[outcome],
    by_reason: [...(reasons.get(outcome) ?? new Map<string, number>()).entries()]
      .map(([reason, count]) => ({ reason, count }))
      .sort((left, right) => right.count - left.count || left.reason.localeCompare(right.reason)),
  });
  return {
    triggered: totals.triggered,
    ignored: split('ignored'),
    sent: totals.sent,
    unknown: totals.unknown,
    skipped: split('skipped'),
    failed: split('failed'),
    expired: split('expired'),
    replied: totals.replied,
  };
}

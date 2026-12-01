import type { AutomationOutcome, AutomationOutcomeSource } from './automation-outcome.constants.js';
import type {
  AutomationOutcomeLookup,
  AutomationOutcomeMetaError,
  AutomationOutcomeRetryHint,
} from './automation-outcome.types.js';

/** One Outcome entry as routes 1–2 answer it (routes-final § 1.6). */
export interface AutomationOutcomeEntryOutput {
  at: string;
  automation: { id: string; name: string } | null;
  outcome: AutomationOutcome;
  reason: string | null;
  source: AutomationOutcomeSource;
  run_id: string | null;
  message_type: string | null;
  meta_error: AutomationOutcomeMetaError | null;
  retry: AutomationOutcomeRetryHint | null;
}

/** The Automation outcomes object (§ 1.6, routes 1–2). */
export interface AutomationOutcomesOutput {
  entries: AutomationOutcomeEntryOutput[];
  is_truncated: boolean;
  windows: {
    runs_from: string;
    messages_from: string;
    events_from: string;
    comment_logs_from: string;
  };
}

/**
 * Shapes one lookup for routes 1–2: the entries newest first, `is_truncated`, and the oldest moment
 * each source still covers — ids are public, times ISO 8601, keys snake_case.
 */
export function serializeAutomationOutcomes(
  lookup: AutomationOutcomeLookup,
): AutomationOutcomesOutput {
  return {
    entries: lookup.entries.map((entry) => ({
      at: entry.at.toISOString(),
      automation:
        entry.automation === null
          ? null
          : { id: entry.automation.publicId, name: entry.automation.name },
      outcome: entry.outcome,
      reason: entry.reason,
      source: entry.source,
      run_id: entry.runPublicId,
      message_type: entry.messageType,
      meta_error: entry.metaError,
      retry: entry.retry,
    })),
    is_truncated: lookup.isTruncated,
    windows: {
      runs_from: lookup.windows.runsFrom.toISOString(),
      messages_from: lookup.windows.messagesFrom.toISOString(),
      events_from: lookup.windows.eventsFrom.toISOString(),
      comment_logs_from: lookup.windows.commentLogsFrom.toISOString(),
    },
  };
}

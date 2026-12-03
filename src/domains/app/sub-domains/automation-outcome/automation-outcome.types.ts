import type { AutomationOutcome, AutomationOutcomeSource } from './automation-outcome.constants.js';

/**
 * One outcome a source commit adds (AO3): the outcome, its reason (`''` for an outcome that takes
 * none, AO2) and how many — one when left out.
 */
export interface AutomationOutcomeCount {
  outcome: AutomationOutcome;
  reason: string;
  count?: number | undefined;
}

/** Meta's error of a failed entry (§ 1.6). */
export interface AutomationOutcomeMetaError {
  code: number | null;
  subcode: number | null;
}

/** Whether a failed entry can be retried, and why not (AO7). */
export interface AutomationOutcomeRetryHint {
  is_possible: boolean;
  why_not: string | null;
}

/**
 * One entry of a lookup before serializing (§ 1.6): when, which automation, the outcome and its
 * reason, where it came from, and a failed message's error and retry hint.
 */
export interface AutomationOutcomeEntry {
  at: Date;
  automation: { publicId: string; name: string } | null;
  outcome: AutomationOutcome;
  reason: string | null;
  source: AutomationOutcomeSource;
  runPublicId: string | null;
  messageType: string | null;
  metaError: AutomationOutcomeMetaError | null;
  retry: AutomationOutcomeRetryHint | null;
}

/** The oldest moment each lookup source still covers (§ 1.6 `windows`). */
export interface AutomationOutcomeWindows {
  runsFrom: Date;
  messagesFrom: Date;
  eventsFrom: Date;
  commentLogsFrom: Date;
}

/** A lookup's answer before serializing (routes 1–2). */
export interface AutomationOutcomeLookup {
  entries: AutomationOutcomeEntry[];
  isTruncated: boolean;
  windows: AutomationOutcomeWindows;
}

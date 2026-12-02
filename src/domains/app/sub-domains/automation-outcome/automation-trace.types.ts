/** One step of a trace (feat-never-silent routes-final § 1, TR2), in the order an event passes them. */
export const AUTOMATION_TRACE_STEPS = [
  'received',
  'matched',
  'allowed',
  'started',
  'public_reply',
  'opening_dm',
  'replied',
] as const;

/** One value of {@link AUTOMATION_TRACE_STEPS}. */
export type AutomationTraceStepName = (typeof AUTOMATION_TRACE_STEPS)[number];

/** How far an event got at one step (TR2): passed it, stopped there, never got there, or we cannot tell. */
export type AutomationTraceStepState = 'passed' | 'stopped' | 'not_reached' | 'unknown';

/** One step of a trace before serialization. */
export interface AutomationTraceStep {
  step: AutomationTraceStepName;
  state: AutomationTraceStepState;
  /** The stored reason code (K3) — an outcome, comment-log or send reason; `null` when none applies. */
  reason: string | null;
  /** A stable fix code the frontend renders (`check_keywords`, `reconnect`, …), or `null`. */
  fix: string | null;
  at: Date | null;
  /** Meta's numeric error on a refused send (AC-1, "with Meta's code"), else `null`. */
  metaError: { code: number | null; subcode: number | null } | null;
}

/**
 * One comment log with what the trace needs from its run, its opening message and her last DM
 * (TR2) — read in one statement by `AutomationOutcomeRepository.listTraceLogs`.
 */
export interface AutomationTraceLogRow {
  createdAt: Date;
  instagramCommentId: string;
  instagramMediaId: string;
  commentOccurredAt: Date | null;
  overallStatus: string;
  ignoredReason: string | null;
  automationPublicId: string | null;
  automationName: string | null;
  runPublicId: string | null;
  publicReplyStatus: string;
  publicReplySkipReason: string | null;
  publicReplyAt: Date | null;
  openingDmStatus: string;
  openingDmAt: Date | null;
  /** The opening message's status (`sent`, `skipped`, `failed`, `expired`, `waiting`, …), or `null`. */
  messageStatus: string | null;
  messageReason: string | null;
  /** The opening message's last attempt's result group and Meta codes, or `null`. */
  resultGroup: string | null;
  errorCode: number | null;
  errorSubcode: number | null;
  /** Her last DM, story reply or tap — `replied` passes when it is after the opening DM. */
  lastDirectMessageReceivedAt: Date | null;
}

/** The comment a comment trace starts from (the comment inbox row the comment service resolved). */
export interface AutomationTraceComment {
  publicId: string;
  instagramCommentId: string;
  instagramMediaId: string;
  text: string | null;
  commentedAt: Date;
}

/** One automation of a trace: its public id and its name at the time. */
export interface AutomationTraceAutomation {
  id: string;
  name: string;
}

/** Route 1's answer (routes-final 1.6, rev 2 — no `found_by`, N-D18). */
export interface AutomationCommentTraceOutput {
  subject: 'comment';
  comment: { id: string; media_id: string; text: string | null; commented_at: string };
  automation: AutomationTraceAutomation | null;
  run_id: string | null;
  steps: Array<{
    step: AutomationTraceStepName;
    state: AutomationTraceStepState;
    reason: string | null;
    fix: string | null;
    at: string | null;
    meta_error: { code: number | null; subcode: number | null } | null;
  }>;
  outcome: AutomationTraceStepState;
  window: { kept_from: string };
  is_older_than_kept: boolean;
}

/**
 * One automation message of hers outside a comment run (TR5) — read by
 * `AutomationOutcomeRepository.listTraceMessages`.
 */
export interface AutomationTraceMessageRow {
  at: Date;
  automationPublicId: string | null;
  automationName: string | null;
  runPublicId: string | null;
  messageType: string;
  status: string;
  reason: string | null;
  resultGroup: string | null;
  errorCode: number | null;
  errorSubcode: number | null;
}

/**
 * One entry of route 2's answer (TR5, TR6): a comment's trace without the comment text, or one of
 * her automation messages outside a comment run with how it ended.
 */
export type AutomationContactTraceEntry =
  | {
      kind: 'comment';
      at: string;
      instagram_comment_id: string;
      media_id: string;
      automation: AutomationTraceAutomation | null;
      run_id: string | null;
      steps: AutomationCommentTraceOutput['steps'];
      outcome: AutomationTraceStepState;
    }
  | {
      kind: 'message';
      at: string;
      automation: AutomationTraceAutomation | null;
      run_id: string | null;
      message_type: string;
      state: AutomationTraceStepState;
      reason: string | null;
      fix: string | null;
      meta_error: { code: number | null; subcode: number | null } | null;
    };

/** Route 2's answer (routes-final 1.6, TR5): her comments' traces, newest first, capped. */
export interface AutomationContactTraceOutput {
  subject: 'contact';
  contact_id: string;
  entries: AutomationContactTraceEntry[];
  is_truncated: boolean;
  window: { kept_from: string };
}

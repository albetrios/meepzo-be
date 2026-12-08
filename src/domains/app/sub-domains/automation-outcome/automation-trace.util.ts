import type {
  AutomationTraceLogRow,
  AutomationTraceStep,
  AutomationTraceStepName,
  AutomationTraceStepState,
} from './automation-trace.types.js';

/** The comment gate's reasons — the run never started because of her or the comment (TR2 `allowed`). */
const GATE_REASONS: ReadonlySet<string> = new Set([
  'own_comment',
  'thread_reply_off',
  'contact_excluded',
  'opted_out',
  'waiting_for_other_email',
]);

/**
 * The fix code for a stopped step's reason (TR2) — a stable code the frontend renders; `null` when
 * the stop is expected (a once rule) or nothing the owner can change (she blocked the account).
 */
const FIX_OF_REASON: Readonly<Record<string, string>> = {
  nothing_matched: 'check_keywords',
  no_record: 'check_live_comment_automation',
  thread_reply_off: 'turn_on_thread_replies',
  contact_excluded: 'resume_contact',
  window_closed: 'reply_within_window',
  wrong_permission: 'reconnect',
  login_expired: 'reconnect',
  access_off: 'allow_message_access',
  account_not_shared: 'reconnect',
  conversation_owned_elsewhere: 'check_conversation_routing',
  plan_limit: 'upgrade_plan',
  plan_feature_off: 'upgrade_plan',
};

/**
 * The fix code of a reason (TR2), or `null` (feat-never-silent routes-final § 1).
 *
 * @remarks
 * Pure; the map is the one place a reason gets its fix, so the trace and the diagnostics agree.
 */
export function automationTraceFixOf(reason: string | null): string | null {
  return reason === null ? null : (FIX_OF_REASON[reason] ?? null);
}

/** One step with its fix derived from its reason. */
function step({
  name,
  state,
  reason = null,
  at = null,
  metaError = null,
}: {
  name: AutomationTraceStepName;
  state: AutomationTraceStepState;
  reason?: string | null;
  at?: Date | null;
  metaError?: AutomationTraceStep['metaError'];
}): AutomationTraceStep {
  return {
    step: name,
    state,
    reason,
    fix: state === 'stopped' ? automationTraceFixOf(reason) : null,
    at,
    metaError,
  };
}

/** Meta's code on a log's opening DM (AC-1), or `null` when it stored none. */
function metaErrorOf(log: AutomationTraceLogRow): AutomationTraceStep['metaError'] {
  return log.errorCode === null && log.errorSubcode === null
    ? null
    : { code: log.errorCode, subcode: log.errorSubcode };
}

/** The steps after `from`, all `not_reached`. */
function notReachedFrom(from: AutomationTraceStepName): AutomationTraceStep[] {
  const order: AutomationTraceStepName[] = [
    'matched',
    'allowed',
    'started',
    'public_reply',
    'opening_dm',
    'replied',
  ];
  return order.slice(order.indexOf(from)).map((name) => step({ name, state: 'not_reached' }));
}

/** The opening DM's step from its message, else from the log's own step status. */
function openingDmStep(log: AutomationTraceLogRow): AutomationTraceStep {
  const at = log.openingDmAt;
  switch (log.messageStatus) {
    case 'sent':
      return step({ name: 'opening_dm', state: 'passed', at });
    case 'skipped':
    case 'expired':
      return step({
        name: 'opening_dm',
        state: 'stopped',
        reason: log.messageReason,
        at,
        metaError: metaErrorOf(log),
      });
    case 'failed':
      return step({
        name: 'opening_dm',
        state: 'stopped',
        reason: log.resultGroup ?? log.messageReason,
        at,
        metaError: metaErrorOf(log),
      });
    case 'unknown':
      return step({ name: 'opening_dm', state: 'unknown', reason: 'no_answer', at });
    case null:
      break;
    default:
      return step({ name: 'opening_dm', state: 'not_reached', reason: 'in_progress' });
  }
  if (log.openingDmStatus === 'sent') return step({ name: 'opening_dm', state: 'passed', at });
  if (log.overallStatus === 'cancelled') {
    return step({ name: 'opening_dm', state: 'stopped', reason: 'run_cancelled' });
  }
  return step({ name: 'opening_dm', state: 'not_reached' });
}

/** The public reply's step from the log (`off` = not used by the automation). */
function publicReplyStep(log: AutomationTraceLogRow): AutomationTraceStep {
  const at = log.publicReplyAt;
  switch (log.publicReplyStatus) {
    case 'sent':
    case 'done':
      return step({ name: 'public_reply', state: 'passed', at });
    case 'skipped':
    case 'failed':
    case 'expired':
      return step({
        name: 'public_reply',
        state: 'stopped',
        reason: log.publicReplySkipReason,
        at,
      });
    case 'unknown':
      return step({ name: 'public_reply', state: 'unknown', reason: 'no_answer', at });
    case 'off':
      return step({ name: 'public_reply', state: 'not_reached', reason: 'not_used' });
    default:
      return step({ name: 'public_reply', state: 'not_reached', reason: 'in_progress' });
  }
}

/**
 * The trace of one comment (feat-never-silent routes-final § 1, TR2–TR4): received → matched →
 * allowed → started → public reply → opening DM → replied, each passed, stopped, not reached or
 * unknown, from stored rows only.
 *
 * @remarks
 * Pure. `log` is the comment's chosen log (not an `comment_already_answered` one): `null` with the
 * comment still kept means nothing was recorded (no live comment automation then, or before
 * feat-never-silent — `no_record`); `nothing_matched` stops at `matched`; an `ignored` reason stops at
 * `allowed` (the gate) or `started` (a hold); a started run reads its public reply, opening DM and
 * whether she wrote back after the DM.
 */
export function buildAutomationCommentTraceSteps({
  commentedAt,
  log,
}: {
  commentedAt: Date;
  log: AutomationTraceLogRow | null;
}): AutomationTraceStep[] {
  const received = step({ name: 'received', state: 'passed', at: commentedAt });
  if (log === null) {
    return [
      received,
      step({ name: 'matched', state: 'unknown', reason: 'no_record' }),
      ...notReachedFrom('allowed'),
    ];
  }
  if (log.overallStatus === 'nothing_matched') {
    return [
      received,
      step({ name: 'matched', state: 'stopped', reason: 'nothing_matched', at: log.createdAt }),
      ...notReachedFrom('allowed'),
    ];
  }
  const matched = step({ name: 'matched', state: 'passed', at: log.createdAt });
  if (log.overallStatus === 'ignored') {
    const reason = log.ignoredReason;
    if (reason !== null && GATE_REASONS.has(reason)) {
      return [
        received,
        matched,
        step({ name: 'allowed', state: 'stopped', reason, at: log.createdAt }),
        ...notReachedFrom('started'),
      ];
    }
    return [
      received,
      matched,
      step({ name: 'allowed', state: 'passed' }),
      step({ name: 'started', state: 'stopped', reason, at: log.createdAt }),
      ...notReachedFrom('public_reply'),
    ];
  }
  const opening = openingDmStep(log);
  const isReplied =
    opening.state === 'passed' &&
    log.openingDmAt !== null &&
    log.lastDirectMessageReceivedAt !== null &&
    log.lastDirectMessageReceivedAt.getTime() > log.openingDmAt.getTime();
  return [
    received,
    matched,
    step({ name: 'allowed', state: 'passed' }),
    step({ name: 'started', state: 'passed', at: log.createdAt }),
    publicReplyStep(log),
    opening,
    isReplied
      ? step({ name: 'replied', state: 'passed', at: log.lastDirectMessageReceivedAt })
      : step({ name: 'replied', state: 'not_reached' }),
  ];
}

/**
 * The trace's one-word outcome (TR2): the state of the last step that is not `not_reached` — a
 * stopped or unknown step, or `passed` when every reached step passed.
 *
 * @remarks
 * Pure.
 */
export function automationTraceOutcomeOf(
  steps: readonly AutomationTraceStep[],
): AutomationTraceStepState {
  const blocking = steps.find((each) => each.state === 'stopped' || each.state === 'unknown');
  return blocking?.state ?? 'passed';
}

/**
 * How one message outside a comment run ended (TR5): sent passes; skipped, failed or expired stops
 * with its reason (a failure's result group); unknown is unknown; anything else is still in progress.
 *
 * @remarks
 * Pure.
 */
export function automationTraceMessageStateOf({
  status,
  reason,
  resultGroup,
}: {
  status: string;
  reason: string | null;
  resultGroup: string | null;
}): { state: AutomationTraceStepState; reason: string | null } {
  if (status === 'sent') return { state: 'passed', reason: null };
  if (status === 'failed') return { state: 'stopped', reason: resultGroup ?? reason };
  if (status === 'skipped' || status === 'expired') return { state: 'stopped', reason };
  if (status === 'unknown') return { state: 'unknown', reason: 'no_answer' };
  return { state: 'not_reached', reason: 'in_progress' };
}

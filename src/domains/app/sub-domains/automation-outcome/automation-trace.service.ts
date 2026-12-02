import { MILLISECONDS_PER_DAY } from '@/shared/constants/ttl.constants.js';
import { AUTOMATION_RUN_KEEP_DAYS } from '@/domains/app/sub-domains/automation/automation-run/automation-run.constants.js';
import { AutomationOutcomeRepository } from './automation-outcome.repository.js';
import type {
  AutomationCommentTraceOutput,
  AutomationContactTraceEntry,
  AutomationContactTraceOutput,
  AutomationTraceComment,
  AutomationTraceLogRow,
  AutomationTraceStep,
} from './automation-trace.types.js';
import {
  automationTraceFixOf,
  automationTraceMessageStateOf,
  automationTraceOutcomeOf,
  buildAutomationCommentTraceSteps,
} from './automation-trace.util.js';

/**
 * How many entries a contact trace returns (TR5).
 *
 * @remarks
 * Rationale: one person's 90 days rarely hold more, and the route has no paging. Consequences of
 * change: larger → a longer answer; smaller → older entries need the comment trace. Last reviewed:
 * 2026-12-02.
 */
export const AUTOMATION_CONTACT_TRACE_LIMIT = 20;

/** How many logs one comment's read takes: its chosen log plus the ones other automations answered. */
const COMMENT_LOG_READ_LIMIT = 20;

/** A step as the routes return it. */
function serializeStep(step: AutomationTraceStep): AutomationCommentTraceOutput['steps'][number] {
  return {
    step: step.step,
    state: step.state,
    reason: step.reason,
    fix: step.fix,
    at: step.at === null ? null : step.at.toISOString(),
    meta_error: step.metaError,
  };
}

/** A comment's chosen log: the one no other automation answered (one per comment, AU28). */
function chosenLogOf(logs: readonly AutomationTraceLogRow[]): AutomationTraceLogRow | null {
  return logs.find((log) => log.ignoredReason !== 'comment_already_answered') ?? null;
}

/** The log's automation, as the trace shows it. */
function automationOf(
  log: AutomationTraceLogRow | null,
): AutomationCommentTraceOutput['automation'] {
  const automationPublicId = log?.automationPublicId ?? null;
  return automationPublicId === null
    ? null
    : { id: automationPublicId, name: log?.automationName ?? '' };
}

/**
 * The automation trace (feat-never-silent routes-final § 1, TR1–TR6): "why did — or didn't — this
 * comment get a DM", step by step, and one contact's recent traces — built only from stored rows.
 *
 * @remarks
 * - **Algorithm:** a comment trace reads the comment's logs (`listTraceLogs`), takes the chosen one
 *   and builds the steps ({@link buildAutomationCommentTraceSteps}); a comment older than the runs'
 *   keep time answers `is_older_than_kept`. A contact trace reads her logs and her messages outside
 *   comment runs, merges them newest first and caps them at {@link AUTOMATION_CONTACT_TRACE_LIMIT}.
 * - **Failure modes:** a database error propagates.
 * - **Side effects:** none — no write, no send, no Meta call (K1).
 * - **Notes:** runs in the caller's unit (the comment or contact service resolved and checked the
 *   target); the contact trace carries no comment text (TR6).
 */
export class AutomationTraceService {
  constructor(private readonly repository = new AutomationOutcomeRepository()) {}

  /**
   * One comment's trace (route 1).
   *
   * @remarks
   * Algorithm: the comment's logs, the chosen one, the steps. Failure modes: a database error
   * propagates. Side effects: none.
   */
  async traceComment({
    organizationId,
    comment,
    now = new Date(),
  }: {
    organizationId: number;
    comment: AutomationTraceComment;
    now?: Date;
  }): Promise<AutomationCommentTraceOutput> {
    const keptFrom = new Date(now.getTime() - AUTOMATION_RUN_KEEP_DAYS * MILLISECONDS_PER_DAY);
    const logs = await this.repository.listTraceLogs({
      organizationId,
      target: { kind: 'comment', instagramCommentId: comment.instagramCommentId },
      limit: COMMENT_LOG_READ_LIMIT,
    });
    const log = chosenLogOf(logs);
    const steps = buildAutomationCommentTraceSteps({ commentedAt: comment.commentedAt, log });
    return {
      subject: 'comment',
      comment: {
        id: comment.publicId,
        media_id: comment.instagramMediaId,
        text: comment.text,
        commented_at: comment.commentedAt.toISOString(),
      },
      automation: automationOf(log),
      run_id: log?.runPublicId ?? null,
      steps: steps.map(serializeStep),
      outcome: automationTraceOutcomeOf(steps),
      window: { kept_from: keptFrom.toISOString() },
      is_older_than_kept: comment.commentedAt.getTime() < keptFrom.getTime(),
    };
  }

  /**
   * One contact's recent traces (route 2): her comments' traces (no text) and her automation
   * messages outside comment runs, newest first, capped.
   *
   * @remarks
   * Algorithm: both reads take `limit + 1` so the merged list can tell `is_truncated`. Failure
   * modes: a database error propagates. Side effects: none.
   */
  async traceContact({
    organizationId,
    contactId,
    contactPublicId,
    automationId,
    limit = AUTOMATION_CONTACT_TRACE_LIMIT,
    now = new Date(),
  }: {
    organizationId: number;
    contactId: number;
    contactPublicId: string;
    /** One automation's only (route 2's filter). */
    automationId?: number | undefined;
    limit?: number;
    now?: Date;
  }): Promise<AutomationContactTraceOutput> {
    const keptFrom = new Date(now.getTime() - AUTOMATION_RUN_KEEP_DAYS * MILLISECONDS_PER_DAY);
    const [logs, messages] = [
      await this.repository.listTraceLogs({
        organizationId,
        target: { kind: 'contact', contactId, automationId },
        limit: limit + 1,
      }),
      await this.repository.listTraceMessages({
        organizationId,
        contactId,
        automationId,
        limit: limit + 1,
      }),
    ];
    const commentEntries = logs.map((log) => {
      const steps = buildAutomationCommentTraceSteps({
        commentedAt: log.commentOccurredAt ?? log.createdAt,
        log,
      });
      return {
        sortAt: log.createdAt,
        entry: {
          kind: 'comment' as const,
          at: log.createdAt.toISOString(),
          instagram_comment_id: log.instagramCommentId,
          media_id: log.instagramMediaId,
          automation: automationOf(log),
          run_id: log.runPublicId,
          steps: steps.map(serializeStep),
          outcome: automationTraceOutcomeOf(steps),
        },
      };
    });
    const messageEntries = messages.map((message) => {
      const { state, reason } = automationTraceMessageStateOf(message);
      return {
        sortAt: message.at,
        entry: {
          kind: 'message' as const,
          at: message.at.toISOString(),
          automation:
            message.automationPublicId === null
              ? null
              : { id: message.automationPublicId, name: message.automationName ?? '' },
          run_id: message.runPublicId,
          message_type: message.messageType,
          state,
          reason,
          fix: state === 'stopped' ? automationTraceFixOf(reason) : null,
          meta_error:
            message.errorCode === null && message.errorSubcode === null
              ? null
              : { code: message.errorCode, subcode: message.errorSubcode },
        },
      };
    });
    const merged = [...commentEntries, ...messageEntries].sort(
      (left, right) => right.sortAt.getTime() - left.sortAt.getTime(),
    );
    const entries: AutomationContactTraceEntry[] = merged.slice(0, limit).map((each) => each.entry);
    return {
      subject: 'contact',
      contact_id: contactPublicId,
      entries,
      is_truncated: merged.length > limit,
      window: { kept_from: keptFrom.toISOString() },
    };
  }
}

import { describe, expect, it } from 'vitest';
import type { AutomationTraceLogRow } from '@/domains/app/sub-domains/automation-outcome/automation-trace.types.js';
import {
  automationTraceFixOf,
  automationTraceMessageStateOf,
  automationTraceOutcomeOf,
  buildAutomationCommentTraceSteps,
} from '@/domains/app/sub-domains/automation-outcome/automation-trace.util.js';

const COMMENTED_AT = new Date('2026-12-02T09:00:00.000Z');
const LOGGED_AT = new Date('2026-12-02T09:00:02.000Z');
const DM_AT = new Date('2026-12-02T09:00:05.000Z');

/** One chosen comment log; every field may be overridden. */
function log(overrides: Partial<AutomationTraceLogRow> = {}): AutomationTraceLogRow {
  return {
    createdAt: LOGGED_AT,
    instagramCommentId: '17800000000000001',
    instagramMediaId: '17900000000000001',
    commentOccurredAt: COMMENTED_AT,
    overallStatus: 'completed',
    ignoredReason: null,
    automationPublicId: 'aut_k3j9x2m8q4w7e1r5t6y0u',
    automationName: 'Price list',
    runPublicId: 'run_p0o9i8u7y6t5r4e3w2q1a',
    publicReplyStatus: 'off',
    publicReplySkipReason: null,
    publicReplyAt: null,
    openingDmStatus: 'sent',
    openingDmAt: DM_AT,
    messageStatus: 'sent',
    messageReason: null,
    resultGroup: null,
    errorCode: null,
    errorSubcode: null,
    lastDirectMessageReceivedAt: null,
    ...overrides,
  };
}

/** The steps as `[step, state, reason]`. */
function shape(entry: AutomationTraceLogRow | null) {
  return buildAutomationCommentTraceSteps({ commentedAt: COMMENTED_AT, log: entry }).map((each) => [
    each.step,
    each.state,
    each.reason,
  ]);
}

/**
 * The comment trace's steps (feat-never-silent routes-final § 1, TR2–TR4): from stored rows only —
 * no record, nothing matched, the gate, a hold, a started run's public reply, opening DM and her
 * reply — each with its fix code, and the one-word outcome.
 */
describe('the automation comment trace', () => {
  it('says matched is unknown when nothing was recorded (no_record)', () => {
    expect(shape(null)[1]).toEqual(['matched', 'unknown', 'no_record']);
    expect(
      shape(null)
        .slice(2)
        .every(([, state]) => state === 'not_reached'),
    ).toBe(true);
  });

  it('stops at matched for a comment no automation matched, with the check_keywords fix', () => {
    const steps = buildAutomationCommentTraceSteps({
      commentedAt: COMMENTED_AT,
      log: log({ overallStatus: 'nothing_matched', automationPublicId: null }),
    });
    expect(steps[1]).toMatchObject({
      state: 'stopped',
      reason: 'nothing_matched',
      fix: 'check_keywords',
    });
    expect(automationTraceOutcomeOf(steps)).toBe('stopped');
  });

  it('stops at allowed for a gate reason and at started for a hold', () => {
    expect(shape(log({ overallStatus: 'ignored', ignoredReason: 'contact_excluded' }))[2]).toEqual([
      'allowed',
      'stopped',
      'contact_excluded',
    ]);
    const held = shape(log({ overallStatus: 'ignored', ignoredReason: 'once_per_post' }));
    expect(held[2]).toEqual(['allowed', 'passed', null]);
    expect(held[3]).toEqual(['started', 'stopped', 'once_per_post']);
  });

  it('passes every step for a sent DM she answered after it', () => {
    const steps = buildAutomationCommentTraceSteps({
      commentedAt: COMMENTED_AT,
      log: log({ lastDirectMessageReceivedAt: new Date(DM_AT.getTime() + 60_000) }),
    });
    expect(steps.map((each) => each.state)).toEqual([
      'passed',
      'passed',
      'passed',
      'passed',
      'not_reached',
      'passed',
      'passed',
    ]);
    expect(steps[4]?.reason).toBe('not_used');
    expect(automationTraceOutcomeOf(steps)).toBe('passed');
  });

  it("names Meta's refusal at the opening DM, with its fix", () => {
    const steps = buildAutomationCommentTraceSteps({
      commentedAt: COMMENTED_AT,
      log: log({
        messageStatus: 'skipped',
        messageReason: 'window_closed',
        openingDmStatus: 'skipped',
      }),
    });
    expect(steps[5]).toMatchObject({
      state: 'stopped',
      reason: 'window_closed',
      fix: 'reply_within_window',
    });
    const failed = shape(
      log({
        messageStatus: 'failed',
        resultGroup: 'wrong_permission',
        messageReason: 'wrong_permission',
      }),
    );
    expect(failed[5]).toEqual(['opening_dm', 'stopped', 'wrong_permission']);
    // Meta's code rides on the refused step (AC-1, "with Meta's code").
    const refused = buildAutomationCommentTraceSteps({
      commentedAt: COMMENTED_AT,
      log: log({
        messageStatus: 'skipped',
        messageReason: 'conversation_owned_elsewhere',
        errorCode: 100,
        errorSubcode: 2_534_037,
      }),
    });
    expect(refused[5]).toMatchObject({
      state: 'stopped',
      reason: 'conversation_owned_elsewhere',
      fix: 'check_conversation_routing',
      metaError: { code: 100, subcode: 2_534_037 },
    });
    expect(refused[1]?.metaError).toBeNull();
  });

  it('stops a cancelled run at the opening DM, and marks a waiting one in progress', () => {
    expect(
      shape(
        log({ overallStatus: 'cancelled', messageStatus: null, openingDmStatus: 'waiting' }),
      )[5],
    ).toEqual(['opening_dm', 'stopped', 'run_cancelled']);
    expect(shape(log({ messageStatus: 'waiting', openingDmStatus: 'waiting' }))[5]).toEqual([
      'opening_dm',
      'not_reached',
      'in_progress',
    ]);
  });

  it('maps a reason to its fix code, none for an expected stop', () => {
    expect(automationTraceFixOf('thread_reply_off')).toBe('turn_on_thread_replies');
    expect(automationTraceFixOf('once_per_post')).toBeNull();
    expect(automationTraceFixOf(null)).toBeNull();
  });

  it('answers no fix for an old plan_limit stop, upgrade_plan still for plan_feature_off (change-flowdm-no-limits AU4)', () => {
    expect(automationTraceFixOf('plan_limit')).toBeNull();
    expect(automationTraceFixOf('plan_feature_off')).toBe('upgrade_plan');
    const steps = buildAutomationCommentTraceSteps({
      commentedAt: COMMENTED_AT,
      log: log({
        messageStatus: 'skipped',
        messageReason: 'plan_limit',
        openingDmStatus: 'skipped',
      }),
    });
    expect(steps[5]).toMatchObject({ state: 'stopped', reason: 'plan_limit', fix: null });
  });

  it("reads a message's state outside a comment run", () => {
    expect(
      automationTraceMessageStateOf({ status: 'sent', reason: null, resultGroup: null }),
    ).toEqual({
      state: 'passed',
      reason: null,
    });
    expect(
      automationTraceMessageStateOf({
        status: 'failed',
        reason: 'bad_text',
        resultGroup: 'access_off',
      }),
    ).toEqual({ state: 'stopped', reason: 'access_off' });
    expect(
      automationTraceMessageStateOf({ status: 'waiting', reason: null, resultGroup: null }).state,
    ).toBe('not_reached');
  });
});

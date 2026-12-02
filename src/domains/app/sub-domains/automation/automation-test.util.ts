import {
  AUTOMATION_COMMENT_TRIGGER_TYPES,
  type AutomationKeywordTestSource,
  type AutomationTriggerType,
} from './automation.constants.js';
import type { AutomationRow } from './automation.repository.js';
import type { AutomationKeywordTestOutput, AutomationTestStep } from './automation.types.js';
import {
  commentCandidateGroup,
  matchAutomationKeyword,
} from './automation-run/automation-run-matching.util.js';

/**
 * The kinds whose gate and once rule the test checks (feat-never-silent AT2): the comment ways and a
 * keyword DM; any other kind's `allowed` and `started` are `not_checked` (`kind_not_checked`).
 */
export const AUTOMATION_GATE_CHECKED_TRIGGER_TYPES: readonly AutomationTriggerType[] = [
  'comment',
  'live_comment',
  'ad_comment',
  'dm_keyword',
];

/** A keyword match the test reports: the keyword and kind, both `null` for a no-keyword match. */
export interface AutomationTestMatch {
  keyword: string | null;
  kind: 'exact' | 'close' | null;
}

/** What the test knows about her and the post (AT3); `null` = not given, so not checked. */
export interface AutomationTestFacts {
  /** The post's Meta id, when known (a stored comment's, or given). */
  mediaId: string | null;
  /** The post's publish time, when known — needed for a "posts between" automation. */
  mediaPublishedAt: Date | null;
  /** A stored comment's parent: `true` = a reply in a thread; `null` = unknown (typed text). */
  isThreadReply: boolean | null;
  isCommentReplyTriggerEnabled: boolean;
  /** Her flags, or `null` without a contact. */
  contact: {
    isPaused: boolean;
    isOptedOut: boolean;
    hasEmailWaitOfOtherAutomation: boolean;
  } | null;
  /** Her once rule's hold: `null` = free, `undefined` = not checked (no contact). */
  heldReason: string | null | undefined;
}

/** Whether the automation starts from the keyword test's source — its own way or "also start from". */
function startsFromKeywordTestSource({
  automation,
  source,
}: {
  automation: AutomationRow;
  source: AutomationKeywordTestSource;
}): boolean {
  const type = automation.trigger_type;
  if (source === 'comment') {
    return AUTOMATION_COMMENT_TRIGGER_TYPES.includes(type as AutomationTriggerType);
  }
  if (source === 'story_reply') {
    return type === 'story_reply' || automation.also_start_from.includes('story_reply');
  }
  return type === 'dm_keyword' || automation.also_start_from.includes('dm');
}

/**
 * The source a keyword test reads by default: the automation's way to start (route 35, AU17).
 *
 * @remarks
 * Pure.
 */
export function defaultKeywordTestSource(automation: AutomationRow): AutomationKeywordTestSource {
  if (AUTOMATION_COMMENT_TRIGGER_TYPES.includes(automation.trigger_type as AutomationTriggerType)) {
    return 'comment';
  }
  return automation.trigger_type === 'story_reply' ? 'story_reply' : 'dm';
}

/**
 * Whether an automation starts from a source and its keywords match the text (route 35, AU17, D39):
 * the engine's own `matchAutomationKeyword`; no keywords matches every comment and story reply but
 * never a DM.
 *
 * @remarks
 * Pure.
 */
export function keywordTestMatch({
  automation,
  text,
  source,
}: {
  automation: AutomationRow;
  text: string;
  source: AutomationKeywordTestSource;
}): AutomationTestMatch | null {
  if (!startsFromKeywordTestSource({ automation, source })) return null;
  if (automation.keywords.length === 0) {
    return source === 'dm' ? null : { keyword: null, kind: null };
  }
  const match = matchAutomationKeyword({ keywords: automation.keywords, text });
  return match === null ? null : { keyword: match.keyword, kind: match.kind };
}

/**
 * Why a keyword test does not answer with this automation, or `null` when it does (route 35).
 *
 * @remarks
 * Pure.
 */
export function keywordTestReason({
  hasOwnMatch,
  isLive,
  isThisFirst,
}: {
  hasOwnMatch: boolean;
  isLive: boolean;
  isThisFirst: boolean;
}): AutomationKeywordTestOutput['reason'] {
  if (!hasOwnMatch) return 'no_keyword';
  if (!isLive) return 'not_live';
  return isThisFirst ? null : 'other_answers_first';
}

/** Whether a post-scoped comment automation takes this post (AT3): yes, no, or unknown without it. */
function postCheck({
  automation,
  source,
  facts,
}: {
  automation: AutomationRow;
  source: AutomationKeywordTestSource;
  facts: AutomationTestFacts;
}): 'passed' | 'stopped' | 'not_checked' {
  if (source !== 'comment' || automation.trigger_type === 'live_comment') return 'passed';
  if (automation.trigger_type === 'ad_comment') return 'not_checked';
  if (automation.target_scope === 'any') return 'passed';
  if (facts.mediaId === null) return 'not_checked';
  if (automation.target_scope === 'between' && facts.mediaPublishedAt === null)
    return 'not_checked';
  return commentCandidateGroup({
    candidate: automation,
    kind: 'comment',
    mediaId: facts.mediaId,
    adId: null,
    mediaPublishedAt: facts.mediaPublishedAt,
  }) === null
    ? 'stopped'
    : 'passed';
}

/** The `matched` step: her text, which automation answers first, then the post. */
function matchedStep({
  automation,
  source,
  ownMatch,
  isOtherAutomationFirst,
  facts,
}: {
  automation: AutomationRow;
  source: AutomationKeywordTestSource;
  ownMatch: AutomationTestMatch | null;
  isOtherAutomationFirst: boolean;
  facts: AutomationTestFacts;
}): AutomationTestStep {
  if (ownMatch === null) return { step: 'matched', state: 'stopped', reason: 'no_keyword' };
  if (isOtherAutomationFirst) {
    return { step: 'matched', state: 'stopped', reason: 'other_answers_first' };
  }
  const post = postCheck({ automation, source, facts });
  if (post === 'stopped') return { step: 'matched', state: 'stopped', reason: 'other_post' };
  if (post === 'not_checked') {
    return { step: 'matched', state: 'not_checked', reason: 'post_not_given' };
  }
  return { step: 'matched', state: 'passed', reason: null };
}

/**
 * The `allowed` step — the engine's comment gate (AT3): thread replies off, then her flags; a keyword
 * restarts an opted-out person (D49), and only a comment waits on another automation's email ask.
 */
function allowedStep({
  automation,
  source,
  facts,
}: {
  automation: AutomationRow;
  source: AutomationKeywordTestSource;
  facts: AutomationTestFacts;
}): AutomationTestStep {
  const isComment = source === 'comment';
  if (isComment && facts.isThreadReply === true && !facts.isCommentReplyTriggerEnabled) {
    return { step: 'allowed', state: 'stopped', reason: 'thread_reply_off' };
  }
  if (facts.contact === null) {
    return { step: 'allowed', state: 'not_checked', reason: 'contact_not_given' };
  }
  if (facts.contact.isPaused)
    return { step: 'allowed', state: 'stopped', reason: 'contact_excluded' };
  if (facts.contact.isOptedOut && automation.keywords.length === 0) {
    return { step: 'allowed', state: 'stopped', reason: 'opted_out' };
  }
  if (isComment && facts.contact.hasEmailWaitOfOtherAutomation) {
    return { step: 'allowed', state: 'stopped', reason: 'waiting_for_other_email' };
  }
  return { step: 'allowed', state: 'passed', reason: null };
}

/**
 * The steps of an automation test (feat-never-silent routes-final § 2, AT1–AT5): `live`, `matched`
 * (her text with the engine's matcher, the first answering automation, the post), `allowed` (the
 * comment gate) and `started` (her once rule) — each `passed`, `stopped` or `not_checked`, never
 * guessed.
 *
 * @remarks
 * Pure. A draft or paused automation stops at `live` but the rest still shows (AT5). A kind outside
 * {@link AUTOMATION_GATE_CHECKED_TRIGGER_TYPES} gets `allowed` / `started` `not_checked`
 * (`kind_not_checked`).
 */
export function buildAutomationTestSteps({
  automation,
  source,
  ownMatch,
  isOtherAutomationFirst,
  facts,
}: {
  automation: AutomationRow;
  source: AutomationKeywordTestSource;
  ownMatch: AutomationTestMatch | null;
  isOtherAutomationFirst: boolean;
  facts: AutomationTestFacts;
}): AutomationTestStep[] {
  const live: AutomationTestStep =
    automation.status === 'live'
      ? { step: 'live', state: 'passed', reason: null }
      : { step: 'live', state: 'stopped', reason: 'automation_not_live' };
  const matched = matchedStep({ automation, source, ownMatch, isOtherAutomationFirst, facts });
  if (
    !AUTOMATION_GATE_CHECKED_TRIGGER_TYPES.includes(
      automation.trigger_type as AutomationTriggerType,
    )
  ) {
    return [
      live,
      matched,
      { step: 'allowed', state: 'not_checked', reason: 'kind_not_checked' },
      { step: 'started', state: 'not_checked', reason: 'kind_not_checked' },
    ];
  }
  return [live, matched, allowedStep({ automation, source, facts }), startedStep(facts.heldReason)];
}

/** The `started` step from her once rule's hold: not checked, free, or held with its reason. */
function startedStep(heldReason: string | null | undefined): AutomationTestStep {
  if (heldReason === undefined) {
    return { step: 'started', state: 'not_checked', reason: 'contact_not_given' };
  }
  if (heldReason === null) return { step: 'started', state: 'passed', reason: null };
  return { step: 'started', state: 'stopped', reason: heldReason };
}

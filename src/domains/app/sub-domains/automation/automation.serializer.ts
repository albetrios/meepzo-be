import type { ChannelFeature } from '@/domains/app/sub-domains/channel-account/channel-account-capabilities.constants.js';
import {
  type AutomationAlsoStartFrom,
  type AutomationDefaultReplyMode,
  type AutomationMentionSource,
  type AutomationNextPostStatus,
  type AutomationStatus,
  type AutomationTargetScope,
  type AutomationTriggerType,
  effectiveAutomationTargetScope,
} from './automation.constants.js';
import {
  automationWindowStateAt,
  effectiveAutomationKeywordMatch,
} from './automation-run/automation-run-matching.util.js';
import type { AutomationSteps } from './automation-steps.dto.js';
import { withAutomationTagsWhen } from './automation-tags.util.js';
import type { AutomationBackfillOutput } from './automation-backfill/automation-backfill.types.js';
import type {
  AutomationCountsOutput,
  AutomationHealthSummaryOutput,
  AutomationListRowOutput,
  AutomationOutput,
} from './automation.types.js';

/** The `app.automations` columns the automation object reads. */
interface AutomationSerializableRow {
  public_id: string;
  channel: string;
  name: string;
  status: string;
  trigger_type: string;
  also_start_from: string[];
  target_scope: string;
  target_instagram_media_id: string | null;
  target_instagram_story_id: string | null;
  target_starts_at: Date | null;
  target_ends_at: Date | null;
  next_post_status: string | null;
  next_post_linked_at: Date | null;
  keywords: string[];
  keyword_match: string;
  active_starts_at: Date | null;
  active_ends_at: Date | null;
  ref_code: string | null;
  starter_questions: string[];
  ad_id: string | null;
  trigger_tag: string | null;
  mention_sources: readonly string[];
  default_reply_mode: string | null;
  is_public_reply_enabled: boolean;
  public_reply_texts: string[];
  is_public_reply_mention_enabled: boolean;
  is_reply_like_person_enabled: boolean;
  public_reply_hour_limit: number | null;
  is_hide_comment_after_direct_message_enabled: boolean;
  steps: AutomationSteps;
  stopped_reason: string | null;
  stopped_at: Date | null;
  cancelled_before_at: Date | null;
  last_triggered_at: Date | null;
  published_at: Date | null;
  health_status: string | null;
  health_reason: string | null;
  health_since: Date | null;
  created_at: Date;
  updated_at: Date;
}

/** The match mode and active window as routes 27–35 show them (feat-automation-triggers § 1.A.6). */
function triggerFieldsOf({
  automation,
  now,
}: {
  automation: AutomationSerializableRow;
  now: Date;
}) {
  return {
    keyword_match: effectiveAutomationKeywordMatch({
      triggerType: automation.trigger_type,
      keywords: automation.keywords,
      keywordMatch: automation.keyword_match,
    }),
    active_starts_at: toIso(automation.active_starts_at),
    active_ends_at: toIso(automation.active_ends_at),
    window_state: automationWindowStateAt({
      activeStartsAt: automation.active_starts_at,
      activeEndsAt: automation.active_ends_at,
      at: now,
    }),
  };
}

/** An automation's health as routes 27–28 show it (feat-automation-health § 2.6): `null`s unless live. */
function healthOf(automation: AutomationSerializableRow): AutomationHealthSummaryOutput {
  if (automation.status !== 'live') return { status: null, reason: null, since: null };
  return {
    status: automation.health_status,
    reason: automation.health_reason,
    since: toIso(automation.health_since),
  };
}

/**
 * The empty counts of an automation that never ran (AU19).
 *
 * @remarks
 * Pure: a fresh object each call, so a caller may fill it.
 */
export function emptyAutomationCounts(): AutomationCountsOutput {
  return { runs_started: 0, taps: 0, typed_answers: 0, tapped_percent: null, by_version: {} };
}

/** An instant as ISO 8601, or `null`. */
function toIso(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

/** A `ref_link` automation's chat link (`https://ig.me/m/<username>?ref=<ref_code>`, AU17). */
export function buildAutomationLinkUrl({
  triggerType,
  refCode,
  username,
}: {
  triggerType: string;
  refCode: string | null;
  username: string | null;
}): string | null {
  if (triggerType !== 'ref_link' || refCode === null || username === null) return null;
  return `https://ig.me/m/${encodeURIComponent(username)}?ref=${encodeURIComponent(refCode)}`;
}

/**
 * Shapes one automation as the Automation object of routes 28–30 and 32–34 (routes-final § 4.A.6):
 * the public ids of the automation, its channel account and its two users; the counts summed from
 * the slot rows (zero before the first run); the PRO parts the plan ignores now; the `ref_link`
 * chat link.
 *
 * @remarks
 * Pure — the service resolves the ids, the counts, `pro_parts_off` and the username first. Internal
 * ids, the soft-delete fields and `channel_account_id`'s internal value never leave. `open_backfill`
 * is the automation's `queued` or `reading` past-comments read (4.C.6) the service read, or `null`.
 */
export function serializeAutomation({
  automation,
  channel_account_public_id,
  created_by_user_public_id,
  updated_by_user_public_id,
  counts,
  pro_parts_off,
  username,
  open_backfill = null,
  now = new Date(),
}: {
  automation: AutomationSerializableRow;
  channel_account_public_id: string;
  created_by_user_public_id: string | null;
  updated_by_user_public_id: string | null;
  counts: AutomationCountsOutput | undefined;
  pro_parts_off: ChannelFeature[];
  /** The account's Instagram username (the `ref_link` chat link), `null` when unknown. */
  username: string | null;
  /** The open past-comments read (4.C.6); absent or `null` when none. */
  open_backfill?: AutomationBackfillOutput | null | undefined;
  /** The time `window_state` is read at (AT5); defaults to now. */
  now?: Date;
}): AutomationOutput {
  return {
    id: automation.public_id,
    channel_account_id: channel_account_public_id,
    name: automation.name,
    status: automation.status as AutomationStatus,
    channel: automation.channel,
    trigger_type: automation.trigger_type as AutomationTriggerType,
    also_start_from: [...automation.also_start_from] as AutomationAlsoStartFrom[],
    // A stored `any` on a Live comment reads as `any_live` (feat-automation-messages M-D24).
    target_scope: effectiveAutomationTargetScope({
      triggerType: automation.trigger_type,
      targetScope: automation.target_scope as AutomationTargetScope,
    }),
    target_instagram_media_id: automation.target_instagram_media_id,
    target_instagram_story_id: automation.target_instagram_story_id,
    target_starts_at: toIso(automation.target_starts_at),
    target_ends_at: toIso(automation.target_ends_at),
    next_post_status: automation.next_post_status as AutomationNextPostStatus | null,
    next_post_linked_at: toIso(automation.next_post_linked_at),
    keywords: [...automation.keywords],
    ...triggerFieldsOf({ automation, now }),
    ref_code: automation.ref_code,
    link_url: buildAutomationLinkUrl({
      triggerType: automation.trigger_type,
      refCode: automation.ref_code,
      username,
    }),
    starter_questions: [...automation.starter_questions],
    ad_id: automation.ad_id,
    trigger_tag: automation.trigger_tag,
    mention_sources: [...automation.mention_sources] as AutomationMentionSource[],
    default_reply_mode: automation.default_reply_mode as AutomationDefaultReplyMode | null,
    is_public_reply_enabled: automation.is_public_reply_enabled,
    public_reply_texts: [...automation.public_reply_texts],
    is_public_reply_mention_enabled: automation.is_public_reply_mention_enabled,
    is_reply_like_person_enabled: automation.is_reply_like_person_enabled,
    public_reply_hour_limit: automation.public_reply_hour_limit,
    is_hide_comment_after_direct_message_enabled:
      automation.is_hide_comment_after_direct_message_enabled,
    steps: withAutomationTagsWhen(automation.steps),
    stopped_reason: automation.stopped_reason,
    stopped_at: toIso(automation.stopped_at),
    cancelled_before_at: toIso(automation.cancelled_before_at),
    health: healthOf(automation),
    counts: counts ?? emptyAutomationCounts(),
    pro_parts_off,
    open_backfill,
    last_triggered_at: toIso(automation.last_triggered_at),
    published_at: toIso(automation.published_at),
    created_by_user_id: created_by_user_public_id,
    updated_by_user_id: updated_by_user_public_id,
    created_at: automation.created_at.toISOString(),
    updated_at: automation.updated_at.toISOString(),
  };
}

/**
 * Shapes one automation as the Automation list row of route 27 (routes-final § 4.A.6): its all-time
 * `runs_started` and `tapped_percent` (D61) from the summed slot rows; a draft's `updated_at`
 * ("edited 1h ago").
 *
 * @remarks
 * Pure.
 */
export function serializeAutomationListRow({
  automation,
  channel_account_public_id,
  counts,
  now = new Date(),
}: {
  automation: AutomationSerializableRow;
  channel_account_public_id: string;
  counts: AutomationCountsOutput | undefined;
  /** The time `window_state` is read at (AT5); defaults to now. */
  now?: Date;
}): AutomationListRowOutput {
  return {
    id: automation.public_id,
    channel_account_id: channel_account_public_id,
    name: automation.name,
    status: automation.status as AutomationStatus,
    trigger_type: automation.trigger_type as AutomationTriggerType,
    ...triggerFieldsOf({ automation, now }),
    stopped_reason: automation.stopped_reason,
    health: healthOf(automation),
    runs_started: counts?.runs_started ?? 0,
    tapped_percent: counts?.tapped_percent ?? null,
    last_triggered_at: toIso(automation.last_triggered_at),
    updated_at: automation.updated_at.toISOString(),
    created_at: automation.created_at.toISOString(),
  };
}

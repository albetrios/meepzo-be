import type { AutomationHealthStatus } from '@/domains/app/sub-domains/health-problem/health-problem.constants.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import type { AutomationBackfillOutput } from './automation-backfill/automation-backfill.types.js';
import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type { RecordDeleteReason } from '@/shared/constants/record-fields.constants.js';
import type { EntitlementSnapshot } from '@/domains/billing/sub-domains/entitlement/entitlement.types.js';
import type { ChannelFeature } from '@/domains/app/sub-domains/channel-account/channel-account-capabilities.constants.js';
import type {
  AutomationAlsoStartFrom,
  AutomationDefaultReplyMode,
  AutomationKeywordMatchMode,
  AutomationMentionSource,
  AutomationKeywordTestSource,
  AutomationNextPostStatus,
  AutomationPauseMode,
  AutomationSortField,
  AutomationStatus,
  AutomationTargetScope,
  AutomationTriggerType,
  AutomationWindowState,
} from './automation.constants.js';
import type { AutomationSteps } from './automation-steps.dto.js';

/**
 * The fields a person writes on an automation (routes 28 and 30, routes-final § 4.A.8) — never
 * `status` (actions only, AU3), the account (fixed at create), the counters, the stop or the
 * next-post state.
 */
export interface AutomationWritableFields {
  name: string;
  trigger_type: AutomationTriggerType;
  also_start_from: AutomationAlsoStartFrom[];
  target_scope: AutomationTargetScope;
  target_instagram_media_id: string | null;
  target_instagram_story_id: string | null;
  /** `between` only — `next` takes the go-live time (AU20). */
  target_starts_at: Date | null;
  target_ends_at: Date | null;
  keywords: string[];
  /** How the keywords match (feat-automation-triggers AT4). */
  keyword_match: AutomationKeywordMatchMode;
  /** The active window (AT5): runs start from `active_starts_at` and stop at `active_ends_at`. */
  active_starts_at: Date | null;
  active_ends_at: Date | null;
  ref_code: string | null;
  starter_questions: string[];
  ad_id: string | null;
  trigger_tag: string | null;
  mention_sources: AutomationMentionSource[];
  default_reply_mode: AutomationDefaultReplyMode | null;
  is_public_reply_enabled: boolean;
  public_reply_texts: string[];
  is_public_reply_mention_enabled: boolean;
  is_reply_like_person_enabled: boolean;
  public_reply_hour_limit: number | null;
  is_hide_comment_after_direct_message_enabled: boolean;
  steps: AutomationSteps;
}

/** Route 28's body after validation: the three required fields and any other writable one. */
export type AutomationCreateChanges = Partial<AutomationWritableFields> &
  Pick<AutomationWritableFields, 'name' | 'trigger_type'> & {
    /** `cha_…` — the account the draft is saved on (AU11). */
    channel_account_id: string;
  };

/** Route 30's body after validation: any writable field. */
export type AutomationUpdateChanges = Partial<AutomationWritableFields>;

/** One go-live problem (AU13, AUQ1): its step path, its reason and the translation of its detail. */
export interface AutomationProblem {
  /** The step path (`steps.hello.versions.0.buttons`) or the column (`ref_code`). */
  field: string;
  /** A stable snake_case reason (`missing`, `too_long`, `plan_lacks_feature`, …). */
  reason: string;
  /** The `errors:automationProblems.*` key of the detail. */
  messageKey: string;
  messageParams?: Record<string, string | number>;
}

/** One warning of routes 30 and 32 (`meta.warnings`, AU13): never a refusal. */
export interface AutomationWarning {
  reason: 'keyword_shared' | 'account_private' | 'ref_code_changed';
  field: string;
  /** The `warnings:` key and its parameters, translated by the controller. */
  messageKey: string;
  messageParams?: Record<string, string | number>;
}

/** The counts of the automation object (4.A.6, AU19): totals, `% tapped` and per step version. */
export interface AutomationCountsOutput {
  runs_started: number;
  taps: number;
  typed_answers: number;
  /** (taps + typed answers) / runs, 0–100 with one decimal; `null` before the first run (D61). */
  tapped_percent: number | null;
  by_version: Record<string, { runs_started: number; taps: number; typed_answers: number }>;
}

/** The Automation object of routes 28–30 and 32–34 (routes-final § 4.A.6). */
export interface AutomationOutput {
  /** `aut_…`. */
  id: string;
  /** `cha_…`. */
  channel_account_id: string;
  name: string;
  status: AutomationStatus;
  channel: string;
  trigger_type: AutomationTriggerType;
  also_start_from: AutomationAlsoStartFrom[];
  target_scope: AutomationTargetScope;
  target_instagram_media_id: string | null;
  target_instagram_story_id: string | null;
  target_starts_at: string | null;
  target_ends_at: string | null;
  next_post_status: AutomationNextPostStatus | null;
  next_post_linked_at: string | null;
  keywords: string[];
  keyword_match: AutomationKeywordMatchMode;
  active_starts_at: string | null;
  active_ends_at: string | null;
  /** Where now stands against the active window; `null` when neither date is set (AT5). */
  window_state: AutomationWindowState | null;
  ref_code: string | null;
  /** `https://ig.me/m/<username>?ref=<ref_code>` for a `ref_link` with both known; else `null`. */
  link_url: string | null;
  starter_questions: string[];
  ad_id: string | null;
  trigger_tag: string | null;
  mention_sources: AutomationMentionSource[];
  default_reply_mode: AutomationDefaultReplyMode | null;
  is_public_reply_enabled: boolean;
  public_reply_texts: string[];
  is_public_reply_mention_enabled: boolean;
  is_reply_like_person_enabled: boolean;
  public_reply_hour_limit: number | null;
  is_hide_comment_after_direct_message_enabled: boolean;
  steps: AutomationSteps;
  stopped_reason: string | null;
  stopped_at: string | null;
  cancelled_before_at: string | null;
  /** Its health (feat-automation-health § 2.6) — all `null` while not live. */
  health: AutomationHealthSummaryOutput;
  counts: AutomationCountsOutput;
  /** The PRO parts it uses that the plan ignores now — the editor's "PRO, off on your plan" (D57). */
  pro_parts_off: ChannelFeature[];
  /** The automation's `queued` or `reading` past-comments read (4.C.6), or `null`. */
  open_backfill: AutomationBackfillOutput | null;
  last_triggered_at: string | null;
  /** Its latest go-live — newest wins a keyword clash (change-automation-lifecycle AL5); `null` when never live. */
  published_at: string | null;
  created_by_user_id: string | null;
  updated_by_user_id: string | null;
  created_at: string;
  updated_at: string;
}

/** An automation's health on routes 27–28 (feat-automation-health routes 5–6, § 2.6). */
export interface AutomationHealthSummaryOutput {
  status: string | null;
  reason: string | null;
  since: string | null;
}

/** The Automation list row of route 27 (routes-final § 4.A.6). */
export interface AutomationListRowOutput {
  id: string;
  channel_account_id: string;
  name: string;
  status: AutomationStatus;
  trigger_type: AutomationTriggerType;
  keyword_match: AutomationKeywordMatchMode;
  active_starts_at: string | null;
  active_ends_at: string | null;
  window_state: AutomationWindowState | null;
  stopped_reason: string | null;
  /** Its health (feat-automation-health § 2.6) — all `null` while not live. */
  health: AutomationHealthSummaryOutput;
  runs_started: number;
  tapped_percent: number | null;
  last_triggered_at: string | null;
  updated_at: string;
  created_at: string;
}

/** Route 27's parsed query (AU10). */
export interface AutomationListQuery {
  limit: number;
  after: string | undefined;
  q: string | undefined;
  sort: AutomationSortField | undefined;
  order: 'asc' | 'desc' | undefined;
  channelAccountPublicId: string;
  statuses: AutomationStatus[];
  /** feat-automation-health route 5: live automations of these health statuses only. */
  healthStatuses: AutomationHealthStatus[];
  triggerTypes: AutomationTriggerType[];
}

/** The list query with the sort and order the service resolved. */
export interface AutomationRepositoryListQuery extends Omit<AutomationListQuery, 'sort' | 'order'> {
  sort: AutomationSortField;
  order: 'asc' | 'desc';
}

/** One page of route 27 with its `meta.totals` (AU10). */
export interface AutomationPageOutput {
  items: AutomationListRowOutput[];
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
  totals: { live_count: number; runs_started: number };
}

/** Route 31's optional reason and note (AU16, P11). */
export interface AutomationDeleteReason {
  reason: RecordDeleteReason | null;
  note: string | null;
}

/**
 * What a registered open-run cancel step gets (AU16): the automation being deleted, inside the
 * delete's transaction.
 */
export interface AutomationOpenRunCancelInput {
  /** The delete route's own request scope — the run end's hook passes it on (B-08). */
  scope: OrganizationPrincipalDatabaseScope;
  organizationId: number;
  automationId: number;
  /** The delete's own handle — the run end's hook writes on it (fix-dm-engine-hardening AU1). */
  databaseHandle?: WorkerDatabaseHandle | undefined;
}

/**
 * One step the automation delete runs in its transaction after the soft delete (AU16): it cancels
 * the automation's open runs and answers how many it cancelled. The run engine registers its
 * `cancelAutomationOpenRuns` (4.B) through the app container.
 */
export type AutomationOpenRunCancelStep = (input: AutomationOpenRunCancelInput) => Promise<number>;

/** The scope and organization a route works in. */
export interface AutomationScopeInput {
  scope: OrganizationPrincipalDatabaseScope;
}

/** Route 27's input. */
export interface AutomationListInput extends AutomationScopeInput {
  query: AutomationListQuery;
}

/** Route 28's input. */
export interface AutomationCreateInput extends AutomationScopeInput {
  changes: AutomationCreateChanges;
  createdByUserPublicId: string | undefined;
}

/** The input of every single-automation route. */
export interface AutomationGetInput extends AutomationScopeInput {
  /** `aut_…`. */
  automationPublicId: string;
}

/** Route 30's input. */
export interface AutomationUpdateInput extends AutomationGetInput {
  changes: AutomationUpdateChanges;
  expectedUpdatedAt: string | undefined;
  updatedByUserPublicId: string | undefined;
}

/** Route 31's input. */
export interface AutomationDeleteInput extends AutomationGetInput {
  removal: AutomationDeleteReason;
  deletedByUserPublicId: string | undefined;
}

/** What route 31 did, for the controller's audit entry. */
export interface AutomationDeleteResult {
  automationPublicId: string;
  cancelledRunCount: number;
}

/** Routes 32 and 34's input (no body). */
export interface AutomationActionInput extends AutomationGetInput {
  actingUserPublicId: string | undefined;
}

/**
 * Route 34's input (change-automation-lifecycle AL9): the action's, plus the optional public reply
 * lines that replace the copied ones.
 */
export interface AutomationDuplicateInput extends AutomationActionInput {
  /** Absent: the source's lines are copied as they are. */
  publicReplyTexts?: string[] | undefined;
}

/**
 * Route 32's input: the action's, plus the plan guard's entitlement snapshot (change-plan-gates
 * RG5, P24) — go-live's month and feature checks read the plan from it, not again.
 */
export interface AutomationGoLiveInput extends AutomationActionInput {
  /** `request.entitlementSnapshot`; absent (a direct call), go-live resolves once. */
  entitlement?: EntitlementSnapshot | undefined;
}

/** Route 33's input. */
export interface AutomationPauseInput extends AutomationActionInput {
  mode: AutomationPauseMode;
}

/** An automation and the warnings of its save or go-live (routes 30 and 32). */
export interface AutomationWithWarningsOutput {
  automation: AutomationOutput;
  warnings: AutomationWarning[];
  /** Whether the action changed anything (route 32's repeat is a no-op, AU3). */
  isChanged: boolean;
}

/** Route 35's input (AU17; feat-never-silent N-D19): exactly one of `text` / `commentPublicId`. */
export interface AutomationKeywordTestInput extends AutomationGetInput {
  text: string | undefined;
  source: AutomationKeywordTestSource | undefined;
  /** `igco_…` of a stored comment of the automation's account — its text, post and commenter are used. */
  commentPublicId: string | undefined;
  /** The post's Meta id, for an automation tied to a post or a "posts between" window (AT3). */
  mediaId: string | undefined;
  /** `con_…` — checks her limits (AT3). */
  contactPublicId: string | undefined;
}

/** One step of an automation test (feat-never-silent AT1): passed, stopped there, or not checked. */
export interface AutomationTestStep {
  step: 'live' | 'matched' | 'allowed' | 'started';
  state: 'passed' | 'stopped' | 'not_checked';
  reason: string | null;
}

/** Route 8's parsed body (feat-automation-triggers AT11): an unsaved draft's trigger fields and a text. */
export interface AutomationDraftKeywordTestInput {
  /** `cha_…` — the caller organization's account the draft would go live on. */
  channelAccountPublicId: string;
  triggerType: AutomationTriggerType;
  keywords: string[];
  keywordMatch: AutomationKeywordMatchMode;
  text: string;
  source: AutomationKeywordTestSource | undefined;
}

/** Route 35's answer — the Keyword test result (4.A.6), with feat-never-silent's steps (AT1). */
export interface AutomationKeywordTestOutput {
  is_match: boolean;
  matched_keyword: string | null;
  match_kind: 'exact' | 'close' | null;
  first_answering_automation: { id: string; name: string } | null;
  /** `outside_window` — live, but its active window does not hold now (feat-automation-triggers AT5). */
  reason: 'no_keyword' | 'not_live' | 'outside_window' | 'other_answers_first' | null;
  /** No step stopped: a run would start (sending still depends on Meta, her window and pacing). */
  would_start: boolean;
  steps: AutomationTestStep[];
  /** What the test used — the given text, or the stored comment's. */
  checked_with: {
    text: string;
    instagram_comment_id: string | null;
    instagram_media_id: string | null;
    contact_id: string | null;
  };
}

/** The "next post" linking input (AU20): one new post of one account. */
export interface AutomationLinkNextPostInput extends AutomationScopeInput {
  /** `cha_…` of the post's account. */
  channelAccountPublicId: string;
  instagramMediaId: string;
  publishedAt: Date;
}

/**
 * The starter-question sync (AU6, IA6 — sub-domain 2's job, ROUTE row R40): after a go-live, pause,
 * delete or question change of a starter-question automation, the account's ice breakers are set
 * again at Instagram after commit. Optional until R40 wires it; without it nothing is enqueued.
 */
export interface AutomationStarterQuestionSyncQueue {
  enqueueStarterQuestionSync(input: {
    organizationPublicId: string;
    channelAccountPublicId: string;
  }): Promise<void>;
}

/**
 * The message files' upload ahead of their sends (WC-32, SN20 — ROUTE row R46): after a go-live, or
 * a save of a live automation that adds a file, its channel uploads the files once per account
 * (`InstagramAttachmentService.requestAttachmentUploads`, through the app container). Optional;
 * without it the files go up just before their first send.
 */
export interface AutomationAttachmentUploadPort {
  requestAttachmentUploads(input: {
    organizationPublicId: string;
    channelAccountPublicId: string;
    uploadPublicIds: readonly string[];
  }): Promise<boolean>;
}

/**
 * The month limit at go-live (check 4, D34) — sub-domain 6's month count (`readMonthLimitReached`):
 * the count's numbers when the plan's ceiling is reached, with the day it starts again
 * (change-instagram-ux-polish ML3), else `null`.
 */
export interface AutomationMonthLimitPort {
  readMonthLimitReached(input: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    /** Go-live's snapshot (K2): the month count reads the ceiling from it. */
    entitlement?: EntitlementSnapshot | undefined;
  }): Promise<{
    limit: number;
    used: number;
    /** `YYYY-MM-DD` — the next 1st, or the billing period's end with `BILLING_PERIOD_COUNTERS_ENABLED`. */
    resetsOn: string;
  } | null>;
}

/**
 * A stored post's publish time (feat-automation-triggers AT7, T-D18): `from_post` stores the picked
 * post's time on save — the channel's own stored posts, never a provider call.
 */
export interface AutomationStoredPostPort {
  readStoredPostPublishedAt(input: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    channelAccountId: number;
    /** The provider's post id the automation targets. */
    mediaId: string;
  }): Promise<Date | null>;
}

/** The usable-file read at go-live (check 15, D58) — the upload domain's `findUsableMessageFile` (R12). */
export interface AutomationMessageFilePort {
  findUsableMessageFile(input: {
    scope: OrganizationPrincipalDatabaseScope;
    uploadPublicId: string;
  }): Promise<{ upload_public_id: string; content_type: string } | null>;
}

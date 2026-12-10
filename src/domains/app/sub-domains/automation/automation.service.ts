import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import {
  acquireResourceQuotaLock,
  RESOURCE_QUOTA_LOCK_NAMESPACE,
} from '@/infrastructure/database/resource-quota-lock.util.js';
import { runEnqueueAfterCommit } from '@/core/events/event-bus.js';
import { notifyOrganizationKind } from '@/domains/notify/sub-domains/notification/notification-notice.service.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import {
  assertTeamOrganization,
  assertTeamOrganizationForRead,
} from '@/domains/tenancy/sub-domains/organization/organization-capability.js';
import {
  type AppErrorFields,
  ConflictError,
  NotFoundError,
  fieldValidationError,
} from '@/shared/errors/index.js';
import { assertRecordNotChangedSince } from '@/shared/utils/validation/record-fields.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { getPostgresConstraintName } from '@/shared/utils/infrastructure/postgres-error.util.js';
import {
  type ChannelFailedMessagesRetry,
  type ChannelSendingPort,
  type ChannelSendingPorts,
  emptyFailedMessagesSummary,
} from '@/domains/app/app.channel-ports.js';
import {
  type FailedMessagesRetryOutput,
  type FailedMessagesSummaryOutput,
  serializeFailedMessagesRetry,
  serializeFailedMessagesSummary,
} from '@/domains/app/app.failed-messages.serializer.js';
import type { ChannelAccountService } from '@/domains/app/sub-domains/channel-account/channel-account.service.js';
import {
  type ChannelAccountEntitlementService,
  readEntitlementSnapshot,
} from '@/domains/app/sub-domains/channel-account/channel-account-entitlement.util.js';
import type { ChannelFeature } from '@/domains/app/sub-domains/channel-account/channel-account-capabilities.constants.js';
import { CHANNEL_FEATURES } from '@/domains/app/sub-domains/channel-account/channel-account-capabilities.constants.js';
import { buildPlanRefusal } from '@/domains/billing/sub-domains/entitlement/entitlement-refusal.util.js';
import { can } from '@/domains/billing/sub-domains/entitlement/entitlement-snapshot.util.js';
import type { EntitlementSnapshot } from '@/domains/billing/sub-domains/entitlement/entitlement.types.js';
import type { PlanFeatureKey } from '@/domains/billing/sub-domains/plan/plan.constants.js';
import type { AutomationChannelAccount } from '@/domains/app/sub-domains/channel-account/channel-account.types.js';
import {
  AUTOMATION_CATCH_ALL_TRIGGER_TYPES,
  AUTOMATION_ANY_KEYWORD_TRIGGER_TYPES,
  AUTOMATION_COMMENT_TRIGGER_TYPES,
  AUTOMATION_KEYWORD_SHARED_WARNINGS_MAX_COUNT,
  AUTOMATION_STATE_CHANGE_COOLDOWN_SECONDS,
  AUTOMATION_DEFAULT_SORT,
  AUTOMATION_DUPLICATE_NAME_SUFFIX,
  AUTOMATION_NAME_MAX_LENGTH,
  AUTOMATION_NEXT_TARGET_SCOPES,
  AUTOMATION_STARTER_QUESTIONS_MAX_COUNT,
  effectiveAutomationTargetScope,
  type AutomationSortField,
  type AutomationTargetScope,
  type AutomationTriggerType,
} from './automation.constants.js';
import type {
  AutomationAccountKey,
  AutomationRepository,
  AutomationRow,
  AutomationWithAccountRow,
} from './automation.repository.js';
import type { AutomationCountService } from './automation-count.service.js';
import {
  byKeywordThenNewest,
  effectiveAutomationKeywordMatch,
  isKeywordSpecific,
} from '@/domains/app/sub-domains/automation/automation-run/automation-run-matching.util.js';
import type { AutomationOpenBackfillReader } from './automation-backfill/automation-backfill.types.js';
import type { AutomationReplyStateService } from './automation-reply-state.service.js';
import { serializeAutomation, serializeAutomationListRow } from './automation.serializer.js';
import type {
  AutomationActionInput,
  AutomationDuplicateInput,
  AutomationCreateInput,
  AutomationDeleteInput,
  AutomationDeleteResult,
  AutomationGetInput,
  AutomationGoLiveInput,
  AutomationLinkNextPostInput,
  AutomationListInput,
  AutomationMessageFilePort,
  AutomationMonthLimitPort,
  AutomationStoredPostPort,
  AutomationOpenRunCancelStep,
  AutomationOutput,
  AutomationPageOutput,
  AutomationPauseInput,
  AutomationProblem,
  AutomationAttachmentUploadPort,
  AutomationStarterQuestionSyncQueue,
  AutomationUpdateInput,
  AutomationWarning,
  AutomationWithWarningsOutput,
  AutomationWritableFields,
} from './automation.types.js';
import {
  assertNoContentProblems,
  assertTriggerTypeGroupUnchanged,
  generateAutomationRefCode,
  isAutomationStepsChanged,
  isStarterQuestionSyncNeeded,
  listAutomationContentProblems,
  listAutomationFeatureParts,
  listAutomationProFeatures,
  listAutomationUploads,
  mergeAutomationForCreate,
  mergeAutomationForUpdate,
} from './automation.validator.js';

/**
 * The channel account reads and the one feature check the automations use (1B, CA11, AU34).
 *
 * @remarks
 * Notes: structural, so a suite that never reads an account can stub it; the app container passes
 * `ChannelAccountService`.
 */
export type AutomationChannelAccountPort = Pick<
  ChannelAccountService,
  'readAutomationAccount' | 'listChannelAccountAutomationProblems'
>;

/**
 * The optional seams of later rows; each absent one skips its side effect.
 *
 * @remarks
 * Notes: the app container wires the month count (R18), the usable-file read (R12) and the open
 * past-comments read (R15); the starter-question sync joins at R40, the channels' sending ports at
 * R19–R20.
 */
export interface AutomationServicePorts {
  /** Go-live check 4 — sub-domain 6's month count (`MessageMonthCountService`, R18). */
  monthLimit?: AutomationMonthLimitPort | undefined;
  /** Go-live check 15's files — the upload domain's usable-file read (R12). */
  messageFiles?: AutomationMessageFilePort | undefined;
  /** The starter-question sync after commit (IA6, R40). */
  starterQuestionSync?: AutomationStarterQuestionSyncQueue | undefined;
  /** The message files' upload after a go-live or a live file change (WC-32, R46). */
  attachmentUploads?: AutomationAttachmentUploadPort | undefined;
  /** Each channel's sending port (AU35, R19–R20): the waiting messages a delete or edit ends. */
  sendingPorts?: ChannelSendingPorts | undefined;
  /** The automation's open past-comments read on its object (`open_backfill`, 4.C — R15). */
  openBackfills?: AutomationOpenBackfillReader | undefined;
  /** `from_post`'s picked-post time on save (feat-automation-triggers AT7) — the channel's stored posts. */
  storedPosts?: AutomationStoredPostPort | undefined;
}

/**
 * `404 automation_not_found` — absent, deleted or another organization's (4.A.9).
 *
 * @remarks
 * Notes: exported so every route about one automation answers alike — the analytics read (route 183,
 * feat-instagram-insights) builds the same error. Pure; side effects none.
 */
export function automationNotFoundError(): NotFoundError {
  return new NotFoundError('Automation').withReason('automation_not_found');
}

/**
 * `409 automation_recently_changed` (AL4): a status change inside the 10-second lock — the whole
 * seconds left as `retry_after_seconds` and the `Retry-After` header.
 */
function automationRecentlyChangedError(waitSeconds: number): ConflictError {
  return new ConflictError('errors:automationRecentlyChanged', { seconds: waitSeconds })
    .withReason('automation_recently_changed')
    .withFields({ retry_after_seconds: waitSeconds })
    .withRetryAfter(waitSeconds);
}

/** `409 automation_ref_code_exists` naming the automation that holds the link name (4.A.9, AC-6.12). */
function refCodeExistsError(name: string): ConflictError {
  return new ConflictError('errors:automationRefCodeExists', { name }).withReason(
    'automation_ref_code_exists',
  );
}

/** The unique index that keeps a `ref_code` once per channel account, drafts included (D43). */
const REF_CODE_UNIQUE_INDEX = 'idx_automations_account_ref_code';

/**
 * Runs a write that carries a `ref_code`, turning a lost race on the account's link-name index into
 * `409 automation_ref_code_exists` (fix-automation-ref-code-race R-D1, B-06). The lookup before the
 * write saw the code free, but another save took it in the same moment; the transaction is aborted,
 * so the holder cannot be read and the answer does not name it (R-D2). Any other error is rethrown.
 */
async function withRefCodeRace<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (getPostgresConstraintName(error) === REF_CODE_UNIQUE_INDEX) {
      throw new ConflictError('errors:automationRefCodeTaken').withReason(
        'automation_ref_code_exists',
      );
    }
    throw error;
  }
}

/** The order a list without `order` uses: newest first, `name` A→Z. */
function defaultAutomationOrder(sort: AutomationSortField): 'asc' | 'desc' {
  return sort === 'name' ? 'asc' : 'desc';
}

/** The fields of a stored row a person writes — what an edit merges its body over. */
function toWritableFields(row: AutomationRow): AutomationWritableFields {
  return {
    name: row.name,
    trigger_type: row.trigger_type as AutomationTriggerType,
    also_start_from: [...row.also_start_from] as AutomationWritableFields['also_start_from'],
    // A stored `any` on a Live comment reads as `any_live` (feat-automation-messages M-D24).
    target_scope: effectiveAutomationTargetScope({
      triggerType: row.trigger_type,
      targetScope: row.target_scope as AutomationWritableFields['target_scope'],
    }),
    target_instagram_media_id: row.target_instagram_media_id,
    target_instagram_story_id: row.target_instagram_story_id,
    target_starts_at: row.target_starts_at,
    target_ends_at: row.target_ends_at,
    keywords: [...row.keywords],
    keyword_match: effectiveAutomationKeywordMatch({
      triggerType: row.trigger_type,
      keywords: row.keywords,
      keywordMatch: row.keyword_match,
    }),
    active_starts_at: row.active_starts_at,
    active_ends_at: row.active_ends_at,
    ref_code: row.ref_code,
    starter_questions: [...row.starter_questions],
    ad_id: row.ad_id,
    trigger_tag: row.trigger_tag,
    mention_sources: [...row.mention_sources] as AutomationWritableFields['mention_sources'],
    default_reply_mode: row.default_reply_mode as AutomationWritableFields['default_reply_mode'],
    is_public_reply_enabled: row.is_public_reply_enabled,
    public_reply_texts: [...row.public_reply_texts],
    is_public_reply_mention_enabled: row.is_public_reply_mention_enabled,
    is_reply_like_person_enabled: row.is_reply_like_person_enabled,
    public_reply_hour_limit: row.public_reply_hour_limit,
    is_hide_comment_after_direct_message_enabled: row.is_hide_comment_after_direct_message_enabled,
    steps: row.steps,
  };
}

/** The body path a feature-check problem points at (AU34). */
function featureProblemField({
  kind,
  part,
}: {
  kind: 'trigger_type' | 'step' | 'message_kind' | 'feature';
  part: string;
}): string {
  if (kind === 'trigger_type') return 'trigger_type';
  if (kind === 'message_kind') return 'steps.messages';
  if (kind === 'step') return `steps.${part}`;
  return `features.${part}`;
}

/** A problem of the one feature check, with its step path and reason (AU34). */
function featureProblem({
  kind,
  part,
  reason,
}: {
  kind: 'trigger_type' | 'step' | 'message_kind' | 'feature';
  part: string;
  reason: string;
}): AutomationProblem {
  return {
    field: featureProblemField({ kind, part }),
    reason,
    messageKey: `errors:automationProblems.${reason}`,
    messageParams: { part },
  };
}

/**
 * The `409 automation_not_ready` refusal with one `errors[]` item per problem (AUQ1, P68) — go-live's
 * answer, and a live save's when it breaks an account check (fix B-01).
 */
function automationNotReadyError(problems: readonly AutomationProblem[]): ConflictError {
  return new ConflictError('errors:automationNotReady', { count: problems.length })
    .withReason('automation_not_ready')
    .withFields(monthLimitRefusalFields(problems))
    .withErrorItems(
      problems.map((item) => ({
        field: item.field,
        reason: item.reason,
        messageKey: item.messageKey,
        ...(item.messageParams === undefined ? {} : { messageParams: item.messageParams }),
      })),
    );
}

/**
 * The parts a save adds against the stored automation (fix B-01, P-D8): the steps, message kinds
 * and features not on before, and whether the way to start changed.
 */
function listAddedFeatureParts({
  stored,
  merged,
}: {
  stored: AutomationWritableFields;
  merged: AutomationWritableFields;
}): { parts: ReturnType<typeof listAutomationFeatureParts>; isTriggerTypeChanged: boolean } {
  const before = listAutomationFeatureParts(stored);
  const after = listAutomationFeatureParts(merged);
  return {
    parts: {
      triggerType: after.triggerType,
      steps: after.steps.filter((step) => !before.steps.includes(step)),
      messageKinds: after.messageKinds.filter((kind) => !before.messageKinds.includes(kind)),
      features: after.features.filter((feature) => !before.features.includes(feature)),
    },
    isTriggerTypeChanged: before.triggerType !== after.triggerType,
  };
}

/**
 * The go-live refusal's top-level fields (change-instagram-ux-polish ML3): `resets_on` when the
 * list names `month_limit_reached` — the same date its message names — else none.
 */
function monthLimitRefusalFields(problems: readonly AutomationProblem[]): AppErrorFields {
  const resetsOn = problems.find((item) => item.reason === 'month_limit_reached')?.messageParams
    ?.resets_on;
  return typeof resetsOn === 'string' ? { resets_on: resetsOn } : {};
}

/** Whether the reply step changed — its box starts again (AU12). */
function isReplyStepChanged({
  stored,
  merged,
}: {
  stored: AutomationWritableFields;
  merged: AutomationWritableFields;
}): boolean {
  return (
    stored.is_public_reply_enabled !== merged.is_public_reply_enabled ||
    stored.is_reply_like_person_enabled !== merged.is_reply_like_person_enabled ||
    stored.public_reply_hour_limit !== merged.public_reply_hour_limit ||
    stored.public_reply_texts.join('\u0000') !== merged.public_reply_texts.join('\u0000')
  );
}

/** The warning text for two live automations sharing a keyword (T-D9): "any", none, or the keyword. */
function keywordSharedMessageKey({
  isKeywordBeforeAny,
  keyword,
}: {
  isKeywordBeforeAny: boolean;
  keyword: string | undefined;
}): string {
  if (isKeywordBeforeAny) return 'errors:automationWarnings.keywordSharedWithAny';
  if (keyword === undefined) return 'errors:automationWarnings.keywordSharedWithoutKeyword';
  return 'errors:automationWarnings.keywordShared';
}

/**
 * The automation service (feat-instagram-dm-sending routes-final § 4.A — routes 27–34): list one
 * account's automations, save drafts, read, save content, delete, go live, pause and duplicate, shared
 * by every channel (P48) — and "next post" linking and the contacts filter's id lookup. Route 35's
 * test is `AutomationTestService` (feat-never-silent N-D19).
 *
 * @remarks
 * Algorithm:
 * - Routes run in the caller's organization scope (`withAppDatabaseContext`, one transaction),
 *   team-only: reads `404 team_organization_required`, writes `422`.
 * - **Status by actions only (AU3):** a save keeps the status; go-live (32) from `draft` or `paused`
 *   runs every check and answers `409 automation_not_ready` with `errors[]` (AUQ1); pause (33) from
 *   `live`; a repeat of either is a no-op.
 * - **Two levels (AU9, AUQ2):** a draft saves anything of the right shape; a save of a live or paused
 *   one also passes the content checks (`400`, one item per problem), and may not turn a PRO part on
 *   (`403 plan_lacks_feature`); go-live adds the account, month, feature (1B's one check — AU34),
 *   file, starter-total, ref-code and catch-all checks. Warnings (a shared keyword, a private account
 *   on a comment kind) never refuse.
 * - **Lock order (4.A.10):** go-live and an edit lock the account row first (the account checks —
 *   the starter-question count, one catch-all; fix B-01), then the automation; actions and the
 *   delete lock the automation `FOR UPDATE`; the run engine holds it `FOR KEY SHARE` (D47).
 * - **The delete (AU16):** soft delete, every registered open-run cancel step and each channel's
 *   waiting-message cancel (when wired) in one transaction.
 * - **After commit:** a starter-question automation's go-live, pause, delete or question change
 *   enqueues the account's starter-question sync (when wired, R40).
 *
 * Failure modes: the `400`s, `403`s, `404`s and `409`s of 4.A.9; a step that throws rolls back.
 *
 * Side effects: writes `app.automations` (and the reply state's box); the steps' writes. The audit
 * entries are the controller's, after commit (AU7). Never calls a provider.
 */
export class AutomationService {
  constructor(
    private readonly automationRepository: AutomationRepository,
    private readonly countService: AutomationCountService,
    private readonly replyStateService: AutomationReplyStateService,
    private readonly channelAccountPort: AutomationChannelAccountPort,
    private readonly entitlementService: ChannelAccountEntitlementService,
    private readonly organizationService: OrganizationService,
    private readonly openRunCancelSteps: readonly AutomationOpenRunCancelStep[],
    private readonly ports: AutomationServicePorts = {},
  ) {}

  /**
   * One page of one account's live automations (route 27, AU10) with `meta.totals`.
   *
   * @remarks
   * Algorithm: one unit — the team check, the account's live count (an unknown account is an empty
   * page), the keyset page, the page's slot sums, the account's all-time runs. Failure modes:
   * `404 team_organization_required`. Side effects: none.
   */
  async listAutomations({ scope, query }: AutomationListInput): Promise<AutomationPageOutput> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          scope.organizationPublicId,
        );
        assertTeamOrganizationForRead({ organization });
        const { channelAccountId, liveCount } = await this.automationRepository.countLiveOfAccount({
          organizationId: organization.id,
          channelAccountPublicId: query.channelAccountPublicId,
        });
        if (channelAccountId === null) {
          return {
            items: [],
            limit: query.limit,
            has_more: false,
            next_cursor: null,
            totals: { live_count: 0, runs_started: 0 },
          };
        }
        const sort = query.sort ?? AUTOMATION_DEFAULT_SORT;
        const page = await this.automationRepository.list({
          organizationId: organization.id,
          query: { ...query, sort, order: query.order ?? defaultAutomationOrder(sort) },
        });
        const counts = await this.countService.readCounts({
          scope,
          organizationId: organization.id,
          automationIds: page.items.map((row) => row.id),
        });
        const runsStarted = await this.countService.readAccountRunsStarted({
          scope,
          organizationId: organization.id,
          channelAccountId,
        });
        return {
          items: page.items.map((row) =>
            serializeAutomationListRow({
              automation: row,
              channel_account_public_id: row.channel_account_public_id,
              counts: counts.get(row.id),
            }),
          ),
          limit: page.limit,
          has_more: page.has_more,
          next_cursor: page.next_cursor,
          totals: { live_count: liveCount, runs_started: runsStarted },
        };
      },
    });
  }

  /**
   * One live automation of the organization (route 29, AU17).
   *
   * @remarks
   * Algorithm: one unit — the team check, the read, its counts, the PRO parts off, its users' public
   * ids. Failure modes: `404 automation_not_found`, `404 team_organization_required`. Side effects:
   * none.
   */
  async getAutomation({
    scope,
    automationPublicId,
  }: AutomationGetInput): Promise<AutomationOutput> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          scope.organizationPublicId,
        );
        assertTeamOrganizationForRead({ organization });
        const row = await this.automationRepository.findLiveByPublicId({
          organizationId: organization.id,
          automationPublicId,
        });
        if (row === null) throw automationNotFoundError();
        return this.serialize({ scope, organizationId: organization.id, row });
      },
    });
  }

  /**
   * Saves a draft (route 28, AU11, D28) on the named account and returns it.
   *
   * @remarks
   * Algorithm — one unit: the team check (`422`); the account by its public id (not the
   * organization's → `400 channel_account_id`; revoked → `409 instagram_not_connected`; an `error`
   * one is fine); "Reply like a person" defaults to the plan's switch (D59); a `ref_link` without a
   * `ref_code` gets a free one, a given one must be free on the account (`409
   * automation_ref_code_exists`); the insert as `draft`. Nothing is sent; a read-only plan may
   * create (P10). Failure modes: as above. Side effects: one row.
   */
  async createAutomation({
    scope,
    changes,
    createdByUserPublicId,
  }: AutomationCreateInput): Promise<AutomationOutput> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          scope.organizationPublicId,
        );
        assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
        const account = await this.channelAccountPort.readAutomationAccount({
          scope,
          organizationId: organization.id,
          account: { channelAccountPublicId: changes.channel_account_id },
        });
        if (account === null) {
          throw fieldValidationError({
            field: 'channel_account_id',
            messageKey: 'errors:validation.automationChannelAccountUnknown',
          });
        }
        if (account.connection_status === 'revoked') {
          throw new ConflictError('errors:notFound', { resource: 'Instagram account' }).withReason(
            'instagram_not_connected',
          );
        }
        const entitlement = await this.readEntitlement({ scope });
        const fields = await this.withFromPostTarget({
          scope,
          organizationId: organization.id,
          channelAccountId: account.id,
          merged: mergeAutomationForCreate({
            changes,
            isReplyLikePersonDefault: can({ snapshot: entitlement, key: 'reply_like_person' }),
          }),
        });
        fields.ref_code = await this.resolveRefCode({
          organizationId: organization.id,
          channelAccountId: account.id,
          excludedAutomationId: null,
          fields,
        });
        const createdByUserId =
          await this.organizationService.resolveUserInternalIdByPublicId(createdByUserPublicId);
        const row = await withRefCodeRace(() =>
          this.automationRepository.insert({
            organizationId: organization.id,
            channelAccountId: account.id,
            channel: account.channel,
            fields,
            createdByUserId,
          }),
        );
        return this.serialize({
          scope,
          organizationId: organization.id,
          row: { ...row, channel_account_public_id: account.public_id },
          account,
          entitlement,
        });
      },
    });
  }

  /**
   * Saves content (route 30, AU12) and returns the automation with its warnings.
   *
   * @remarks
   * Algorithm — one unit: the team check; the organization's `AUTOMATION_NEXT_POST` advisory lock
   * (linking's, so a save and a link take turns — launch D26); the channel account, then the row,
   * locked `FOR UPDATE` (go-live's order, fix B-01); `expected_updated_at`
   * (`409 record_changed`); a way to start only inside its group (`400 trigger_type`); a linked "next
   * post"'s target is fixed (`409 next_post_already_linked`); the merge; for a `live` or `paused` one
   * the content checks (`400`) and no PRO part turned on that the plan lacks (`403`); for a `live`
   * one go-live's account checks for what the save changes — one catch-all, the starter questions'
   * total and repeats when the save changes Instagram's starter questions and lands on
   * `starter_question` ({@link isStarterQuestionSyncNeeded} — a move to it, or its questions edited,
   * B-04), the feature check on added parts (`409 automation_not_ready`, fix B-01); the ref code
   * free; the write (a fixed text clears a `bad_text` stop); a reply-step change empties the box;
   * the waiting messages of the channel's removed steps end through its sending port (when wired).
   * Failure modes: as above. Side effects: the row, the reply state; the starter-question sync after
   * commit for such a live save.
   */
  async updateAutomation({
    scope,
    automationPublicId,
    changes,
    expectedUpdatedAt,
    updatedByUserPublicId,
  }: AutomationUpdateInput): Promise<AutomationWithWarningsOutput> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          scope.organizationPublicId,
        );
        assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
        // A save and "next post" linking take turns (launch D26): the advisory lock, then the row —
        // linking's order — so a save that targets a post and a link of it never cross.
        await acquireResourceQuotaLock({
          namespace: RESOURCE_QUOTA_LOCK_NAMESPACE.AUTOMATION_NEXT_POST,
          key: organization.id,
        });
        const { stored, account } = await this.lockAccountThenAutomation({
          scope,
          organizationId: organization.id,
          automationPublicId,
        });
        await assertRecordNotChangedSince({
          row: stored,
          expected: expectedUpdatedAt,
          resolveUserPublicId: (userInternalId) =>
            this.organizationService.resolveUserPublicIdByInternalId(userInternalId),
        });
        const storedFields = toWritableFields(stored);
        if (changes.trigger_type !== undefined) {
          assertTriggerTypeGroupUnchanged({
            stored: storedFields.trigger_type,
            next: changes.trigger_type,
          });
        }
        this.assertNextPostLinkUnchanged({ stored, changes });
        const merged = await this.withFromPostTarget({
          scope,
          organizationId: organization.id,
          channelAccountId: stored.channel_account_id,
          merged: this.withNextPostTarget({
            stored,
            merged: mergeAutomationForUpdate({ stored: storedFields, changes }),
          }),
        });
        const isActive = stored.status !== 'draft';
        // One plan read for the save (change-plan-gates P24): the PRO-part check and the answer.
        const entitlement = await this.readEntitlement({ scope });
        if (isActive) {
          await this.assertActiveSaveAllowed({
            scope,
            organizationId: organization.id,
            stored,
            merged,
            account,
            entitlement,
          });
        }
        // B-04: a live save that changes Instagram's starter questions re-syncs them after commit
        // (a move away drops them, a move back shows them); landing on `starter_question` it has
        // already passed go-live's question checks above (`409`, fix B-01 — user decision D-1).
        const isStarterQuestionSyncLive =
          stored.status === 'live' && isStarterQuestionSyncNeeded({ stored: storedFields, merged });
        merged.ref_code = await this.resolveRefCode({
          organizationId: organization.id,
          channelAccountId: stored.channel_account_id,
          excludedAutomationId: stored.id,
          fields: merged,
        });
        const updatedByUserId =
          await this.organizationService.resolveUserInternalIdByPublicId(updatedByUserPublicId);
        const isNext = AUTOMATION_NEXT_TARGET_SCOPES.includes(merged.target_scope) && isActive;
        const row = await withRefCodeRace(() =>
          this.automationRepository.update({
            organizationId: organization.id,
            automationId: stored.id,
            fields: merged,
            updatedByUserId,
            isStopCleared:
              stored.stopped_reason === 'bad_text' &&
              isAutomationStepsChanged({ stored: stored.steps, merged: merged.steps }),
            nextPost: {
              status: isNext ? (stored.next_post_status ?? 'waiting') : null,
              linkedAt: isNext ? stored.next_post_linked_at : null,
            },
          }),
        );
        if (row === null) throw automationNotFoundError();
        if (isReplyStepChanged({ stored: storedFields, merged })) {
          await this.replyStateService.emptyReplyBox({
            scope,
            key: { organizationId: organization.id, automationId: stored.id },
          });
        }
        await this.skipRemovedWaitingMessages({ stored, merged, organizationId: organization.id });
        if (stored.status === 'live') {
          const storedUploads = new Set(
            listAutomationUploads(storedFields.steps).map((upload) => upload.uploadPublicId),
          );
          await this.requestAttachmentUploads({
            scope,
            channelAccountPublicId: stored.channel_account_public_id,
            uploadPublicIds: listAutomationUploads(merged.steps)
              .map((upload) => upload.uploadPublicId)
              .filter((uploadPublicId) => !storedUploads.has(uploadPublicId)),
          });
        }
        if (isStarterQuestionSyncLive) {
          await this.enqueueStarterQuestionSync({
            scope,
            channelAccountPublicId: stored.channel_account_public_id,
          });
        }
        const warnings =
          stored.status === 'live' ? await this.listKeywordWarnings({ automation: row }) : [];
        const automation = await this.serialize({
          scope,
          organizationId: organization.id,
          row: { ...row, channel_account_public_id: stored.channel_account_public_id },
          entitlement,
        });
        return { automation, warnings, isChanged: true };
      },
    });
  }

  /**
   * A save's locks after the next-post advisory lock: the channel account, then the automation —
   * go-live's order (4.A.10), so a save and a go-live on one account take turns (fix B-01).
   *
   * @remarks
   * Algorithm: the automation read unlocked for its account; the account locked `FOR UPDATE`; the
   * automation locked `FOR UPDATE`. Failure modes: `404 automation_not_found`. Side effects: two
   * row locks held to the end of the unit. Notes: the account is `null` only when absent, which an
   * automation's foreign key rules out; the save then skips the account checks.
   */
  private async lockAccountThenAutomation({
    scope,
    organizationId,
    automationPublicId,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    automationPublicId: string;
  }): Promise<{ stored: AutomationWithAccountRow; account: AutomationChannelAccount | null }> {
    const unlocked = await this.automationRepository.findLiveByPublicId({
      organizationId,
      automationPublicId,
    });
    if (unlocked === null) throw automationNotFoundError();
    const account = await this.channelAccountPort.readAutomationAccount({
      scope,
      organizationId,
      account: { channelAccountId: unlocked.channel_account_id },
      isLocked: true,
    });
    const stored = await this.automationRepository.lockLiveByPublicId({
      organizationId,
      automationPublicId,
    });
    if (stored === null) throw automationNotFoundError();
    return { stored, account };
  }

  /**
   * A live or paused save's checks (AU12): the content checks (`400`), no PRO part turned on that
   * the plan lacks (`403`), and for a live one go-live's account checks for what it changes
   * (`409 automation_not_ready`, fix B-01).
   *
   * @remarks
   * Algorithm: in that order; the first failing kind throws. Failure modes: as above. Side effects:
   * none.
   */
  private async assertActiveSaveAllowed({
    scope,
    organizationId,
    stored,
    merged,
    account,
    entitlement,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    stored: AutomationWithAccountRow;
    merged: AutomationWritableFields;
    account: AutomationChannelAccount | null;
    /** The save's one plan snapshot (P24). */
    entitlement: EntitlementSnapshot;
  }): Promise<void> {
    assertNoContentProblems(listAutomationContentProblems(merged));
    this.assertNoProFeatureTurnedOn({ entitlement, stored: toWritableFields(stored), merged });
    if (stored.status !== 'live' || account === null) return;
    const problems = await this.listLiveSaveAccountProblems({
      scope,
      organizationId,
      stored,
      merged,
      account,
      entitlement,
    });
    if (problems.length > 0) throw automationNotReadyError(problems);
  }

  /**
   * Goes live (route 32, AU13, D28, P2, P36) from `draft` or `paused`; a `live` one answers as it is
   * (a repeat, AU3).
   *
   * @remarks
   * Algorithm — one unit:
   * 1. The team check; the organization's `AUTOMATION_NEXT_POST` advisory lock (the saves' lock —
   *    a live save's starter-question count and go-live's take turns, B-04); the automation read;
   *    its account locked `FOR UPDATE` (4.A.10), then the automation locked `FOR UPDATE`. Already
   *    `live` → no change.
   * 2. Every check, all run, answered together as `409 automation_not_ready` with `errors[]`: the
   *    account `connected` and its connection not `error` / `revoked`; the month limit (sub-domain 6 —
   *    its item names the day the count starts again, and the body carries it as `resets_on`);
   *    the content checks; every part through 1B's one feature check (`channel_lacks_feature`,
   *    `permission_not_granted`, `plan_lacks_feature`, `feature_not_offered`); the starter questions'
   *    account total ≤ 4, none repeated; the `ref_code` free; one live `first_message` and
   *    `default_reply` per account; each file usable (R12's read).
   * 3. `live`; a `next` one waits from now (AU20). Warnings: a shared keyword; a private account on
   *    a comment kind.
   * 4. After commit: a starter-question one enqueues the sync. The plan-ended `403` is the route's
   *    preHandler (AU4 (1)) — the one plan guard, whose snapshot (`entitlement`) the month check,
   *    the feature check and the answer read, so go-live reads the plan no second time
   *    (change-plan-gates RG5, P24); a direct call without one resolves once.
   *
   * Failure modes: as above; `404 automation_not_found`. Side effects: the row; the sync.
   */
  async goLiveAutomation({
    scope,
    automationPublicId,
    actingUserPublicId,
    entitlement: guardEntitlement,
  }: AutomationGoLiveInput): Promise<AutomationWithWarningsOutput> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          scope.organizationPublicId,
        );
        assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
        // The saves' lock first (B-04): a live save landing on `starter_question` counts the
        // account's questions under it, so go-live and that save take turns and the account never
        // passes four. Order: advisory → account → automation, as every holder of this lock.
        await acquireResourceQuotaLock({
          namespace: RESOURCE_QUOTA_LOCK_NAMESPACE.AUTOMATION_NEXT_POST,
          key: organization.id,
        });
        const unlocked = await this.automationRepository.findLiveByPublicId({
          organizationId: organization.id,
          automationPublicId,
        });
        if (unlocked === null) throw automationNotFoundError();
        const account = await this.channelAccountPort.readAutomationAccount({
          scope,
          organizationId: organization.id,
          account: { channelAccountId: unlocked.channel_account_id },
          isLocked: true,
        });
        const stored = await this.automationRepository.lockLiveByPublicId({
          organizationId: organization.id,
          automationPublicId,
        });
        if (stored === null || account === null) throw automationNotFoundError();
        const entitlement = await this.readEntitlement({ scope, entitlement: guardEntitlement });
        if (stored.status === 'live') {
          const automation = await this.serialize({
            scope,
            organizationId: organization.id,
            row: stored,
            account,
            entitlement,
          });
          return { automation, warnings: [], isChanged: false };
        }
        await this.assertStateChangeAllowed({
          organizationId: organization.id,
          automationId: stored.id,
        });
        const fields = toWritableFields(stored);
        const problems = await this.listGoLiveProblems({
          scope,
          organizationId: organization.id,
          stored,
          fields,
          account,
          entitlement,
        });
        if (problems.length > 0) throw automationNotReadyError(problems);
        const updatedByUserId =
          await this.organizationService.resolveUserInternalIdByPublicId(actingUserPublicId);
        const row = await this.automationRepository.changeState({
          organizationId: organization.id,
          automationId: stored.id,
          change: {
            status: 'live',
            nextPost:
              isNextTargetScope(stored) && stored.next_post_status === null
                ? { targetStartsAt: new Date() }
                : undefined,
          },
          updatedByUserId,
        });
        if (row === null) throw automationNotFoundError();
        if (stored.trigger_type === 'starter_question') {
          await this.enqueueStarterQuestionSync({
            scope,
            channelAccountPublicId: stored.channel_account_public_id,
          });
        }
        await this.requestAttachmentUploads({
          scope,
          channelAccountPublicId: stored.channel_account_public_id,
          uploadPublicIds: listAutomationUploads(fields.steps).map(
            (upload) => upload.uploadPublicId,
          ),
        });
        const warnings = [
          ...(await this.listKeywordWarnings({ automation: row })),
          // Never fires: a connected account is professional and cannot be private (P120,
          // fix-is-private-fact). The real risk, a switch to a personal account, waits on owner
          // test PT-1 to become a health problem (fix-is-private-fact B).
          ...(account.is_private &&
          AUTOMATION_COMMENT_TRIGGER_TYPES.includes(stored.trigger_type as AutomationTriggerType)
            ? [
                {
                  reason: 'account_private' as const,
                  field: 'channel_account_id',
                  messageKey: 'errors:automationWarnings.accountPrivate',
                  messageParams: { username: account.username ?? '' },
                },
              ]
            : []),
        ];
        const automation = await this.serialize({
          scope,
          organizationId: organization.id,
          row: { ...row, channel_account_public_id: stored.channel_account_public_id },
          account,
          entitlement,
        });
        return { automation, warnings, isChanged: true };
      },
    });
  }

  /**
   * Pauses a live automation (route 33, AU14) — `keep` its waiting messages, or `cancel` them
   * (`cancelled_before_at` = now; sub-domain 6's helper marks them, WC-19). A paused one with the
   * same mode again is a no-op; `keep` then `cancel` sets the cut-off; a draft → `409
   * transition_not_allowed`.
   *
   * @remarks
   * Algorithm: one unit — the team check, the row locked, the guarded write; a starter-question one
   * enqueues the sync after commit. Failure modes: `404`, `409`. Side effects: the row; the sync.
   */
  async pauseAutomation({
    scope,
    automationPublicId,
    mode,
    actingUserPublicId,
  }: AutomationPauseInput): Promise<AutomationWithWarningsOutput> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          scope.organizationPublicId,
        );
        assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
        const stored = await this.automationRepository.lockLiveByPublicId({
          organizationId: organization.id,
          automationPublicId,
        });
        if (stored === null) throw automationNotFoundError();
        if (stored.status === 'draft') {
          throw new ConflictError('errors:automationTransitionNotAllowed').withReason(
            'transition_not_allowed',
          );
        }
        const isCancelledAlready =
          stored.cancelled_before_at !== null &&
          stored.cancelled_before_at.getTime() >= stored.updated_at.getTime();
        const isNoOp = stored.status === 'paused' && (mode === 'keep' || isCancelledAlready);
        if (isNoOp) {
          const automation = await this.serialize({
            scope,
            organizationId: organization.id,
            row: stored,
          });
          return { automation, warnings: [], isChanged: false };
        }
        // Only live → paused is a status change; a paused one's cancel cut-off is not (AL4, L-D17).
        if (stored.status === 'live') {
          await this.assertStateChangeAllowed({
            organizationId: organization.id,
            automationId: stored.id,
          });
        }
        const updatedByUserId =
          await this.organizationService.resolveUserInternalIdByPublicId(actingUserPublicId);
        const row = await this.automationRepository.changeState({
          organizationId: organization.id,
          automationId: stored.id,
          change: { status: 'paused', isCancelledBeforeNow: mode === 'cancel' },
          updatedByUserId,
        });
        if (row === null) throw automationNotFoundError();
        if (stored.trigger_type === 'starter_question' && stored.status === 'live') {
          await this.enqueueStarterQuestionSync({
            scope,
            channelAccountPublicId: stored.channel_account_public_id,
          });
        }
        const automation = await this.serialize({
          scope,
          organizationId: organization.id,
          row: { ...row, channel_account_public_id: stored.channel_account_public_id },
        });
        return { automation, warnings: [], isChanged: true };
      },
    });
  }

  /**
   * The automation's live row and its channel's sending port (routes 36–37): the team check (a read's
   * `404 team_organization_required`, a write's `422`), the automation (`404 automation_not_found`).
   */
  private async resolveAutomationMessages({
    scope,
    automationPublicId,
    isWrite,
  }: {
    scope: AutomationActionInput['scope'];
    automationPublicId: string;
    isWrite: boolean;
  }): Promise<{
    organizationId: number;
    automationId: number;
    port: ChannelSendingPort | undefined;
  }> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          scope.organizationPublicId,
        );
        if (isWrite) assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
        else assertTeamOrganizationForRead({ organization });
        const row = await this.automationRepository.findLiveByPublicId({
          organizationId: organization.id,
          automationPublicId,
        });
        if (row === null) throw automationNotFoundError();
        return {
          organizationId: organization.id,
          automationId: row.id,
          port: this.ports.sendingPorts?.[row.channel as keyof ChannelSendingPorts],
        };
      },
    });
  }

  /**
   * How many of the organization's automations have their email or phone question step on (the
   * move down's notice, WC-38, AC-23.8) — the steps stay saved and are skipped per job (AUC10).
   *
   * @remarks
   * Algorithm: one count in the caller's organization scope. Failure modes: a database error
   * propagates. Side effects: none.
   */
  async countAutomationsWithQuestionStepsOn({
    scope,
    organizationId,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
  }): Promise<number> {
    return withAppDatabaseContext({
      scope,
      callback: () => this.automationRepository.countWithQuestionStepsOn(organizationId),
    });
  }

  /**
   * Its failed messages of about the last 30 days, counted (route 36, AU18, D72) — never `unknown`,
   * `skipped`, `expired` or `cancelled`; changes nothing.
   *
   * @remarks
   * Algorithm: the automation read, then its channel's summary. Failure modes: `404
   * automation_not_found`. Side effects: none.
   */
  async summarizeAutomationFailedMessages({
    scope,
    automationPublicId,
  }: Pick<
    AutomationActionInput,
    'scope' | 'automationPublicId'
  >): Promise<FailedMessagesSummaryOutput> {
    const { organizationId, automationId, port } = await this.resolveAutomationMessages({
      scope,
      automationPublicId,
      isWrite: false,
    });
    const summary = await port?.summarizeFailedMessages({
      scope,
      organizationId,
      by: 'automation',
      id: automationId,
      ownerPublicId: automationPublicId,
    });
    return serializeFailedMessagesSummary(summary ?? emptyFailedMessagesSummary());
  }

  /**
   * Retries its failed messages (route 37, AU18, D72): the allowed ones go back to `waiting`, each at
   * most once — none while its text is still refused (`text_refused`). Answers the object and the
   * press (the controller's audit counts).
   *
   * @remarks
   * Algorithm: the automation read (a write's team check), then its channel's retry. Failure modes:
   * `404 automation_not_found`, `422` for a personal organization. Side effects: the channel's.
   */
  async retryAutomationFailedMessages({
    scope,
    automationPublicId,
  }: Pick<AutomationActionInput, 'scope' | 'automationPublicId'>): Promise<{
    data: FailedMessagesRetryOutput;
    retry: ChannelFailedMessagesRetry;
  }> {
    const { organizationId, automationId, port } = await this.resolveAutomationMessages({
      scope,
      automationPublicId,
      isWrite: true,
    });
    const retry = (await port?.retryFailedMessages({
      scope,
      organizationId,
      by: 'automation',
      id: automationId,
      ownerPublicId: automationPublicId,
    })) ?? { summary: emptyFailedMessagesSummary(), expectedRetryCount: 0, isQueued: false };
    return { data: serializeFailedMessagesRetry(retry), retry };
  }

  /**
   * Duplicates an automation as a draft (route 34, AU15): "<name> (copy)" (cut to 255) on the same
   * account, `steps` and settings copied (files by the same upload ids); counters, reply state,
   * backfills, the stop, the next-post state and the cancel cut-off not copied; a `ref_link` one gets
   * a new free `ref_code`. From any status. Sent `public_reply_texts` replace the copied lines (AL9).
   *
   * @remarks
   * Algorithm: one unit — the team check, the source read, the insert. Failure modes: `404`. Side
   * effects: one row.
   */
  async duplicateAutomation({
    scope,
    automationPublicId,
    actingUserPublicId,
    publicReplyTexts,
  }: AutomationDuplicateInput): Promise<AutomationOutput> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          scope.organizationPublicId,
        );
        assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
        const source = await this.automationRepository.findLiveByPublicId({
          organizationId: organization.id,
          automationPublicId,
        });
        if (source === null) throw automationNotFoundError();
        const fields = toWritableFields(source);
        const suffixRoom = AUTOMATION_NAME_MAX_LENGTH - AUTOMATION_DUPLICATE_NAME_SUFFIX.length;
        fields.name = `${source.name.slice(0, suffixRoom)}${AUTOMATION_DUPLICATE_NAME_SUFFIX}`;
        // The new lines, when sent, replace the copied ones (AL9, L-D9).
        if (publicReplyTexts !== undefined) fields.public_reply_texts = publicReplyTexts;
        if (AUTOMATION_NEXT_TARGET_SCOPES.includes(fields.target_scope)) {
          fields.target_starts_at = null;
          fields.target_ends_at = null;
          fields.target_instagram_media_id = null;
        }
        fields.ref_code =
          source.ref_code === null
            ? null
            : await this.freeRefCode({
                organizationId: organization.id,
                channelAccountId: source.channel_account_id,
                base: source.ref_code,
              });
        const createdByUserId =
          await this.organizationService.resolveUserInternalIdByPublicId(actingUserPublicId);
        const row = await withRefCodeRace(() =>
          this.automationRepository.insert({
            organizationId: organization.id,
            channelAccountId: source.channel_account_id,
            channel: source.channel,
            fields,
            createdByUserId,
          }),
        );
        return this.serialize({
          scope,
          organizationId: organization.id,
          row: { ...row, channel_account_public_id: source.channel_account_public_id },
        });
      },
    });
  }

  /**
   * Deletes an automation (route 31, AU16, P11): soft delete with the optional reason, every
   * registered open-run cancel step, and the channel's waiting-message cancel (when wired) — one
   * transaction. Returns its public id and the cancelled run count for the audit entry.
   *
   * @remarks
   * Algorithm: one unit — the team check, the row locked `FOR UPDATE`, the soft delete, the steps in
   * order; a starter-question one enqueues the sync after commit. Contacts it collected stay.
   * Failure modes: `404 automation_not_found`; a step that throws rolls back. Side effects: the row
   * and the steps' writes.
   */
  async deleteAutomation({
    scope,
    automationPublicId,
    removal,
    deletedByUserPublicId,
  }: AutomationDeleteInput): Promise<AutomationDeleteResult> {
    return withAppDatabaseContext({
      scope,
      callback: async (databaseHandle) => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          scope.organizationPublicId,
        );
        assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
        const stored = await this.automationRepository.lockLiveByPublicId({
          organizationId: organization.id,
          automationPublicId,
        });
        if (stored === null) throw automationNotFoundError();
        const updatedByUserId =
          await this.organizationService.resolveUserInternalIdByPublicId(deletedByUserPublicId);
        const deleted = await this.automationRepository.softDelete({
          organizationId: organization.id,
          automationId: stored.id,
          reason: removal.reason,
          note: removal.note,
          updatedByUserId,
        });
        if (deleted === null) throw automationNotFoundError();
        let cancelledRunCount = 0;
        for (const cancelOpenRuns of this.openRunCancelSteps) {
          cancelledRunCount += await cancelOpenRuns({
            scope,
            organizationId: organization.id,
            automationId: stored.id,
            databaseHandle,
          });
        }
        const sendingPort = this.ports.sendingPorts?.[stored.channel as keyof ChannelSendingPorts];
        if (sendingPort !== undefined) {
          await sendingPort.cancelWaitingMessages({
            organizationId: organization.id,
            by: 'automation',
            id: stored.id,
            reason: 'automation_deleted',
          });
        }
        if (stored.trigger_type === 'starter_question' && stored.status === 'live') {
          await this.enqueueStarterQuestionSync({
            scope,
            channelAccountPublicId: stored.channel_account_public_id,
          });
        }
        return { automationPublicId: stored.public_id, cancelledRunCount };
      },
    });
  }

  /**
   * Restores a deleted automation (change-automation-lifecycle route 4, AL3): a draft stays a draft,
   * a live or paused one comes back paused; the delete reason and note cleared; a link name another
   * automation took meanwhile is replaced by a free one with warning `ref_code_changed`.
   *
   * @remarks
   * Algorithm: one unit — the team check, the deleted row locked `FOR UPDATE`, its link name checked
   * (a free one from the old name when taken, under the link-name race guard), the restore.
   * Failure modes: `404 automation_not_found` when it is missing, not deleted, purged (after
   * `AUTOMATION_TOMBSTONE_RETENTION_DAYS`) or another organization's. Side effects: the row only —
   * the runs its delete cancelled stay cancelled; the 10-second lock is not started (L-D16).
   */
  async restoreAutomation({
    scope,
    automationPublicId,
    actingUserPublicId,
  }: AutomationActionInput): Promise<{
    automation: AutomationOutput;
    warnings: AutomationWarning[];
  }> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          scope.organizationPublicId,
        );
        assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
        const stored = await this.automationRepository.lockDeletedByPublicId({
          organizationId: organization.id,
          automationPublicId,
        });
        if (stored === null) throw automationNotFoundError();
        const warnings: AutomationWarning[] = [];
        let refCode = stored.ref_code;
        if (refCode !== null) {
          const holder = await this.automationRepository.findOtherWithRefCode({
            organizationId: organization.id,
            channelAccountId: stored.channel_account_id,
            excludedAutomationId: stored.id,
            refCode,
          });
          if (holder !== null) {
            refCode = await this.freeRefCode({
              organizationId: organization.id,
              channelAccountId: stored.channel_account_id,
              base: stored.ref_code,
            });
            warnings.push({
              reason: 'ref_code_changed',
              field: 'ref_code',
              messageKey: 'errors:automationWarnings.refCodeChanged',
              messageParams: {
                previous: stored.ref_code ?? '',
                name: holder.name,
                ref_code: refCode,
              },
            });
          }
        }
        const updatedByUserId =
          await this.organizationService.resolveUserInternalIdByPublicId(actingUserPublicId);
        const row = await withRefCodeRace(() =>
          this.automationRepository.restore({
            organizationId: organization.id,
            automationId: stored.id,
            refCode,
            updatedByUserId,
          }),
        );
        if (row === null) throw automationNotFoundError();
        const automation = await this.serialize({
          scope,
          organizationId: organization.id,
          row: { ...row, channel_account_public_id: stored.channel_account_public_id },
        });
        return { automation, warnings };
      },
    });
  }

  /**
   * The account's live, not-stopped comment and ad-comment automations — what the missed-comment
   * look (WC-26, sub-domain 5) asks whether a watched post is still watched.
   *
   * @remarks
   * Algorithm: one read of the account's run candidates in the caller's organization scope, kept to
   * `comment` and `ad_comment`. Failure modes: a database error propagates. Side effects: none.
   */
  async listLiveCommentAutomations({
    scope,
    channelAccount,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    channelAccount: { organizationId: number; channelAccountId: number };
  }): Promise<AutomationRow[]> {
    const candidates = await withAppDatabaseContext({
      scope,
      // Only the ones whose active window holds now (feat-automation-triggers AT5): an upcoming one is
      // watched once it starts, an ended one never again.
      callback: () =>
        this.automationRepository.listRunCandidates({ ...channelAccount, at: new Date() }),
    });
    return candidates.filter(
      (candidate) =>
        candidate.trigger_type === 'comment' || candidate.trigger_type === 'ad_comment',
    );
  }

  /**
   * Links a new post to the waiting "next post" automations of its account (AU20, P12) — every live
   * one that went live at or before the post's publish time; no end date. Returns their public ids.
   *
   * @remarks
   * Algorithm: in the caller's organization scope (a caller's open unit is joined): the
   * organization's `AUTOMATION_NEXT_POST` advisory lock, then one conditional `UPDATE`. Failure
   * modes: a database error propagates. Side effects: the linked rows; safe to repeat. Notes: called
   * by intake for a commented post and by the 15-minute linking sweep's task (WC-43, R41).
   */
  async linkNextPostAutomations({
    scope,
    channelAccountPublicId,
    instagramMediaId,
    publishedAt,
  }: AutomationLinkNextPostInput): Promise<string[]> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          scope.organizationPublicId,
        );
        await acquireResourceQuotaLock({
          namespace: RESOURCE_QUOTA_LOCK_NAMESPACE.AUTOMATION_NEXT_POST,
          key: organization.id,
        });
        const linkedPublicIds = await this.automationRepository.linkNextPost({
          organizationId: organization.id,
          channelAccountPublicId,
          instagramMediaId,
          publishedAt,
        });
        if (linkedPublicIds.length > 0) {
          logger.info(
            {
              organizationPublicId: scope.organizationPublicId,
              channelAccountPublicId,
              automationPublicIds: linkedPublicIds,
            },
            'app.automation.next_post_linked',
          );
        }
        return linkedPublicIds;
      },
    });
  }

  /**
   * The internal id of the organization's automation with this public id, deleted ones included —
   * the contacts list's `automation_id` filter (CT5); `null` when there is none.
   *
   * @remarks
   * Algorithm: one read in the caller's scope (joins its unit). Failure modes: none. Side effects:
   * none.
   */
  async findAutomationIdForFilter({
    scope,
    organizationId,
    automationPublicId,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    /** `tenancy.organizations.id` of the scope's organization. */
    organizationId: number;
    /** `aut_…` from the query. */
    automationPublicId: string;
  }): Promise<number | null> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const row = await this.automationRepository.findByPublicIdIncludingDeleted({
          organizationId,
          automationPublicId,
        });
        return row?.id ?? null;
      },
    });
  }

  /**
   * Stops an automation whose texts Instagram refused 5 times in a row (`bad_text`, plan §33.1,
   * §33.2 rule 7; WC-57 "a refused text" — ROUTE row R54) and tells its owners once.
   *
   * @remarks
   * - **Algorithm:** one unit in the caller's scope: `markStoppedForRefusedText` (only a live, not
   *   yet stopped automation), then `notifyOrganizationKind` (`automation.stopped`, the
   *   `automationStopped` copy, `data.problem` `refused_text`, key
   *   `automation-stopped:<aut_…>:bad_text`) in the same unit.
   * - **Failure modes:** a database or notice error propagates (the send core logs it; the message
   *   result is already saved, and the next refused text tries the stop again).
   * - **Side effects:** the automation's stop columns; notification and outbox rows.
   * - **Notes:** a stopped automation's messages are passed over by the lanes (they wait); a saved
   *   text change clears the stop (AU12). Answers whether this call stopped it.
   */
  async stopForRefusedText({
    scope,
    organizationId,
    automationId,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    automationId: number;
  }): Promise<boolean> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const stopped = await this.automationRepository.markStoppedForRefusedText({
          organizationId,
          automationId,
        });
        if (stopped === null) return false;
        await notifyOrganizationKind({
          scope,
          type: 'automation.stopped',
          copy: {
            key: 'automationStopped',
            values: {
              automationName: stopped.name,
              username: stopped.accountDisplayName.replace(/^@/, ''),
            },
          },
          dedupeKey: `automation-stopped:${stopped.publicId}:bad_text`,
          actionPath: `/automations/${stopped.publicId}`,
          data: { problem: 'refused_text', automation_id: stopped.publicId },
        });
        logger.info(
          {
            organizationPublicId: scope.organizationPublicId,
            automationPublicId: stopped.publicId,
          },
          'app.automation.stopped_bad_text',
        );
        return true;
      },
    });
  }

  /**
   * The account's live starter-question automations and their questions, oldest first — what the
   * starter-question sync and the account set-up write to Instagram (WC-30, WC-31, IA6).
   *
   * @remarks
   * Algorithm: one read in the caller's scope (a job scope in the task worker). Failure modes: none.
   * Side effects: none. Notes: go-live keeps the account at four questions (AU13 check 8).
   */
  async listLiveStarterQuestions({
    scope,
    organizationId,
    channelAccountId,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    /** `app.channel_accounts.id`. */
    channelAccountId: number;
  }): Promise<Array<{ automationPublicId: string; questions: string[] }>> {
    const rows = await withAppDatabaseContext({
      scope,
      callback: () =>
        this.automationRepository.listLiveStarterQuestionAutomations({
          organizationId,
          channelAccountId,
        }),
    });
    return rows.map((row) => ({ automationPublicId: row.publicId, questions: row.questions }));
  }

  /** Go-live's every check (AU13), answered as a list. */
  private async listGoLiveProblems({
    scope,
    organizationId,
    stored,
    fields,
    account,
    entitlement,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    stored: AutomationWithAccountRow;
    fields: AutomationWritableFields;
    account: AutomationChannelAccount;
    /** Go-live's one snapshot (P24): the month check and the feature check read it. */
    entitlement: EntitlementSnapshot;
  }): Promise<AutomationProblem[]> {
    const problems: AutomationProblem[] = [];
    const isAccountUsable =
      account.connection_status === 'connected' &&
      account.channel_connection_status !== 'error' &&
      account.channel_connection_status !== 'revoked';
    if (!isAccountUsable) {
      problems.push({
        field: 'channel_account_id',
        reason: 'account_not_connected',
        messageKey: 'errors:automationProblems.account_not_connected',
      });
    }
    if (this.ports.monthLimit !== undefined) {
      const reached = await this.ports.monthLimit.readMonthLimitReached({
        scope,
        organizationId,
        entitlement,
      });
      if (reached !== null) {
        // change-instagram-ux-polish ML3: the message names the day the count starts again.
        problems.push({
          field: 'channel_account_id',
          reason: 'month_limit_reached',
          messageKey: 'errors:automationProblems.month_limit_reached',
          messageParams: { resets_on: reached.resetsOn },
        });
      }
    }
    problems.push(...listAutomationContentProblems(fields));
    const featureProblems = await this.channelAccountPort.listChannelAccountAutomationProblems({
      scope,
      organizationId,
      channelAccountId: account.id,
      channel: account.channel,
      parts: listAutomationFeatureParts(fields),
      entitlement,
    });
    problems.push(...featureProblems.map((item) => featureProblem(item)));
    const key = {
      organizationId,
      channelAccountId: stored.channel_account_id,
      excludedAutomationId: stored.id,
    };
    if (fields.trigger_type === 'starter_question') {
      problems.push(...(await this.listStarterQuestionProblems({ key, fields })));
    }
    if (fields.ref_code !== null) {
      const holder = await this.automationRepository.findOtherWithRefCode({
        ...key,
        refCode: fields.ref_code,
      });
      if (holder !== null) {
        problems.push({
          field: 'ref_code',
          reason: 'ref_code_taken',
          messageKey: 'errors:automationProblems.ref_code_taken',
          messageParams: { name: holder.name },
        });
      }
    }
    problems.push(...(await this.listCatchAllProblems({ key, fields })));
    problems.push(...(await this.listMessageFileProblems({ scope, fields })));
    return problems;
  }

  /**
   * A live save's account checks (fix B-01): go-live's account-wide checks for what the save
   * changes, so a save cannot reach a state go-live refuses.
   *
   * @remarks
   * Algorithm: the catch-all check when the way to start moves into a catch-all one; the
   * starter-question checks when the questions change; the one feature check on the parts the save
   * adds (a way-to-start item only when it changed) — all listed together. Called with the account
   * locked before the automation, so a concurrent save or go-live waits.
   * Failure modes: none of its own; the caller throws `409 automation_not_ready`.
   * Side effects: none.
   * Notes: the account-connected, month-limit, ref-code and file checks are go-live's alone — a
   * paused one's resume is go-live (P-D6).
   */
  private async listLiveSaveAccountProblems({
    scope,
    organizationId,
    stored,
    merged,
    account,
    entitlement,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    stored: AutomationWithAccountRow;
    merged: AutomationWritableFields;
    account: AutomationChannelAccount;
    /** The save's one plan snapshot (P24). */
    entitlement: EntitlementSnapshot;
  }): Promise<AutomationProblem[]> {
    const storedFields = toWritableFields(stored);
    const key = {
      organizationId,
      channelAccountId: stored.channel_account_id,
      excludedAutomationId: stored.id,
    };
    const problems: AutomationProblem[] = [];
    const { parts, isTriggerTypeChanged } = listAddedFeatureParts({
      stored: storedFields,
      merged,
    });
    if (
      isTriggerTypeChanged ||
      parts.steps.length > 0 ||
      parts.messageKinds.length > 0 ||
      parts.features.length > 0
    ) {
      const featureProblems = await this.channelAccountPort.listChannelAccountAutomationProblems({
        scope,
        organizationId,
        channelAccountId: account.id,
        channel: account.channel,
        parts,
        entitlement,
      });
      problems.push(
        ...featureProblems
          .filter((item) => isTriggerTypeChanged || item.kind !== 'trigger_type')
          .map((item) => featureProblem(item)),
      );
    }
    if (
      merged.trigger_type === 'starter_question' &&
      isStarterQuestionSyncNeeded({ stored: storedFields, merged })
    ) {
      problems.push(...(await this.listStarterQuestionProblems({ key, fields: merged })));
    }
    if (isTriggerTypeChanged) {
      problems.push(...(await this.listCatchAllProblems({ key, fields: merged })));
    }
    return problems;
  }

  /** Go-live's catch-all check (AU13): one live `first_message` and one `default_reply` per account. */
  private async listCatchAllProblems({
    key,
    fields,
  }: {
    key: AutomationAccountKey;
    fields: AutomationWritableFields;
  }): Promise<AutomationProblem[]> {
    if (!AUTOMATION_CATCH_ALL_TRIGGER_TYPES.includes(fields.trigger_type)) return [];
    const other = await this.automationRepository.findOtherLiveOfTriggerType({
      ...key,
      triggerType: fields.trigger_type,
    });
    if (other === null) return [];
    return [
      {
        field: 'trigger_type',
        reason: 'catch_all_taken',
        messageKey: 'errors:automationProblems.catch_all_taken',
        messageParams: { name: other.name },
      },
    ];
  }

  /**
   * Go-live's starter-question checks (AU13), also run by a live save that lands on
   * `starter_question` with its way to start or questions changed (B-04): at most
   * {@link AUTOMATION_STARTER_QUESTIONS_MAX_COUNT} across the account's live automations, and no
   * question repeated (case- and space-insensitive) there or within this automation.
   */
  private async listStarterQuestionProblems({
    key,
    fields,
  }: {
    key: AutomationAccountKey;
    fields: AutomationWritableFields;
  }): Promise<AutomationProblem[]> {
    const problems: AutomationProblem[] = [];
    const others = await this.automationRepository.listOtherLiveStarterQuestions(key);
    const total = others.length + fields.starter_questions.length;
    if (total > AUTOMATION_STARTER_QUESTIONS_MAX_COUNT) {
      problems.push({
        field: 'starter_questions',
        reason: 'starter_questions_over_limit',
        messageKey: 'errors:automationProblems.starter_questions_over_limit',
        messageParams: { max: AUTOMATION_STARTER_QUESTIONS_MAX_COUNT },
      });
    }
    const othersLowered = new Set(others.map((question) => question.trim().toLowerCase()));
    const ownLowered = fields.starter_questions.map((question) => question.trim().toLowerCase());
    if (
      ownLowered.some((question) => othersLowered.has(question)) ||
      new Set(ownLowered).size !== ownLowered.length
    ) {
      problems.push({
        field: 'starter_questions',
        reason: 'starter_question_repeated',
        messageKey: 'errors:automationProblems.starter_question_repeated',
      });
    }
    return problems;
  }

  /** Go-live's message-file check (AU13): every upload the steps use is still usable (none without the port). */
  private async listMessageFileProblems({
    scope,
    fields,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    fields: AutomationWritableFields;
  }): Promise<AutomationProblem[]> {
    const problems: AutomationProblem[] = [];
    if (this.ports.messageFiles === undefined) return problems;
    for (const upload of listAutomationUploads(fields.steps)) {
      const file = await this.ports.messageFiles.findUsableMessageFile({
        scope,
        uploadPublicId: upload.uploadPublicId,
      });
      if (file === null) {
        problems.push({
          field: upload.field,
          reason: 'file_not_usable',
          messageKey: 'errors:automationProblems.file_not_usable',
        });
      }
    }
    return problems;
  }

  /**
   * The organization's entitlement for this request (change-plan-gates AP1, P24): the one the caller
   * holds (go-live's guard snapshot), else one resolve through the entitlement module.
   */
  private async readEntitlement({
    scope,
    entitlement,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    entitlement?: EntitlementSnapshot | undefined;
  }): Promise<EntitlementSnapshot> {
    return readEntitlementSnapshot({
      entitlementService: this.entitlementService,
      scope,
      entitlement,
    });
  }

  /**
   * `403 plan_lacks_feature` when a save turns on a PRO part the plan lacks (AU4 (2)) — the first
   * such switch off in `can()`, refused through the entitlement module's `buildPlanRefusal`
   * (change-plan-gates AP3: `feature`, `upgrade_required: true`).
   */
  private assertNoProFeatureTurnedOn({
    entitlement,
    stored,
    merged,
  }: {
    entitlement: EntitlementSnapshot;
    stored: AutomationWritableFields;
    merged: AutomationWritableFields;
  }): void {
    const before = new Set(listAutomationProFeatures(stored));
    const turnedOn = listAutomationProFeatures(merged).filter((feature) => !before.has(feature));
    const lacking = turnedOn
      .map((feature) => CHANNEL_FEATURES[feature].planSwitch)
      .find(
        (planSwitch): planSwitch is PlanFeatureKey =>
          planSwitch !== null && !can({ snapshot: entitlement, key: planSwitch }),
      );
    if (lacking !== undefined)
      throw buildPlanRefusal({ reason: 'plan_lacks_feature', feature: lacking });
  }

  /** A save's `ref_code`: a `ref_link` without one gets a free one; a given one must be free (D43). */
  private async resolveRefCode({
    organizationId,
    channelAccountId,
    excludedAutomationId,
    fields,
  }: {
    organizationId: number;
    channelAccountId: number;
    excludedAutomationId: number | null;
    fields: AutomationWritableFields;
  }): Promise<string | null> {
    if (fields.ref_code === null) {
      return fields.trigger_type === 'ref_link'
        ? this.freeRefCode({ organizationId, channelAccountId, base: null })
        : null;
    }
    const holder = await this.automationRepository.findOtherWithRefCode({
      organizationId,
      channelAccountId,
      excludedAutomationId,
      refCode: fields.ref_code,
    });
    if (holder !== null) throw refCodeExistsError(holder.name);
    return fields.ref_code;
  }

  /** A `ref_code` no automation of the account holds: `base` plus a random tail, tried a few times. */
  private async freeRefCode({
    organizationId,
    channelAccountId,
    base,
  }: {
    organizationId: number;
    channelAccountId: number;
    base: string | null;
  }): Promise<string> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = generateAutomationRefCode(base);
      const holder = await this.automationRepository.findOtherWithRefCode({
        organizationId,
        channelAccountId,
        excludedAutomationId: null,
        refCode: candidate,
      });
      if (holder === null) return candidate;
    }
    throw refCodeExistsError(base ?? '');
  }

  /** `409 next_post_already_linked` — a save changes a linked "next post"'s target (AU20). */
  private assertNextPostLinkUnchanged({
    stored,
    changes,
  }: {
    stored: AutomationRow;
    changes: AutomationUpdateInput['changes'];
  }): void {
    if (stored.next_post_status !== 'linked') return;
    const isScopeChanged =
      changes.target_scope !== undefined && changes.target_scope !== stored.target_scope;
    const isMediaChanged =
      changes.target_instagram_media_id !== undefined &&
      changes.target_instagram_media_id !== stored.target_instagram_media_id;
    if (isScopeChanged || isMediaChanged) {
      throw new ConflictError('errors:nextPostAlreadyLinked').withReason(
        'next_post_already_linked',
      );
    }
  }

  /**
   * The `next` target as the server keeps it (AU20): the go-live time and, once linked, the post; a
   * scope that leaves `next` keeps the client's target.
   */
  /**
   * `from_post` (feat-automation-triggers AT7, T-D18): the picked post's stored publish time into
   * `target_starts_at` on every save (read-only — the body's value never wins), no end, no story; a
   * post not stored leaves it empty, which go-live answers `target_post_not_found`.
   */
  private async withFromPostTarget({
    scope,
    organizationId,
    channelAccountId,
    merged,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    channelAccountId: number;
    merged: AutomationWritableFields;
  }): Promise<AutomationWritableFields> {
    if (merged.target_scope !== 'from_post') return merged;
    const mediaId = merged.target_instagram_media_id;
    const publishedAt =
      mediaId === null
        ? null
        : ((await this.ports.storedPosts?.readStoredPostPublishedAt({
            scope,
            organizationId,
            channelAccountId,
            mediaId,
          })) ?? null);
    return {
      ...merged,
      target_starts_at: publishedAt,
      target_ends_at: null,
      target_instagram_story_id: null,
    };
  }

  private withNextPostTarget({
    stored,
    merged,
  }: {
    stored: AutomationRow;
    merged: AutomationWritableFields;
  }): AutomationWritableFields {
    if (!AUTOMATION_NEXT_TARGET_SCOPES.includes(merged.target_scope)) return merged;
    // The same scope (`next`, or `next_live` — AM9) keeps its go-live time and lock.
    const isStillNext = isNextTargetScope(stored) && stored.target_scope === merged.target_scope;
    return {
      ...merged,
      target_starts_at: nextTargetStartsAt({ stored, isStillNext }),
      target_ends_at: null,
      target_instagram_story_id: null,
      target_instagram_media_id:
        isStillNext && stored.next_post_status === 'linked'
          ? stored.target_instagram_media_id
          : null,
    };
  }

  /**
   * A live edit's removed steps and messages (plan §5.1 — `cancelled_by_owner`, sub-domain 6): their
   * waiting messages end through the channel's sending port when it is wired (R19).
   */
  private async skipRemovedWaitingMessages({
    stored,
    merged,
    organizationId,
  }: {
    stored: AutomationRow;
    merged: AutomationWritableFields;
    organizationId: number;
  }): Promise<void> {
    const sendingPort = this.ports.sendingPorts?.[stored.channel as keyof ChannelSendingPorts];
    if (sendingPort === undefined || stored.status === 'draft') return;
    const storedCount = stored.steps.messages?.length ?? 0;
    const mergedCount = merged.steps.messages?.length ?? 0;
    const isStepRemoved = (['hello', 'follow', 'email', 'phone'] as const).some(
      (part) => stored.steps[part]?.on === true && merged.steps[part]?.on !== true,
    );
    if (mergedCount < storedCount || isStepRemoved) {
      await sendingPort.cancelWaitingMessages({
        organizationId,
        by: 'automation',
        id: stored.id,
        reason: 'cancelled_by_owner',
      });
    }
  }

  /**
   * Refuses a status change inside the 10-second lock (AL4): `409 automation_recently_changed`.
   *
   * @remarks
   * Algorithm: reads the seconds left on the database clock (`state_changed_at`), under the row lock
   * the caller already holds, so two tabs or a double tap never both change the status.
   * Failure modes: throws `automationRecentlyChangedError`. Side effects: none (one read).
   */
  private async assertStateChangeAllowed({
    organizationId,
    automationId,
  }: {
    organizationId: number;
    automationId: number;
  }): Promise<void> {
    const waitSeconds = await this.automationRepository.readStateChangeWaitSeconds({
      organizationId,
      automationId,
      cooldownSeconds: AUTOMATION_STATE_CHANGE_COOLDOWN_SECONDS,
    });
    if (waitSeconds > 0) throw automationRecentlyChangedError(waitSeconds);
  }

  /**
   * The shared-keyword warnings of a live save or go-live (D39) — never a refusal. Only other live
   * automations of the same way to start count; `any` (or an empty list where the matcher takes it)
   * clashes with every one of them, both ways (feat-automation-triggers AT9); each warning names the
   * one that answers — keyword-matched before `any` (T-D9), then the newest go-live (AL6, AL5).
   */
  private async listKeywordWarnings({
    automation,
  }: {
    automation: Pick<
      AutomationRow,
      | 'id'
      | 'name'
      | 'organization_id'
      | 'channel_account_id'
      | 'trigger_type'
      | 'keywords'
      | 'keyword_match'
      | 'published_at'
    >;
  }): Promise<AutomationWarning[]> {
    const others = await this.automationRepository.listOtherLiveSharingKeywords({
      organizationId: automation.organization_id,
      channelAccountId: automation.channel_account_id,
      excludedAutomationId: automation.id,
      triggerType: automation.trigger_type,
      keywords: automation.keywords,
      keywordMatch: effectiveAutomationKeywordMatch({
        triggerType: automation.trigger_type,
        keywords: automation.keywords,
        keywordMatch: automation.keyword_match,
      }),
      isMatchWithoutKeywords: AUTOMATION_ANY_KEYWORD_TRIGGER_TYPES.includes(
        automation.trigger_type as AutomationTriggerType,
      ),
      limit: AUTOMATION_KEYWORD_SHARED_WARNINGS_MAX_COUNT,
    });
    const own = new Set(automation.keywords);
    return others.map((other) => {
      const winner =
        byKeywordThenNewest<
          Pick<AutomationRow, 'id' | 'published_at' | 'keywords' | 'keyword_match'>
        >({
          left: automation,
          right: other,
        }) <= 0
          ? automation
          : other;
      const keyword = other.keywords.find((candidate) => own.has(candidate));
      // One side keyword-matched, the other "any": the keyword one answers first (T-D9).
      const isKeywordBeforeAny = isKeywordSpecific(automation) !== isKeywordSpecific(other);
      const messageKey = keywordSharedMessageKey({ isKeywordBeforeAny, keyword });
      const loser = winner === automation ? other : automation;
      return {
        reason: 'keyword_shared',
        field: 'keywords',
        messageKey,
        messageParams: {
          keyword: keyword ?? '',
          name: isKeywordBeforeAny ? loser.name : other.name,
          winner: winner.name,
        },
      };
    });
  }

  /**
   * Asks the channel to upload the automation's message files after commit (WC-32, R46) — none, or
   * no port, does nothing; a failed add is logged (the send uploads the file before its first send).
   */
  private async requestAttachmentUploads({
    scope,
    channelAccountPublicId,
    uploadPublicIds,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    channelAccountPublicId: string;
    uploadPublicIds: readonly string[];
  }): Promise<void> {
    const port = this.ports.attachmentUploads;
    if (port === undefined || uploadPublicIds.length === 0) return;
    await runEnqueueAfterCommit(async () => {
      try {
        await port.requestAttachmentUploads({
          organizationPublicId: scope.organizationPublicId,
          channelAccountPublicId,
          uploadPublicIds,
        });
      } catch (error) {
        logger.warn(
          { error_name: (error as Error | null)?.name, channelAccountPublicId },
          'app.automation.attachment_upload_enqueue_failed',
        );
      }
    });
  }

  /** Enqueues the starter-question sync after commit when wired (IA6, R40). */
  private async enqueueStarterQuestionSync({
    scope,
    channelAccountPublicId,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    channelAccountPublicId: string;
  }): Promise<void> {
    const queue = this.ports.starterQuestionSync;
    if (queue === undefined) return;
    await runEnqueueAfterCommit(() =>
      queue.enqueueStarterQuestionSync({
        organizationPublicId: scope.organizationPublicId,
        channelAccountPublicId,
      }),
    );
  }

  /**
   * Serializes one row: its users' public ids, counts, PRO parts off (`can()` over the request's
   * snapshot, else one resolve) and the account's username.
   */
  private async serialize({
    scope,
    organizationId,
    row,
    account,
    entitlement,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    row: AutomationWithAccountRow;
    account?: AutomationChannelAccount | null | undefined;
    /** The request's snapshot when an earlier step resolved it (P24). */
    entitlement?: EntitlementSnapshot | undefined;
  }): Promise<AutomationOutput> {
    const userIds = [row.created_by_user_id, row.updated_by_user_id].filter(
      (userId): userId is number => userId !== null,
    );
    const userPublicIds =
      userIds.length === 0
        ? new Map<number, string>()
        : await this.organizationService.resolveUserPublicIdsByInternalIds([...new Set(userIds)]);
    const userPublicIdOf = (userId: number | null) =>
      userId === null ? null : (userPublicIds.get(userId) ?? null);
    const counts = await this.countService.readCounts({
      scope,
      organizationId,
      automationIds: [row.id],
    });
    const snapshot = await this.readEntitlement({ scope, entitlement });
    const proPartsOff: ChannelFeature[] = listAutomationProFeatures(toWritableFields(row)).filter(
      (feature) => {
        const planSwitch = CHANNEL_FEATURES[feature].planSwitch;
        return planSwitch !== null && !can({ snapshot, key: planSwitch });
      },
    );
    const resolvedAccount =
      account === undefined && row.trigger_type === 'ref_link'
        ? await this.channelAccountPort.readAutomationAccount({
            scope,
            organizationId,
            account: { channelAccountId: row.channel_account_id },
          })
        : account;
    const openBackfill =
      (await this.ports.openBackfills?.findOpenAutomationBackfill({
        scope,
        organizationId,
        automationId: row.id,
        automationPublicId: row.public_id,
      })) ?? null;
    return serializeAutomation({
      automation: row,
      channel_account_public_id: row.channel_account_public_id,
      created_by_user_public_id: userPublicIdOf(row.created_by_user_id),
      updated_by_user_public_id: userPublicIdOf(row.updated_by_user_id),
      counts: counts.get(row.id),
      pro_parts_off: proPartsOff,
      username: resolvedAccount?.username ?? null,
      open_backfill: openBackfill,
    });
  }
}

/**
 * Whether a stored automation waits for (or is locked to) the next post or Live — `next` or
 * `next_live` (AU20, feat-automation-messages AM9); a Live comment's stored `any` is not.
 */
function isNextTargetScope(row: AutomationRow): boolean {
  return AUTOMATION_NEXT_TARGET_SCOPES.includes(row.target_scope as AutomationTargetScope);
}

/**
 * The go-live time of a `next` target (AU20): kept while the stored scope is already `next`, else
 * none for a draft and now for a saved automation.
 */
function nextTargetStartsAt({
  stored,
  isStillNext,
}: {
  stored: AutomationRow;
  isStillNext: boolean;
}): Date | null {
  if (isStillNext) return stored.target_starts_at;
  return stored.status === 'draft' ? null : new Date();
}

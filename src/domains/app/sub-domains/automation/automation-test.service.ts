import { withAppDatabaseContext } from '@/infrastructure/database/contexts/database-context.js';
import { NotFoundError } from '@/shared/errors/index.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { assertTeamOrganizationForRead } from '@/domains/tenancy/sub-domains/organization/organization-capability.js';
import type { ChannelAccountService } from '@/domains/app/sub-domains/channel-account/channel-account.service.js';
import type { AutomationRunChannelAccount } from '@/domains/app/sub-domains/channel-account/channel-account.types.js';
import type { AutomationTriggerType } from './automation.constants.js';
import { AutomationRepository, type AutomationRow } from './automation.repository.js';
import { automationNotFoundError } from './automation.service.js';
import type {
  AutomationKeywordTestInput,
  AutomationKeywordTestOutput,
} from './automation.types.js';
import { AutomationRunRepository } from './automation-run/automation-run.repository.js';
import { AutomationRunOpenKeyRepository } from './automation-run/automation-run-open-key.repository.js';
import {
  buildOnceKey,
  onceReasonOf,
  organizationDayOf,
} from './automation-run/automation-run-step.util.js';
import {
  AUTOMATION_GATE_CHECKED_TRIGGER_TYPES,
  type AutomationTestFacts,
  buildAutomationTestSteps,
  defaultKeywordTestSource,
  keywordTestMatch,
  keywordTestReason,
} from './automation-test.util.js';

/**
 * A stored comment as the test reads it (AT3) — the channel's port fills it (AUC13).
 *
 * @remarks
 * Notes: `isThreadReply` comes from the stored parent comment id; `mediaPublishedAt` is `null` while
 * the post is not stored.
 */
export interface AutomationTestComment {
  /** Meta's comment id — the once key's event. */
  instagramCommentId: string;
  mediaId: string;
  mediaPublishedAt: Date | null;
  text: string | null;
  isThreadReply: boolean;
  /** The commenter's contact, when she is one. */
  contactPublicId: string | null;
}

/**
 * Her flags as the test reads them (AT3) — the contact port fills it.
 *
 * @remarks
 * Notes: `isPaused` = the owner paused automations for her; `isOptedOut` = she wrote a stop word.
 */
export interface AutomationTestContact {
  id: number;
  isPaused: boolean;
  isOptedOut: boolean;
}

/**
 * The ports the container wires (the automation folder imports no channel code — AUC13).
 *
 * @remarks
 * Notes: both readers run in the caller's unit (the test's `withAppDatabaseContext`); the
 * repositories default to new instances and are passed only by unit tests.
 */
export interface AutomationTestDependencies {
  organizationService: Pick<OrganizationService, 'requireOrganizationByPublicId'>;
  channelAccountService: Pick<ChannelAccountService, 'readAutomationRunAccount'>;
  /** A live stored comment of the account by its `igco_…` id, or `null` — read in the caller's unit. */
  readComment: (input: {
    organizationId: number;
    channelAccountId: number;
    commentPublicId: string;
  }) => Promise<AutomationTestComment | null>;
  /** Her live contact by its `con_…` id, or `null` — read in the caller's unit. */
  readContact: (input: {
    organizationId: number;
    contactPublicId: string;
  }) => Promise<AutomationTestContact | null>;
  automationRepository?: AutomationRepository;
  runRepository?: AutomationRunRepository;
  openKeyRepository?: AutomationRunOpenKeyRepository;
}

/**
 * Route 35 — "would this automation start?" (AU17, D39; extended by feat-never-silent routes-final § 2,
 * AT1–AT5, N-D19): her text through the engine's own matcher over this automation and the account's
 * live ones, then the post, the comment gate and her once rule — read without locks or writes.
 *
 * @remarks
 * - **Algorithm:** one read-only unit in the caller's scope — the team check, the automation (drafts
 *   and paused ones too, AT5), the optional stored comment (its text, post and commenter) and contact
 *   (AT3), the keyword match (`keywordTestMatch`) and the first answering live automation, her flags
 *   and the engine's `buildOnceKey` checked against her sent runs and her open run (no lock); then
 *   `buildAutomationTestSteps`. A source applies to an automation that starts from it.
 * - **Failure modes:** `404 automation_not_found`, `404 instagram_comment_not_found`,
 *   `404 contact_not_found`, `404 team_organization_required`.
 * - **Side effects:** none — no run, no log, no count, no Meta call (K1, AT4).
 * - **Notes:** whether it would *send* depends on Meta, her window and pacing at send time; the test
 *   says only whether a run would start (routes-final 2.10).
 */
export class AutomationTestService {
  private readonly automationRepository: AutomationRepository;
  private readonly runRepository: AutomationRunRepository;
  private readonly openKeyRepository: AutomationRunOpenKeyRepository;

  constructor(private readonly dependencies: AutomationTestDependencies) {
    this.automationRepository = dependencies.automationRepository ?? new AutomationRepository();
    this.runRepository = dependencies.runRepository ?? new AutomationRunRepository();
    this.openKeyRepository = dependencies.openKeyRepository ?? new AutomationRunOpenKeyRepository();
  }

  /**
   * Tests one automation (route 35).
   *
   * @remarks
   * Algorithm, failure modes and side effects: as the class.
   */
  async testAutomationKeyword({
    scope,
    automationPublicId,
    text: givenText,
    source,
    commentPublicId,
    mediaId: givenMediaId,
    contactPublicId: givenContactPublicId,
    now = new Date(),
  }: AutomationKeywordTestInput & { now?: Date }): Promise<AutomationKeywordTestOutput> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization =
          await this.dependencies.organizationService.requireOrganizationByPublicId(
            scope.organizationPublicId,
          );
        assertTeamOrganizationForRead({ organization });
        const organizationId = organization.id;
        const automation = await this.automationRepository.findLiveByPublicId({
          organizationId,
          automationPublicId,
        });
        if (automation === null) throw automationNotFoundError();
        const { comment, contact, contactPublicId } = await this.readGivenContext({
          organizationId,
          channelAccountId: automation.channel_account_id,
          commentPublicId,
          givenContactPublicId,
        });
        const text = comment === null ? (givenText ?? '') : (comment.text ?? '');
        const mediaId = comment?.mediaId ?? givenMediaId ?? null;
        const effectiveSource =
          comment === null ? (source ?? defaultKeywordTestSource(automation)) : 'comment';
        const ownMatch = keywordTestMatch({ automation, text, source: effectiveSource });
        const liveOnes = await this.automationRepository.listLiveOfAccount({
          organizationId,
          channelAccountId: automation.channel_account_id,
        });
        const first =
          liveOnes.find(
            (candidate) =>
              keywordTestMatch({ automation: candidate, text, source: effectiveSource }) !== null,
          ) ?? null;
        const isLive = automation.status === 'live';
        const isThisFirst = first?.id === automation.id;
        const account = await this.dependencies.channelAccountService.readAutomationRunAccount({
          scope,
          channelAccountPublicId: automation.channel_account_public_id,
        });
        const steps = buildAutomationTestSteps({
          automation,
          source: effectiveSource,
          ownMatch,
          // Only a live automation competes for first (AT5: a draft shows what the rest would do).
          isOtherAutomationFirst: isLive && ownMatch !== null && !isThisFirst,
          facts: {
            mediaId,
            mediaPublishedAt: comment?.mediaPublishedAt ?? null,
            isThreadReply: comment?.isThreadReply ?? null,
            isCommentReplyTriggerEnabled: account?.is_comment_reply_trigger_enabled ?? false,
            ...(await this.herFacts({
              organizationId,
              automation,
              contact,
              account,
              eventId: comment?.instagramCommentId ?? 'automation-test',
              mediaId,
              isReplaceAllowed: effectiveSource === 'comment',
              now,
            })),
          },
        });
        return {
          is_match: ownMatch !== null && isLive && isThisFirst,
          matched_keyword: ownMatch?.keyword ?? null,
          match_kind: ownMatch?.kind ?? null,
          first_answering_automation:
            first === null ? null : { id: first.public_id, name: first.name },
          reason: keywordTestReason({ hasOwnMatch: ownMatch !== null, isLive, isThisFirst }),
          would_start: steps.every((each) => each.state !== 'stopped'),
          steps,
          checked_with: {
            text,
            instagram_comment_id: commentPublicId ?? null,
            instagram_media_id: mediaId,
            contact_id: contact === null ? null : (contactPublicId ?? null),
          },
        };
      },
    });
  }

  /**
   * The stored comment and her contact the caller gave (AT3): `404 instagram_comment_not_found` /
   * `404 contact_not_found` for a given id that does not resolve; a stored comment's commenter is
   * her contact when no `contact_id` is given (an erased one reads as none).
   */
  private async readGivenContext({
    organizationId,
    channelAccountId,
    commentPublicId,
    givenContactPublicId,
  }: {
    organizationId: number;
    channelAccountId: number;
    commentPublicId: string | undefined;
    givenContactPublicId: string | undefined;
  }): Promise<{
    comment: AutomationTestComment | null;
    contact: AutomationTestContact | null;
    contactPublicId: string | undefined;
  }> {
    let comment: AutomationTestComment | null = null;
    if (commentPublicId !== undefined) {
      comment = await this.dependencies.readComment({
        organizationId,
        channelAccountId,
        commentPublicId,
      });
      if (comment === null) {
        throw new NotFoundError('Instagram comment').withReason('instagram_comment_not_found');
      }
    }
    const contactPublicId = givenContactPublicId ?? comment?.contactPublicId ?? undefined;
    const contact =
      contactPublicId === undefined
        ? null
        : await this.dependencies.readContact({ organizationId, contactPublicId });
    if (givenContactPublicId !== undefined && contact === null) {
      throw new NotFoundError('Contact').withReason('contact_not_found');
    }
    return { comment, contact, contactPublicId };
  }

  /**
   * Her flags and once-rule hold for the steps (AT3) — `null` / `undefined` (not checked) without a
   * contact, or for a kind outside `AUTOMATION_GATE_CHECKED_TRIGGER_TYPES`.
   */
  private async herFacts({
    organizationId,
    automation,
    contact,
    account,
    eventId,
    mediaId,
    isReplaceAllowed,
    now,
  }: {
    organizationId: number;
    automation: AutomationRow;
    contact: AutomationTestContact | null;
    account: AutomationRunChannelAccount | null;
    eventId: string;
    mediaId: string | null;
    isReplaceAllowed: boolean;
    now: Date;
  }): Promise<Pick<AutomationTestFacts, 'contact' | 'heldReason'>> {
    const isGateChecked = AUTOMATION_GATE_CHECKED_TRIGGER_TYPES.includes(
      automation.trigger_type as AutomationTriggerType,
    );
    if (contact === null || !isGateChecked) return { contact: null, heldReason: undefined };
    const flags = {
      isPaused: contact.isPaused,
      isOptedOut: contact.isOptedOut,
      hasEmailWaitOfOtherAutomation: await this.runRepository.hasEmailWaitOfOtherAutomation({
        organizationId,
        contactId: contact.id,
        automationId: automation.id,
      }),
    };
    if (account === null) return { contact: flags, heldReason: undefined };
    return {
      contact: flags,
      heldReason: await this.heldReasonOf({
        organizationId,
        automation,
        contactId: contact.id,
        isOncePerPersonPerPost: account.is_once_per_person_per_post_enabled,
        timeZone: account.time_zone,
        eventId,
        mediaId,
        isReplaceAllowed,
        now,
      }),
    };
  }

  /**
   * Her once rule's hold (AT3): the engine's once key, then a sent run under it, then her open run —
   * read without a lock; `null` = a run would start. A comment replaces her other open run (P35);
   * any other start waits for it (`run_in_progress`).
   */
  private async heldReasonOf({
    organizationId,
    automation,
    contactId,
    isOncePerPersonPerPost,
    timeZone,
    eventId,
    mediaId,
    isReplaceAllowed,
    now,
  }: {
    organizationId: number;
    automation: AutomationRow;
    contactId: number;
    isOncePerPersonPerPost: boolean;
    timeZone: string;
    eventId: string;
    mediaId: string | null;
    isReplaceAllowed: boolean;
    now: Date;
  }): Promise<string | null> {
    const triggerType = automation.trigger_type as AutomationTriggerType;
    const onceKey = buildOnceKey({
      triggerType,
      isOncePerPersonPerPost,
      defaultReplyMode: automation.default_reply_mode,
      day: organizationDayOf({ at: now, timeZone }),
      eventId,
      mediaId,
    });
    const onceReason = onceReasonOf(triggerType);
    const isSent = await this.runRepository.hasDirectMessageForOnceKey({
      organizationId,
      automationId: automation.id,
      contactId,
      onceKey,
    });
    if (isSent) return onceReason;
    const openKey = await this.openKeyRepository.findForAutomationAndContact({
      organizationId,
      automationId: automation.id,
      contactId,
    });
    if (openKey === null) return null;
    const openRun = await this.runRepository.findByKey({
      organizationId,
      runId: openKey.automation_run_id,
      runStartedAt: openKey.automation_run_started_at,
    });
    if (openRun !== null && openRun.once_key === onceKey) return onceReason;
    return isReplaceAllowed ? null : 'run_in_progress';
  }
}

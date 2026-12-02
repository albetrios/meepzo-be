import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { assertTeamOrganizationForRead } from '@/domains/tenancy/sub-domains/organization/organization-capability.js';
import { channelAccountNotFoundError } from '@/domains/app/sub-domains/channel-account/channel-account-error.util.js';
import { ChannelAccountRepository } from '@/domains/app/sub-domains/channel-account/channel-account.repository.js';
import { AutomationOutcomeRepository } from '@/domains/app/sub-domains/automation-outcome/automation-outcome.repository.js';
import type { AutomationCommentTraceOutput } from '@/domains/app/sub-domains/automation-outcome/automation-trace.types.js';
import { serializeAutomationHealthFunnel } from '@/domains/app/sub-domains/health-problem/health-problem.serializer.js';
import { InstagramAnalyticsRepository } from '@/domains/app/sub-domains/instagram-analytics/instagram-analytics.repository.js';
import type { InstagramCommentService } from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.service.js';
import type { InstagramAccountHealthService } from './instagram-account-health.service.js';
import type {
  InstagramAccountDiagnosticsCommentTrace,
  InstagramAccountDiagnosticsOutput,
} from './instagram-account-health.types.js';

/** The organization's day `days` before `today` (`YYYY-MM-DD`). */
function dayBefore({ today, days }: { today: string; days: number }): string {
  const date = new Date(`${today}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

/**
 * The comment trace without the comment's text (SD2): the comment's fields by an allow-list — its id,
 * post and time — so a field added to route 1 later never reaches the diagnostics by itself.
 */
function traceWithoutText(
  trace: AutomationCommentTraceOutput,
): InstagramAccountDiagnosticsCommentTrace {
  return {
    ...trace,
    comment: {
      id: trace.comment.id,
      media_id: trace.comment.media_id,
      commented_at: trace.comment.commented_at,
    },
  };
}

/**
 * One Instagram account's support diagnostics (feat-never-silent routes-final § 4, SD1–SD4, route 4):
 * the account health, its open problems, the account's funnel for today and the last 7 days, and an
 * optional comment trace — ids, counts, reason codes, Meta's numbers and times only.
 *
 * @remarks
 * - **Algorithm:** one read unit — the team check, the account (`404 channel_account_not_found` when
 *   it is not this organization's Instagram account), the organization's today, the account's summed
 *   outcomes of both periods; then route 5's object (`InstagramAccountHealthService`) and, with
 *   `instagram_comment_id`, route 1's trace with `comment.text` removed.
 * - **Failure modes:** the `404`s above; `404 instagram_comment_not_found` for a given id that is not
 *   one of the account's live comments; route 1's own refusals (an account not connected).
 * - **Side effects:** none — nothing stored, never calls Meta (SD3, K1).
 * - **Notes:** no message or comment text, username, name or picture anywhere (SD2, K2); the open
 *   problems are route 5's (the account's, its automations' and its connection's).
 */
export class InstagramAccountDiagnosticsService {
  constructor(
    private readonly dependencies: {
      organizationService: Pick<OrganizationService, 'requireOrganizationByPublicId'>;
      accountHealthService: Pick<InstagramAccountHealthService, 'getAccountHealth'>;
      commentService: Pick<InstagramCommentService, 'traceComment'>;
    },
  ) {}

  /**
   * Route 4: one account's diagnostics.
   *
   * @remarks
   * Algorithm, failure modes and side effects: as the class.
   */
  async getAccountDiagnostics({
    scope,
    channelAccountPublicId,
    commentPublicId,
    now = new Date(),
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    channelAccountPublicId: string;
    commentPublicId?: string | undefined;
    now?: Date;
  }): Promise<InstagramAccountDiagnosticsOutput> {
    const funnel = await withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization =
          await this.dependencies.organizationService.requireOrganizationByPublicId(
            scope.organizationPublicId,
          );
        assertTeamOrganizationForRead({ organization });
        const account = await new ChannelAccountRepository().findByPublicId({
          organizationId: organization.id,
          channelAccountPublicId,
        });
        if (account === null || account.channel !== 'instagram') {
          throw channelAccountNotFoundError();
        }
        const day = await new InstagramAnalyticsRepository().readOrganizationDay(organization.id);
        const today = day?.today ?? now.toISOString().slice(0, 10);
        const outcomes = new AutomationOutcomeRepository();
        const period = async (days: number) =>
          serializeAutomationHealthFunnel(
            await outcomes.sumByAutomation({
              organizationId: organization.id,
              channelAccountId: account.id,
              fromDay: dayBefore({ today, days }),
              toDay: today,
            }),
          );
        return { today: await period(0), last_7_days: await period(6) };
      },
    });
    const accountHealth = await this.dependencies.accountHealthService.getAccountHealth({
      scope,
      channelAccountPublicId,
      now,
    });
    const commentTrace =
      commentPublicId === undefined
        ? null
        : traceWithoutText(
            await this.dependencies.commentService.traceComment({
              scope,
              target: { channelAccountPublicId, commentPublicId },
            }),
          );
    return {
      generated_at: now.toISOString(),
      channel_account_id: channelAccountPublicId,
      account_health: accountHealth,
      open_problems: accountHealth.open_problems,
      funnel,
      comment_trace: commentTrace,
    };
  }
}

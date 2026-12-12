import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import {
  MILLISECONDS_PER_HOUR,
  MILLISECONDS_PER_MINUTE,
} from '@/shared/constants/ttl.constants.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import type { NotificationType } from '@/shared/constants/notification.constants.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { assertTeamOrganizationForRead } from '@/domains/tenancy/sub-domains/organization/organization-capability.js';
import { notifyOrganizationKind } from '@/domains/notify/sub-domains/notification/notification-notice.service.js';
import { automationNotFoundError } from '@/domains/app/sub-domains/automation/automation.service.js';
import { AutomationRepository } from '@/domains/app/sub-domains/automation/automation.repository.js';
import { AutomationOutcomeRepository } from '@/domains/app/sub-domains/automation-outcome/automation-outcome.repository.js';
import { ChannelAccountRepository } from '@/domains/app/sub-domains/channel-account/channel-account.repository.js';
import { InstagramAnalyticsRepository } from '@/domains/app/sub-domains/instagram-analytics/instagram-analytics.repository.js';
import type { SendingStateService } from '@/domains/app/sub-domains/instagram-sending/sending-state.service.js';
import {
  HEALTH_DELIVERY_STOPPED_GRACE_MINUTES,
  HEALTH_DELIVERY_WINDOW_HOURS,
  HEALTH_PROBLEM_DEDUPE_KEY_PREFIX,
  HEALTH_PROBLEM_KIND_SUBJECTS,
  type HealthProblemKind,
} from './health-problem.constants.js';
import {
  decideAutomationHealth,
  decidePresentHealthProblems,
  isDeliveryKind,
  isSameHealthProblem,
} from './health-problem-evaluation.util.js';
import {
  type HealthAutomationFacts,
  type HealthProblemKey,
  HealthProblemRepository,
  type HealthProblemRow,
} from './health-problem.repository.js';
import {
  serializeAutomationHealthFunnel,
  serializeHealthProblem,
} from './health-problem.serializer.js';
import type {
  AutomationHealthOutput,
  HealthEvaluationResult,
  HealthProblemListQuery,
  HealthProblemPageOutput,
} from './health-problem.types.js';

/** The notice type and copy key of each kind a health notice tells (HP7). */
const NOTICE_OF_KIND: Partial<Record<HealthProblemKind, { type: NotificationType; key: string }>> =
  {
    delivery_failing: { type: 'automation.delivery_failing', key: 'healthDeliveryFailing' },
    delivery_stopped: { type: 'automation.delivery_stopped', key: 'healthDeliveryStopped' },
    // feat-instagram-collabs-and-media HL4.
    post_unavailable: { type: 'automation.post_unavailable', key: 'healthPostUnavailable' },
    token_expiring: { type: 'instagram.token_expiring', key: 'healthTokenExpiring' },
    permission_missing: { type: 'instagram.permission_missing', key: 'healthPermissionMissing' },
    insights_refused: { type: 'instagram.insights_refused', key: 'healthInsightsRefused' },
    webhooks_silent: { type: 'instagram.webhooks_silent', key: 'healthWebhooksSilent' },
    conversation_routing: {
      type: 'instagram.conversation_routing',
      key: 'healthConversationRouting',
    },
  };

/** The frontend page a health notice opens. */
const HEALTH_FRONTEND_PATH = '/health';

/** The key of a stored episode. */
function keyOfRow(row: HealthProblemRow): HealthProblemKey {
  return {
    kind: row.kind as HealthProblemKind,
    automationId: row.automation_id,
    channelAccountId: row.channel_account_id,
    channelConnectionId: row.channel_connection_id,
  };
}

/** The organization's day `days` before `today` (`YYYY-MM-DD`). */
function dayBefore({ today, days }: { today: string; days: number }): string {
  const date = new Date(`${today}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

/** The later of two times, either may be missing. */
function laterOf({ left, right }: { left: Date | null; right: Date | null }): Date | null {
  if (left === null) return right;
  if (right === null) return left;
  return left.getTime() >= right.getTime() ? left : right;
}

/**
 * The health problems (feat-automation-health routes-final § 2, HP1–HP11): the evaluation that
 * opens, refreshes and resolves the episodes from recorded facts and writes each live automation's
 * health; the alert once per episode; routes 3 (the list) and 4 (one automation's health).
 *
 * @remarks
 * - **Algorithm:** the evaluation runs in one unit of the organization's job scope: the facts (the
 *   connections, the Instagram accounts, the live automations with their last 24 hours), the open
 *   episodes, then — per problem the facts show — refresh the open one or open a new one; every open
 *   one the facts no longer show resolves (a delivery one stays while Meta is down for every
 *   account); then each live automation's status from the open problems (HP4), written only when it
 *   changed. The alert step follows in its own unit: every open episode no notice told yet is told
 *   once, its dedupe key `health_problem:<hlpr_…>`, then stamped.
 * - **Failure modes:** a database error rolls the evaluation back (the next run starts afresh); a
 *   notice that fails is logged and retried by the next run (the episode stays unstamped); route 3's
 *   `404 team_organization_required`, route 4's `404 automation_not_found`.
 * - **Side effects:** episodes, the automations' health fields, notices.
 * - **Notes:** never calls Meta (K3); the checks that record the facts are unchanged (HP3).
 */
export class HealthProblemService {
  constructor(
    private readonly dependencies: {
      organizationService: Pick<OrganizationService, 'requireOrganizationByPublicId'>;
      sendingStateService: Pick<SendingStateService, 'readSendingState'>;
      notify?: typeof notifyOrganizationKind;
    },
  ) {}

  /**
   * One organization's evaluation (HP3, HP4) and its alerts (HP6).
   *
   * @remarks
   * Algorithm: as the class says. Failure modes: as the class says. Side effects: episodes, health
   * fields, notices.
   */
  async evaluateOrganization({
    scope,
    now = new Date(),
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    now?: Date;
  }): Promise<HealthEvaluationResult> {
    const sendingState = await this.dependencies.sendingStateService.readSendingState();
    const isMetaDown = sendingState?.all_stop_reason === 'instagram_down';
    const evaluated = await withAppDatabaseContext({
      scope,
      callback: async (databaseHandle) => {
        const organization =
          await this.dependencies.organizationService.requireOrganizationByPublicId(
            scope.organizationPublicId,
          );
        const repository = new HealthProblemRepository(databaseHandle);
        const windowStart = new Date(
          now.getTime() - HEALTH_DELIVERY_WINDOW_HOURS * MILLISECONDS_PER_HOUR,
        );
        const runsBefore = new Date(
          now.getTime() - HEALTH_DELIVERY_STOPPED_GRACE_MINUTES * MILLISECONDS_PER_MINUTE,
        );
        const [connections, accounts, automations] = [
          await repository.readConnectionFacts(organization.id),
          await repository.readAccountFacts(organization.id),
          await repository.readAutomationFacts({
            organizationId: organization.id,
            windowStart,
            runsBefore,
          }),
        ];
        const present = decidePresentHealthProblems({
          connections,
          accounts,
          automations,
          isMetaDown,
          now,
        });
        const open = await repository.listOpen(organization.id);
        let openedCount = 0;
        for (const problem of present) {
          const existing = open.find((row) =>
            isSameHealthProblem({ key: keyOfRow(row), other: problem.key }),
          );
          if (existing !== undefined) {
            await repository.refresh({
              organizationId: organization.id,
              id: existing.id,
              detail: problem.detail,
            });
            continue;
          }
          const opened = await repository.open({
            organizationId: organization.id,
            publicId: generatePublicId('healthProblem'),
            subject: HEALTH_PROBLEM_KIND_SUBJECTS[problem.key.kind],
            key: problem.key,
            detail: problem.detail,
            isNotifiedByExistingNotice: problem.isCoveredByExistingNotice,
          });
          if (opened !== null) openedCount += 1;
        }
        const gone = open.filter(
          (row) =>
            !(
              present.some((problem) =>
                isSameHealthProblem({ key: keyOfRow(row), other: problem.key }),
              ) ||
              (isMetaDown && isDeliveryKind(row.kind))
            ),
        );
        await repository.resolve({
          organizationId: organization.id,
          ids: gone.map((row) => row.id),
        });
        const stillOpen = await repository.listOpen(organization.id);
        const automationChangedCount = await this.writeAutomationHealth({
          repository,
          organizationId: organization.id,
          automations,
          accounts,
          openProblems: stillOpen.map((row) => ({ key: keyOfRow(row), detail: row.detail })),
          now,
        });
        return { openedCount, resolvedCount: gone.length, automationChangedCount };
      },
    });
    const notifiedCount = await this.notifyNewProblems({ scope });
    return { ...evaluated, notifiedCount };
  }

  /** Each live automation's status from the open problems (HP4, HP5), written when it changed. */
  private async writeAutomationHealth({
    repository,
    organizationId,
    automations,
    accounts,
    openProblems,
    now,
  }: {
    repository: HealthProblemRepository;
    organizationId: number;
    automations: readonly HealthAutomationFacts[];
    accounts: readonly { id: number; channelConnectionId: number | null }[];
    openProblems: readonly { key: HealthProblemKey; detail: Record<string, unknown> }[];
    now: Date;
  }): Promise<number> {
    let changedCount = 0;
    for (const automation of automations) {
      const channelConnectionId =
        accounts.find((account) => account.id === automation.channelAccountId)
          ?.channelConnectionId ?? null;
      const { status, reason } = decideAutomationHealth({
        automation,
        channelConnectionId,
        openProblems,
      });
      const isSame =
        automation.healthStatus === status && (automation.healthReason ?? null) === reason;
      const isChanged = await repository.updateAutomationHealth({
        organizationId,
        automationId: automation.id,
        health: {
          status,
          reason,
          since: isSame && automation.healthSince !== null ? automation.healthSince : now,
          lastDeliveredAt: laterOf({
            left: automation.lastDeliveredAt,
            right: automation.newestSentAt,
          }),
          lastFailedAt: laterOf({
            left: automation.lastFailedAt,
            right: automation.newestFailedAt,
          }),
        },
      });
      if (isChanged) changedCount += 1;
    }
    return changedCount;
  }

  /**
   * Tells the team of every open episode no notice told yet (HP6, HP7) — once each: the dedupe key
   * `health_problem:<hlpr_…>`, then `notified_at`. A failed notice is logged and retried next run.
   */
  private async notifyNewProblems({
    scope,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
  }): Promise<number> {
    const pending = await withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization =
          await this.dependencies.organizationService.requireOrganizationByPublicId(
            scope.organizationPublicId,
          );
        const rows = await new HealthProblemRepository().listUnnotifiedOpen(organization.id);
        return { organizationId: organization.id, rows };
      },
    });
    const notify = this.dependencies.notify ?? notifyOrganizationKind;
    let notifiedCount = 0;
    for (const row of pending.rows) {
      const notice = NOTICE_OF_KIND[row.kind as HealthProblemKind];
      if (notice === undefined) continue;
      try {
        await notify({
          scope,
          type: notice.type,
          copy: { key: notice.key, values: { count: Number(row.detail.failed_count ?? 0) } },
          dedupeKey: `${HEALTH_PROBLEM_DEDUPE_KEY_PREFIX}:${row.public_id}`,
          actionPath: HEALTH_FRONTEND_PATH,
          data: { health_problem_id: row.public_id, kind: row.kind },
        });
        await withAppDatabaseContext({
          scope,
          callback: () =>
            new HealthProblemRepository().markNotified({
              organizationId: pending.organizationId,
              id: row.id,
            }),
        });
        notifiedCount += 1;
      } catch (error) {
        logger.warn(
          {
            organizationPublicId: scope.organizationPublicId,
            healthProblemPublicId: row.public_id,
            errorName: error instanceof Error ? error.name : typeof error,
          },
          'app.health_problem.notice_failed',
        );
      }
    }
    return notifiedCount;
  }

  /**
   * Route 3: the organization's problems, newest first, with the live automations by status.
   *
   * @remarks
   * Algorithm: one unit — the team check, the optional automation and account by public id (one of
   * none matches nothing), the keyset page, the totals. Failure modes: `404
   * team_organization_required`; a bad cursor `400`. Side effects: none.
   */
  async listProblems({
    scope,
    query,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    query: HealthProblemListQuery;
  }): Promise<HealthProblemPageOutput> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization =
          await this.dependencies.organizationService.requireOrganizationByPublicId(
            scope.organizationPublicId,
          );
        assertTeamOrganizationForRead({ organization });
        const repository = new HealthProblemRepository();
        const automationId =
          query.automationPublicId === undefined
            ? undefined
            : ((
                await new AutomationRepository().findByPublicIdIncludingDeleted({
                  organizationId: organization.id,
                  automationPublicId: query.automationPublicId,
                })
              )?.id ?? 0);
        const channelAccountId =
          query.channelAccountPublicId === undefined
            ? undefined
            : ((
                await new ChannelAccountRepository().findByPublicId({
                  organizationId: organization.id,
                  channelAccountPublicId: query.channelAccountPublicId,
                })
              )?.id ?? 0);
        const page = await repository.list({
          organizationId: organization.id,
          filter: {
            state: query.state,
            subjects: query.subjects,
            kinds: query.kinds,
            automationId,
            channelAccountId,
          },
          limit: query.limit,
          after: query.after,
        });
        return {
          items: page.items.map(serializeHealthProblem),
          limit: page.limit,
          has_more: page.has_more,
          next_cursor: page.next_cursor,
          totals: await repository.countLiveByHealth(organization.id),
        };
      },
    });
  }

  /**
   * Route 4: one automation's status, funnel and open problems.
   *
   * @remarks
   * Algorithm: one unit — the team check, the automation (`404 automation_not_found`, a deleted one
   * too), the organization's today, the three periods' summed outcomes (HP9), the open problems of
   * it, its account and its connection. Failure modes: as above. Side effects: none.
   */
  async getAutomationHealth({
    scope,
    automationPublicId,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    automationPublicId: string;
  }): Promise<AutomationHealthOutput> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization =
          await this.dependencies.organizationService.requireOrganizationByPublicId(
            scope.organizationPublicId,
          );
        assertTeamOrganizationForRead({ organization });
        const automation = await new AutomationRepository().findLiveByPublicId({
          organizationId: organization.id,
          automationPublicId,
        });
        if (automation === null) throw automationNotFoundError();
        const day = await new InstagramAnalyticsRepository().readOrganizationDay(organization.id);
        const today = day?.today ?? new Date().toISOString().slice(0, 10);
        const outcomes = new AutomationOutcomeRepository();
        const funnelFrom = async (days: number) =>
          serializeAutomationHealthFunnel(
            await outcomes.sumByAutomation({
              organizationId: organization.id,
              automationId: automation.id,
              fromDay: dayBefore({ today, days }),
              toDay: today,
            }),
          );
        const account = await new ChannelAccountRepository().findById({
          organizationId: organization.id,
          channelAccountId: automation.channel_account_id,
        });
        const problems = await new HealthProblemRepository().listOpenForAutomation({
          organizationId: organization.id,
          automationId: automation.id,
          channelAccountId: automation.channel_account_id,
          channelConnectionId: account?.channel_connection_id ?? null,
        });
        const isLive = automation.status === 'live';
        return {
          status: {
            health_status: isLive
              ? (automation.health_status as AutomationHealthOutput['status']['health_status'])
              : null,
            health_reason: isLive ? (automation.health_reason as HealthProblemKind | null) : null,
            health_since:
              isLive && automation.health_since !== null
                ? automation.health_since.toISOString()
                : null,
            last_delivered_at: automation.last_delivered_at?.toISOString() ?? null,
            last_failed_at: automation.last_failed_at?.toISOString() ?? null,
          },
          funnel: {
            today: await funnelFrom(0),
            last_7_days: await funnelFrom(6),
            last_30_days: await funnelFrom(29),
          },
          open_problems: problems.map(serializeHealthProblem),
        };
      },
    });
  }
}

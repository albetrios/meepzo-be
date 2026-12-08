import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { AutomationOutcomeRepository } from '@/domains/app/sub-domains/automation-outcome/automation-outcome.repository.js';
import { addAutomationOutcomeCounts } from '@/domains/app/sub-domains/automation-outcome/automation-outcome.service.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { assertTeamOrganizationForRead } from '@/domains/tenancy/sub-domains/organization/organization-capability.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import type {
  AnalyticsDayCountAdd,
  AnalyticsDayCountPort,
} from '@/domains/app/app.channel-ports.js';
import type { ChannelAccountRepository } from '@/domains/app/sub-domains/channel-account/channel-account.repository.js';
import { channelAccountNotFoundError } from '@/domains/app/sub-domains/channel-account/channel-account-error.util.js';
import type { AutomationRepository } from '@/domains/app/sub-domains/automation/automation.repository.js';
import { automationNotFoundError } from '@/domains/app/sub-domains/automation/automation.service.js';
import type { BroadcastRepository } from '@/domains/app/sub-domains/broadcast/broadcast.repository.js';
import { broadcastNotFoundError } from '@/domains/app/sub-domains/broadcast/broadcast.service.js';
import {
  createWorkerInstagramAnalyticsRepository,
  type InstagramAnalyticsRepository,
  type InstagramAnalyticsSubject,
} from './instagram-analytics.repository.js';
import { serializeInstagramAnalytics } from './instagram-analytics.serializer.js';
import type {
  InstagramAnalyticsOutput,
  InstagramAnalyticsReadInput,
  InstagramAnalyticsTarget,
} from './instagram-analytics.types.js';
import { resolveInstagramAnalyticsRange } from './instagram-analytics.validator.js';

/**
 * The repositories the analytics service reads a subject through (same domain, app).
 *
 * @remarks
 * Notes: the account, automation and broadcast reads are their own sub-domains' repositories — the
 * same domain, so no service hop; the container passes the production instances, tests their fakes.
 */
export interface InstagramAnalyticsServiceRepositories {
  analytics: InstagramAnalyticsRepository;
  channelAccounts: Pick<ChannelAccountRepository, 'findByPublicId' | 'listLive'>;
  automations: Pick<AutomationRepository, 'findByPublicIdIncludingDeleted'>;
  broadcasts: Pick<BroadcastRepository, 'findLiveByPublicId'>;
  /** The fill's outcomes step (feat-automation-health AO8); absent → a fresh repository. */
  outcomes?: Pick<AutomationOutcomeRepository, 'rebuildAccountDays'> | undefined;
}

/**
 * The analytics day-count seam's one implementation (AN1, WC-4): adds one source commit's numbers to
 * today's row on that commit's own handle — and its automation outcomes to theirs (feat-automation-health
 * AO3, `addAutomationOutcomeCounts`) — wired as the `AnalyticsDayCountPort` of the contacts, the
 * run engine and the conversation messages.
 *
 * @remarks
 * Algorithm: one upsert ({@link InstagramAnalyticsRepository.addToToday}). Failure modes: a database
 * error propagates and rolls the source commit back with it — a count never outlives its event; a
 * statement that wrote no row (its organization not visible to the handle) logs
 * `app.instagram_analytics.day_count_not_written` at error, ids only. Side
 * effects: one day-count row. Notes: stateless, so the container wires it without a service instance.
 */
export const addAnalyticsDayCounts: AnalyticsDayCountPort = async ({
  databaseHandle,
  outcomes,
  ...input
}) => {
  // The automation's outcomes ride the same commit (feat-automation-health AO3).
  await addAutomationOutcomeCounts({
    databaseHandle,
    organizationId: input.organizationId,
    channelAccountId: input.channelAccountId,
    automationId: input.automationId,
    contactId: input.contactId,
    outcomes,
  });
  const isWritten = await createWorkerInstagramAnalyticsRepository(
    databaseHandle as WorkerDatabaseHandle,
  ).addToToday(input);
  if (!isWritten) {
    logger.error(
      {
        event: 'app.instagram_analytics.day_count_not_written',
        organizationId: input.organizationId,
        channelAccountId: input.channelAccountId,
      },
      'A source commit added nothing to the day counts: its organization row was not visible',
    );
  }
};

/**
 * What one organization's one-time fill did (WC-5): the accounts it rebuilt and the rows it wrote.
 *
 * @remarks
 * Notes: counts only — the fill's run-log line (`app.instagram_analytics.fill_done`) carries them.
 */
export interface InstagramAnalyticsFillResult {
  accountCount: number;
  rowCount: number;
}

/**
 * The Instagram analytics service (feat-instagram-insights routes-final § 1, AN1–AN6): our own numbers
 * of an account, an automation or a broadcast by day, week or month (routes 182–184), the add every
 * source commit makes (WC-4) and the one-time fill (WC-5).
 *
 * @remarks
 * Algorithm:
 * - A read is one unit of work: the organization (`404 team_organization_required` for a personal
 *   one), the subject by public id (`404 channel_account_not_found` for another organization's or a
 *   non-Instagram account — a revoked one still reads, 1.10; `404 automation_not_found` — a deleted
 *   one still reads until purged; `404 broadcast_not_found`), the organization's today and time
 *   zone, the range ({@link resolveInstagramAnalyticsRange}), then the summed periods. Never calls Meta
 *   and never scans a source table (K1, K2).
 * - {@link InstagramAnalyticsService.addDayCounts} writes on the source commit's own handle.
 *
 * Failure modes: the 404s above; `400 invalid_field` for a bad range.
 *
 * Side effects: reads none; the add and the fill write `app.instagram_analytics_day_counts`.
 */
export class InstagramAnalyticsService {
  constructor(
    private readonly repositories: InstagramAnalyticsServiceRepositories,
    private readonly organizationService: Pick<
      OrganizationService,
      'requireOrganizationByPublicId'
    >,
  ) {}

  /**
   * One subject's numbers for the asked range (routes 182–184).
   *
   * @remarks
   * Algorithm: as the class lists, in one unit. Failure modes: the class's 404s and 400. Side
   * effects: none.
   */
  async readAnalytics(input: InstagramAnalyticsReadInput): Promise<InstagramAnalyticsOutput> {
    return withAppDatabaseContext({
      scope: input.scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          input.scope.organizationPublicId,
        );
        assertTeamOrganizationForRead({ organization });
        const subject = await this.resolveSubject({
          organizationId: organization.id,
          target: input.target,
        });
        const day = await this.repositories.analytics.readOrganizationDay(organization.id);
        if (day === null) throw channelAccountNotFoundError();
        const { from, to } = resolveInstagramAnalyticsRange({
          query: input.query,
          today: day.today,
        });
        const periods = await this.repositories.analytics.readPeriods({
          organizationId: organization.id,
          subject,
          from,
          to,
          groupBy: input.query.groupBy,
        });
        return serializeInstagramAnalytics({
          periods,
          from,
          to,
          time_zone: day.timeZone,
          group_by: input.query.groupBy,
        });
      },
    });
  }

  /**
   * Adds one source commit's numbers to today's row (AN1, WC-4) — the `AnalyticsDayCountPort` the
   * container wires into the contacts, the run engine and the conversation messages.
   *
   * @remarks
   * Algorithm: one upsert on the caller's handle (its transaction). Failure modes: a database error
   * propagates and rolls the source commit back with it — a count never outlives its event. Side
   * effects: one day-count row.
   */
  async addDayCounts(input: AnalyticsDayCountAdd): Promise<void> {
    await addAnalyticsDayCounts(input);
  }

  /**
   * Rebuilds one organization's past days from what is still stored (WC-5, AN4): each live Instagram
   * account, one month at a time, today left to the source commits — the day counts and, in the same
   * unit, the automation outcomes (feat-automation-health AO8, `AutomationOutcomeRepository.rebuildAccountDays`).
   *
   * @remarks
   * Algorithm: the accounts and the months in one unit, then one unit per account and month
   * ({@link InstagramAnalyticsRepository.rebuildAccountDays} — the month's rows deleted, the rebuilt
   * ones inserted), each run in `runInUnit` (the fill's own one-at-a-time limiter). Failure modes: a
   * database error propagates — that month rolls back, the months before it stay rebuilt, and a new
   * run rebuilds every month again (never counts twice, but for the seconds after an organization's
   * midnight — see `rebuildAccountDays`). Side effects: day-count and outcome rows. Notes: the
   * outcomes come from sources kept 30–90 days, so a run long after the deploy rebuilds older months
   * of them from less than the first run had — it is the deploy's one-time step.
   */
  async fillOrganizationPastDays({
    scope,
    runInUnit,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    runInUnit: <T>(callback: () => Promise<T>) => Promise<T>;
  }): Promise<InstagramAnalyticsFillResult> {
    const plan = await runInUnit(() =>
      withAppDatabaseContext({
        scope,
        callback: async () => {
          const organization = await this.organizationService.requireOrganizationByPublicId(
            scope.organizationPublicId,
          );
          const live = await this.repositories.channelAccounts.listLive({
            organizationId: organization.id,
            channels: ['instagram'],
          });
          const months = await this.repositories.analytics.listFillMonths(organization.id);
          return {
            accounts: live.map((account) => ({ organizationId: organization.id, id: account.id })),
            months,
          };
        },
      }),
    );
    const { accounts, months } = plan;
    const outcomes = this.repositories.outcomes ?? new AutomationOutcomeRepository();
    let rowCount = 0;
    for (const account of accounts) {
      for (const month of months) {
        const days = {
          organizationId: account.organizationId,
          channelAccountId: account.id,
          fromDay: month.fromDay,
          toDay: month.toDay,
        };
        rowCount += await runInUnit(() =>
          withAppDatabaseContext({
            scope,
            callback: async () =>
              // The automation outcomes ride the same month unit (feat-automation-health AO8).
              (await this.repositories.analytics.rebuildAccountDays(days)) +
              (await outcomes.rebuildAccountDays(days)),
          }),
        );
      }
    }
    return { accountCount: accounts.length, rowCount };
  }

  /**
   * Every post's DMs started in the range, by Meta media id — the insight sub-domain's
   * `InstagramInsightDmsStartedReader` (IN5, K2: from the day counts, never the runs).
   *
   * @remarks
   * Algorithm: one read in its own unit under the caller's scope. Failure modes: a database error
   * propagates. Side effects: none.
   */
  async sumDmsStartedByMedia(input: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    channelAccountId: number;
    from: string;
    to: string;
  }): Promise<ReadonlyMap<string, number>> {
    return withAppDatabaseContext({
      scope: input.scope,
      callback: () =>
        this.repositories.analytics.sumDmsSentByMedia({
          organizationId: input.organizationId,
          channelAccountId: input.channelAccountId,
          from: input.from,
          to: input.to,
        }),
    });
  }

  /**
   * One post's DMs started per day of the range, days with none left out — the insight
   * sub-domain's `InstagramInsightDmsStartedReader` (IN5, route 187).
   *
   * @remarks
   * Algorithm: one read in its own unit under the caller's scope. Failure modes: a database error
   * propagates. Side effects: none.
   */
  async listDmsStartedByDay(input: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    channelAccountId: number;
    instagramMediaId: string;
    from: string;
    to: string;
  }): Promise<Array<{ day_date: string; dms_started: number }>> {
    return withAppDatabaseContext({
      scope: input.scope,
      callback: () =>
        this.repositories.analytics.listDmsSentByDay({
          organizationId: input.organizationId,
          channelAccountId: input.channelAccountId,
          instagramMediaId: input.instagramMediaId,
          from: input.from,
          to: input.to,
        }),
    });
  }

  /** The subject of one read, or its `404`. */
  private async resolveSubject({
    organizationId,
    target,
  }: {
    organizationId: number;
    target: InstagramAnalyticsTarget;
  }): Promise<InstagramAnalyticsSubject> {
    if (target.kind === 'channel_account') {
      const account = await this.repositories.channelAccounts.findByPublicId({
        organizationId,
        channelAccountPublicId: target.channelAccountPublicId,
      });
      if (account === null || account.channel !== 'instagram') throw channelAccountNotFoundError();
      return { kind: 'channel_account', channelAccountId: account.id };
    }
    if (target.kind === 'automation') {
      const automation = await this.repositories.automations.findByPublicIdIncludingDeleted({
        organizationId,
        automationPublicId: target.automationPublicId,
      });
      if (automation === null) throw automationNotFoundError();
      return { kind: 'automation', automationId: automation.id };
    }
    const broadcast = await this.repositories.broadcasts.findLiveByPublicId({
      organizationId,
      broadcastPublicId: target.broadcastPublicId,
    });
    if (broadcast === null) throw broadcastNotFoundError();
    return { kind: 'broadcast', broadcastId: broadcast.id };
  }
}

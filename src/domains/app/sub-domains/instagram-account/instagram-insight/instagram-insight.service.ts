import { withAppDatabaseContext } from '@/infrastructure/database/contexts/database-context.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { NotFoundError } from '@/shared/errors/index.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import type { InstagramAccountService } from '@/domains/app/sub-domains/instagram-account/instagram-account.service.js';
import type { ChannelAccountService } from '@/domains/app/sub-domains/channel-account/channel-account.service.js';
import type { ChannelAccountKey } from '@/domains/app/sub-domains/channel-account/channel-account.repository.js';
import type {
  InstagramInsightSnapshotSubject,
  InstagramInsightsStatus,
} from './instagram-insight.constants.js';
import { resolveInstagramInsightRange } from './instagram-insight-range.util.js';
import { rankInstagramMediaInsights } from './instagram-insight-ranking.util.js';
import {
  createWorkerInstagramInsightRepository,
  INSTAGRAM_INSIGHT_LATEST_MEDIA_READ_MAX,
  type InstagramInsightOrganizationDay,
  type InstagramInsightOrganizationDayBounds,
  type InstagramInsightRepository,
  type InstagramInsightSnapshotRow,
} from './instagram-insight.repository.js';
import {
  serializeInstagramAccountInsights,
  serializeInstagramInsightMedia,
  serializeInstagramInsightSeriesPoint,
} from './instagram-insight.serializer.js';
import type {
  InstagramAccountInsightsOutput,
  InstagramInsightDmsStartedReader,
  InstagramInsightMediaListQuery,
  InstagramInsightPage,
  InstagramInsightRangeQuery,
  InstagramInsightReadInput,
  InstagramMediaInsightDetailOutput,
  InstagramMediaInsightOutput,
} from './instagram-insight.types.js';

/**
 * `404 instagram_media_not_found` — not one of the account's stored posts (route 187, § 2.9).
 *
 * @remarks
 * Notes: the noun `Instagram media` is translated in every locale's `errors.json` resources.
 */
export function instagramMediaNotFoundError(): NotFoundError {
  return new NotFoundError('Instagram media').withReason('instagram_media_not_found');
}

/**
 * The account a read is of, its organization's today and whether Meta's numbers may be shown.
 *
 * @remarks
 * Notes: built by {@link InstagramInsightService.readInsightsAccess}; the story list reads it too.
 */
export interface InstagramInsightsAccess {
  channelAccount: ChannelAccountKey;
  insightsStatus: InstagramInsightsStatus;
  /** Today in the organization's time zone, `YYYY-MM-DD` (K4). */
  today: string;
}

/**
 * What the daily snapshot stores for one subject of one day (WC-1).
 *
 * @remarks
 * Notes: `instagramMediaId` is set exactly for a `media` subject; `demographics` only on `account`.
 */
export interface InstagramInsightSnapshotWrite {
  channelAccount: ChannelAccountKey;
  subject: InstagramInsightSnapshotSubject;
  /** Meta's media id — exactly for a `media` snapshot. */
  instagramMediaId: string | null;
  snapshotDate: string;
  metrics: Record<string, number>;
  demographics: Record<string, unknown> | null;
}

/**
 * The Instagram insight service (feat-instagram-insights routes-final § 2): Meta's numbers of an
 * account (route 185), its posts ranked (186) and one post's series (187) — read from the daily
 * snapshots only, never from Meta (K1) — and the daily snapshot's one write (WC-1).
 *
 * @remarks
 * Algorithm:
 * - Every read: the account ({@link InstagramAccountService.findAccountHistoryAccess} — the team
 *   check; a revoked account still reads its stored numbers, § 2.5), the one feature check of
 *   `insights` (the optional `instagram_manage_insights`, IN1), the organization's today (K4), the range
 *   (§ 2.8), then one unit of work for the read.
 * - Without the permission the reads answer empty data and `insights_status: permission_not_granted`
 *   (the controller adds `meta.fix: reconnect`), so the screen shows our numbers beside.
 * - "DMs started from this post" (186–187) is sub-domain 1's day counts through
 *   {@link InstagramInsightDmsStartedReader} (IN5, K2).
 *
 * Failure modes:
 * - `404 team_organization_required`, `404 channel_account_not_found`; route 187 also
 *   `404 instagram_media_not_found`; `400 invalid_field` for a bad range.
 *
 * Side effects:
 * - The reads none — Postgres only. {@link InstagramInsightService.recordSnapshot} writes one row;
 *   {@link InstagramInsightService.listAccountMissedDays} reads the days the snapshot's catch-up fills.
 */
export class InstagramInsightService {
  constructor(
    private readonly insightRepository: InstagramInsightRepository,
    private readonly accountService: Pick<InstagramAccountService, 'findAccountHistoryAccess'>,
    private readonly featureCheck: Pick<ChannelAccountService, 'canChannelAccountUseFeature'>,
    private readonly dmsStartedReader: InstagramInsightDmsStartedReader,
  ) {}

  /**
   * The account a read is of and whether Meta's numbers may be shown (§ 2.5) — every insight route's
   * first step, the story list's too.
   *
   * @remarks
   * Algorithm: the history access, the `insights` feature check, the organization's today. Failure
   * modes: as the class lists. Side effects: none.
   */
  async readInsightsAccess({
    scope,
    channelAccountPublicId,
  }: InstagramInsightReadInput): Promise<InstagramInsightsAccess> {
    const { channelAccount } = await this.accountService.findAccountHistoryAccess({
      scope,
      channelAccountPublicId,
    });
    const check = await this.featureCheck.canChannelAccountUseFeature({
      scope,
      organizationId: channelAccount.organizationId,
      channelAccountId: channelAccount.channelAccountId,
      feature: 'insights',
    });
    const { today } = await withAppDatabaseContext({
      scope,
      callback: () => this.insightRepository.readOrganizationDay(channelAccount.organizationId),
    });
    return {
      channelAccount,
      insightsStatus: check.isAllowed ? 'available' : 'permission_not_granted',
      today,
    };
  }

  /**
   * Route 185: the account's newest snapshot of the range and its daily series.
   *
   * @remarks
   * Algorithm: the access, the range, then the account's snapshots of it, oldest first. Failure
   * modes: as the class lists. Side effects: none.
   */
  async getAccountInsights(
    input: InstagramInsightReadInput & { query: InstagramInsightRangeQuery },
  ): Promise<InstagramAccountInsightsOutput> {
    const access = await this.readInsightsAccess(input);
    const range = resolveInstagramInsightRange({ ...input.query, today: access.today });
    if (access.insightsStatus !== 'available') {
      return serializeInstagramAccountInsights({
        insights_status: access.insightsStatus,
        rows: [],
      });
    }
    const rows = await withAppDatabaseContext({
      scope: input.scope,
      callback: () =>
        this.insightRepository.listAccountSeries({ ...access.channelAccount, ...range }),
    });
    return serializeInstagramAccountInsights({ insights_status: access.insightsStatus, rows });
  }

  /**
   * Route 186: the account's posts and reels ranked by DMs started, reach or views over the range.
   *
   * @remarks
   * Algorithm: the access, the range; the candidates are the range's snapshotted posts (each with its
   * newest snapshot) and the posts that started DMs in it (the day counts' reader); then the ranking
   * and its keyset page ({@link rankInstagramMediaInsights}), and the page's stored posts. Failure
   * modes: as the class lists. Side effects: none.
   */
  async listMediaInsights(
    input: InstagramInsightReadInput & { query: InstagramInsightMediaListQuery },
  ): Promise<InstagramInsightPage<InstagramMediaInsightOutput>> {
    const access = await this.readInsightsAccess(input);
    const range = resolveInstagramInsightRange({ ...input.query, today: access.today });
    const empty = {
      items: [],
      limit: input.query.limit,
      has_more: false,
      next_cursor: null,
      insights_status: access.insightsStatus,
    };
    if (access.insightsStatus !== 'available') return empty;
    const { channelAccount } = access;
    const latest = await withAppDatabaseContext({
      scope: input.scope,
      callback: () =>
        this.insightRepository.listLatestMediaSnapshots({ ...channelAccount, ...range }),
    });
    if (latest.length >= INSTAGRAM_INSIGHT_LATEST_MEDIA_READ_MAX) {
      // More posts with a snapshot than one read ranks: those past the cap are left out (deferred —
      // ranking in SQL with a keyset).
      logger.warn(
        { channelAccountId: channelAccount.channelAccountId, readCount: latest.length },
        'app.instagram_insight.media_ranking_capped',
      );
    }
    const dmsStarted = await this.dmsStartedReader.sumDmsStartedByMedia({
      scope: input.scope,
      ...channelAccount,
      ...range,
    });
    const latestById = new Map(latest.map((row) => [row.instagram_media_id, row.metrics]));
    const candidateIds = new Set([...latestById.keys(), ...dmsStarted.keys()]);
    const page = rankInstagramMediaInsights({
      candidates: [...candidateIds].map((instagramMediaId) => ({
        instagramMediaId,
        latestMetrics: latestById.get(instagramMediaId) ?? null,
        dmsStarted: dmsStarted.get(instagramMediaId) ?? 0,
      })),
      sort: input.query.sort,
      limit: input.query.limit,
      after: input.query.after,
      filters: { channel_account_id: channelAccount.channelAccountId, ...range },
    });
    const stored = await withAppDatabaseContext({
      scope: input.scope,
      callback: () =>
        this.insightRepository.listStoredMedia({
          ...channelAccount,
          instagramMediaIds: page.items.map((item) => item.instagramMediaId),
        }),
    });
    const storedById = new Map(stored.map((row) => [row.instagram_media_id, row]));
    return {
      items: page.items.map((item) => ({
        media: serializeInstagramInsightMedia({
          instagram_media_id: item.instagramMediaId,
          stored: storedById.get(item.instagramMediaId),
        }),
        latest_metrics: item.latestMetrics,
        dms_started: item.dmsStarted,
        rank_value: item.rankValue,
      })),
      limit: input.query.limit,
      has_more: page.has_more,
      next_cursor: page.next_cursor,
      insights_status: access.insightsStatus,
    };
  }

  /**
   * Route 187: one post's snapshots of the range beside the DMs it started each day.
   *
   * @remarks
   * Algorithm: the access, the range, the stored post (`404 instagram_media_not_found` when the
   * account has none with this Meta id), its series, then its DMs started by day (the day counts'
   * reader). Failure modes: as the class lists. Side effects: none.
   */
  async getMediaInsight(
    input: InstagramInsightReadInput & {
      instagramMediaId: string;
      query: InstagramInsightRangeQuery;
    },
  ): Promise<InstagramMediaInsightDetailOutput & { insights_status: InstagramInsightsStatus }> {
    const access = await this.readInsightsAccess(input);
    const range = resolveInstagramInsightRange({ ...input.query, today: access.today });
    const { channelAccount } = access;
    const read = await withAppDatabaseContext({
      scope: input.scope,
      callback: async () => {
        const [stored] = await this.insightRepository.listStoredMedia({
          ...channelAccount,
          instagramMediaIds: [input.instagramMediaId],
        });
        if (stored === undefined) throw instagramMediaNotFoundError();
        const series =
          access.insightsStatus === 'available'
            ? await this.insightRepository.listMediaSeries({
                ...channelAccount,
                instagramMediaId: input.instagramMediaId,
                ...range,
              })
            : [];
        return { stored, series };
      },
    });
    const dmsStartedSeries =
      access.insightsStatus === 'available'
        ? await this.dmsStartedReader.listDmsStartedByDay({
            scope: input.scope,
            ...channelAccount,
            instagramMediaId: input.instagramMediaId,
            ...range,
          })
        : [];
    return {
      media: serializeInstagramInsightMedia({
        instagram_media_id: input.instagramMediaId,
        stored: read.stored,
      }),
      series: read.series.map(serializeInstagramInsightSeriesPoint),
      dms_started_series: dmsStartedSeries,
      insights_status: access.insightsStatus,
    };
  }

  /**
   * Whether the account already has its snapshot of this day — the daily job's skip (WC-1: never twice
   * for one day).
   *
   * @remarks
   * Algorithm: one read in the job's organization unit. Failure modes: a database error propagates.
   * Side effects: none.
   */
  async hasAccountSnapshot({
    databaseHandle,
    channelAccount,
    snapshotDate,
  }: {
    databaseHandle: WorkerDatabaseHandle;
    channelAccount: ChannelAccountKey;
    snapshotDate: string;
  }): Promise<boolean> {
    return createWorkerInstagramInsightRepository(databaseHandle).hasSnapshot({
      ...channelAccount,
      subject: 'account',
      instagramMediaId: null,
      snapshotDate,
    });
  }

  /**
   * The organization's day (K4) — the daily job's day is the one before today, which has ended.
   *
   * @remarks
   * Algorithm: one read of `tenancy.organizations.timezone` and `now()`. Failure modes: a database
   * error propagates. Side effects: none.
   */
  async readSnapshotDay({
    databaseHandle,
    organizationId,
  }: {
    databaseHandle: WorkerDatabaseHandle;
    organizationId: number;
  }): Promise<InstagramInsightOrganizationDay> {
    return createWorkerInstagramInsightRepository(databaseHandle).readOrganizationDay(
      organizationId,
    );
  }

  /**
   * The account's missed days to fill (change-instagram-ux-polish IS5, WC-3): within the
   * `windowDays` ended days before the organization's today, the days without an account snapshot
   * that are later than the account's oldest one — holes only, never history from before its first
   * snapshot — oldest first, each with its start and end in the organization's time zone (K4).
   *
   * @remarks
   * - **Algorithm:** in the job's organization unit: the window's days with their bounds, the
   *   account's stored days of the window (names `snapshot_date`, so the month parts are pruned) and
   *   its oldest account snapshot; none → nothing to fill.
   * - **Failure modes:** a database error propagates.
   * - **Side effects:** none — reads only.
   */
  async listAccountMissedDays({
    databaseHandle,
    channelAccount,
    windowDays,
  }: {
    databaseHandle: WorkerDatabaseHandle;
    channelAccount: ChannelAccountKey;
    windowDays: number;
  }): Promise<InstagramInsightOrganizationDayBounds[]> {
    const repository = createWorkerInstagramInsightRepository(databaseHandle);
    const days = await repository.listOrganizationDayBounds({
      organizationId: channelAccount.organizationId,
      fromDaysBack: windowDays,
      toDaysBack: 1,
    });
    const first = days[0];
    const last = days.at(-1);
    if (first === undefined || last === undefined) return [];
    const oldest = await repository.findOldestAccountSnapshotDate(channelAccount);
    if (oldest === null) return [];
    const stored = new Set(
      await repository.listAccountSnapshotDates({
        ...channelAccount,
        from: first.snapshotDate,
        to: last.snapshotDate,
      }),
    );
    return days.filter((day) => day.snapshotDate > oldest && !stored.has(day.snapshotDate));
  }

  /**
   * The daily snapshot's one write (WC-1, IN2, IN3): the subject's numbers of the day, inserted — or
   * refreshed when a retry later that day stores it again.
   *
   * @remarks
   * Algorithm: a new `igis_` id, then the insert-or-refresh by subject and day. Failure modes: a
   * database error propagates (the job's retry). Side effects: one `app.instagram_insight_snapshots`
   * row.
   */
  async recordSnapshot({
    databaseHandle,
    snapshot,
  }: {
    databaseHandle: WorkerDatabaseHandle;
    snapshot: InstagramInsightSnapshotWrite;
  }): Promise<InstagramInsightSnapshotRow> {
    return createWorkerInstagramInsightRepository(databaseHandle).upsertSnapshot({
      public_id: generatePublicId('instagramInsightSnapshot'),
      organization_id: snapshot.channelAccount.organizationId,
      channel_account_id: snapshot.channelAccount.channelAccountId,
      subject: snapshot.subject,
      instagram_media_id: snapshot.instagramMediaId,
      snapshot_date: snapshot.snapshotDate,
      metrics: snapshot.metrics,
      demographics: snapshot.demographics,
      taken_at: new Date(),
    });
  }
}

import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import {
  assertWorkerDatabaseContext,
  type RequestScopedPostgresDatabase,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { instagram_media } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.schema.js';
import type { ChannelAccountKey } from '@/domains/app/sub-domains/channel-account/channel-account.repository.js';
import type { InstagramInsightSnapshotSubject } from './instagram-insight.constants.js';
import { instagram_insight_snapshots } from './instagram-insight.schema.js';

/** One `app.instagram_insight_snapshots` row as stored. */
export type InstagramInsightSnapshotRow = typeof instagram_insight_snapshots.$inferSelect;

/** A new snapshot row (the public id already minted). */
export type NewInstagramInsightSnapshot = typeof instagram_insight_snapshots.$inferInsert;

/** One day of a series (routes 185, 187): the day and Meta's numbers that day. */
export interface InstagramInsightSeriesRow {
  snapshot_date: string;
  metrics: Record<string, number>;
}

/** A stored post as the insight routes show it (§ 2.6 `media`). */
export interface InstagramInsightStoredMediaRow {
  instagram_media_id: string;
  permalink: string | null;
  thumbnail_url: string | null;
  media_type: string | null;
  published_at: Date;
}

/** A post's newest snapshot within a range (route 186's ranking), with its stored post when kept. */
export interface InstagramInsightLatestMediaRow {
  instagram_media_id: string;
  snapshot_date: string;
  metrics: Record<string, number>;
}

/** The organization's day and time zone (K4). */
export interface InstagramInsightOrganizationDay {
  /** Today in the organization's time zone, `YYYY-MM-DD`. */
  today: string;
  timeZone: string;
  /** The ended day before today, `YYYY-MM-DD` — the daily snapshot's day (WC-1). */
  yesterday: string;
  /** That day's start in the organization's time zone, Unix seconds. */
  yesterdayStartSeconds: number;
  /** Today's start in the organization's time zone (the day before's end), Unix seconds. */
  todayStartSeconds: number;
}

/** One ended day of the organization with its start and end (the catch-up's read, IS5). */
export interface InstagramInsightOrganizationDayBounds {
  /** The day, `YYYY-MM-DD`, in the organization's time zone. */
  snapshotDate: string;
  /** Its start in the organization's time zone, Unix seconds. */
  sinceSeconds: number;
  /** Its end (the next day's start), Unix seconds. */
  untilSeconds: number;
}

/**
 * The posts route 186 ranks: at most this many with a snapshot in the range — the service logs
 * `app.instagram_insight.media_ranking_capped` when a read reaches it (posts past it are not ranked).
 */
export const INSTAGRAM_INSIGHT_LATEST_MEDIA_READ_MAX = 1000;

/**
 * Reads and writes `app.instagram_insight_snapshots` (feat-instagram-insights routes-final § 2):
 * routes 185–187's reads, the daily snapshot's write (WC-1) and its catch-up's reads of the missed
 * days (change-instagram-ux-polish IS5). Organization-scoped through the caller's unit of work.
 *
 * @remarks
 * - **Algorithm:** every statement names `organization_id` and `channel_account_id`; a range read
 *   names `snapshot_date` too, so the month parts are pruned.
 * - **Failure modes:** none of its own.
 * - **Side effects:** the write inserts or refreshes one row per subject and day.
 */
export class InstagramInsightRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /**
   * Today and the time zone of the organization (`tenancy.organizations.timezone`, K4), with the
   * ended day before it — the daily snapshot's day — and that day's start and end as Unix seconds.
   */
  async readOrganizationDay(organizationId: number): Promise<InstagramInsightOrganizationDay> {
    const localToday = sql`(now() AT TIME ZONE ${organizations.timezone})::date`;
    const [row] = await this.db()
      .select({
        today: sql<string>`to_char(${localToday}, 'YYYY-MM-DD')`,
        timeZone: organizations.timezone,
        yesterday: sql<string>`to_char(${localToday} - 1, 'YYYY-MM-DD')`,
        yesterdayStartSeconds:
          sql<number>`extract(epoch FROM ((${localToday} - 1)::timestamp AT TIME ZONE ${organizations.timezone}))::bigint`.mapWith(
            Number,
          ),
        todayStartSeconds:
          sql<number>`extract(epoch FROM (${localToday}::timestamp AT TIME ZONE ${organizations.timezone}))::bigint`.mapWith(
            Number,
          ),
      })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    if (row === undefined) throw new Error('instagram_insight.organization_missing');
    return row;
  }

  /**
   * The organization's days `fromDaysBack` to `toDaysBack` days before its today (both included),
   * oldest first, each with its start and end in the organization's time zone (K4) — the catch-up's
   * window (change-instagram-ux-polish IS5). A day that crosses a clock change keeps its real length.
   */
  async listOrganizationDayBounds({
    organizationId,
    fromDaysBack,
    toDaysBack,
  }: {
    organizationId: number;
    fromDaysBack: number;
    toDaysBack: number;
  }): Promise<InstagramInsightOrganizationDayBounds[]> {
    const day = sql`((now() AT TIME ZONE ${organizations.timezone})::date - catch_up_day.days_back)`;
    return this.db()
      .select({
        snapshotDate: sql<string>`to_char(${day}, 'YYYY-MM-DD')`,
        sinceSeconds:
          sql<number>`extract(epoch FROM (${day}::timestamp AT TIME ZONE ${organizations.timezone}))::bigint`.mapWith(
            Number,
          ),
        untilSeconds:
          sql<number>`extract(epoch FROM ((${day} + 1)::timestamp AT TIME ZONE ${organizations.timezone}))::bigint`.mapWith(
            Number,
          ),
      })
      .from(organizations)
      .crossJoin(
        sql`generate_series(${toDaysBack}::int, ${fromDaysBack}::int) AS catch_up_day(days_back)`,
      )
      .where(eq(organizations.id, organizationId))
      .orderBy(sql`catch_up_day.days_back DESC`);
  }

  /** The days of the range the account has its own snapshot of (the catch-up's holes, IS5). */
  async listAccountSnapshotDates({
    organizationId,
    channelAccountId,
    from,
    to,
  }: ChannelAccountKey & { from: string; to: string }): Promise<string[]> {
    const rows = await this.db()
      .select({ snapshot_date: instagram_insight_snapshots.snapshot_date })
      .from(instagram_insight_snapshots)
      .where(
        and(
          eq(instagram_insight_snapshots.organization_id, organizationId),
          eq(instagram_insight_snapshots.channel_account_id, channelAccountId),
          eq(instagram_insight_snapshots.subject, 'account'),
          gte(instagram_insight_snapshots.snapshot_date, from),
          lte(instagram_insight_snapshots.snapshot_date, to),
        ),
      );
    return rows.map((row) => row.snapshot_date);
  }

  /**
   * The account's oldest account snapshot day, or `null` when it has none — the catch-up never reads
   * a day before it (IS5: holes only, never history).
   */
  async findOldestAccountSnapshotDate({
    organizationId,
    channelAccountId,
  }: ChannelAccountKey): Promise<string | null> {
    const [row] = await this.db()
      .select({ snapshot_date: instagram_insight_snapshots.snapshot_date })
      .from(instagram_insight_snapshots)
      .where(
        and(
          eq(instagram_insight_snapshots.organization_id, organizationId),
          eq(instagram_insight_snapshots.channel_account_id, channelAccountId),
          eq(instagram_insight_snapshots.subject, 'account'),
        ),
      )
      .orderBy(asc(instagram_insight_snapshots.snapshot_date))
      .limit(1);
    return row?.snapshot_date ?? null;
  }

  /** Route 185's series: the account's snapshots of the range, oldest first. */
  async listAccountSeries({
    organizationId,
    channelAccountId,
    from,
    to,
  }: ChannelAccountKey & { from: string; to: string }): Promise<
    Array<InstagramInsightSeriesRow & { demographics: Record<string, unknown> | null }>
  > {
    return this.db()
      .select({
        snapshot_date: instagram_insight_snapshots.snapshot_date,
        metrics: instagram_insight_snapshots.metrics,
        demographics: instagram_insight_snapshots.demographics,
      })
      .from(instagram_insight_snapshots)
      .where(
        and(
          eq(instagram_insight_snapshots.organization_id, organizationId),
          eq(instagram_insight_snapshots.channel_account_id, channelAccountId),
          eq(instagram_insight_snapshots.subject, 'account'),
          gte(instagram_insight_snapshots.snapshot_date, from),
          lte(instagram_insight_snapshots.snapshot_date, to),
        ),
      )
      .orderBy(asc(instagram_insight_snapshots.snapshot_date));
  }

  /** Route 187's series: one post's snapshots of the range, oldest first. */
  async listMediaSeries({
    organizationId,
    channelAccountId,
    instagramMediaId,
    from,
    to,
  }: ChannelAccountKey & {
    instagramMediaId: string;
    from: string;
    to: string;
  }): Promise<InstagramInsightSeriesRow[]> {
    return this.db()
      .select({
        snapshot_date: instagram_insight_snapshots.snapshot_date,
        metrics: instagram_insight_snapshots.metrics,
      })
      .from(instagram_insight_snapshots)
      .where(
        and(
          eq(instagram_insight_snapshots.organization_id, organizationId),
          eq(instagram_insight_snapshots.channel_account_id, channelAccountId),
          eq(instagram_insight_snapshots.subject, 'media'),
          sql`coalesce(${instagram_insight_snapshots.instagram_media_id}, '') = ${instagramMediaId}`,
          gte(instagram_insight_snapshots.snapshot_date, from),
          lte(instagram_insight_snapshots.snapshot_date, to),
        ),
      )
      .orderBy(asc(instagram_insight_snapshots.snapshot_date));
  }

  /** Route 186's candidates: each post's newest snapshot within the range (at most 1,000 posts). */
  async listLatestMediaSnapshots({
    organizationId,
    channelAccountId,
    from,
    to,
  }: ChannelAccountKey & { from: string; to: string }): Promise<InstagramInsightLatestMediaRow[]> {
    // `coalesce(instagram_media_id, '')` as in `idx_instagram_insight_snapshots_once`, so the read
    // walks the index presorted by post rather than sorting every snapshot of the range.
    const mediaKey = sql`coalesce(${instagram_insight_snapshots.instagram_media_id}, '')`;
    const rows = await this.db()
      .selectDistinctOn([mediaKey], {
        instagram_media_id: instagram_insight_snapshots.instagram_media_id,
        snapshot_date: instagram_insight_snapshots.snapshot_date,
        metrics: instagram_insight_snapshots.metrics,
      })
      .from(instagram_insight_snapshots)
      .where(
        and(
          eq(instagram_insight_snapshots.organization_id, organizationId),
          eq(instagram_insight_snapshots.channel_account_id, channelAccountId),
          eq(instagram_insight_snapshots.subject, 'media'),
          gte(instagram_insight_snapshots.snapshot_date, from),
          lte(instagram_insight_snapshots.snapshot_date, to),
        ),
      )
      .orderBy(mediaKey, desc(instagram_insight_snapshots.snapshot_date))
      .limit(INSTAGRAM_INSIGHT_LATEST_MEDIA_READ_MAX);
    return rows.flatMap((row) =>
      row.instagram_media_id === null
        ? []
        : [{ ...row, instagram_media_id: row.instagram_media_id }],
    );
  }

  /** The account's stored posts of these Meta media ids (route 186–187's `media`). */
  async listStoredMedia({
    organizationId,
    channelAccountId,
    instagramMediaIds,
  }: ChannelAccountKey & {
    instagramMediaIds: readonly string[];
  }): Promise<InstagramInsightStoredMediaRow[]> {
    if (instagramMediaIds.length === 0) return [];
    return this.db()
      .select({
        instagram_media_id: instagram_media.instagram_media_id,
        permalink: instagram_media.permalink,
        thumbnail_url: instagram_media.thumbnail_url,
        media_type: instagram_media.media_type,
        published_at: instagram_media.published_at,
      })
      .from(instagram_media)
      .where(
        and(
          eq(instagram_media.organization_id, organizationId),
          eq(instagram_media.channel_account_id, channelAccountId),
          inArray(instagram_media.instagram_media_id, [...instagramMediaIds]),
        ),
      );
  }

  /** Whether the subject already has its snapshot of this day (the daily job's skip). */
  async hasSnapshot({
    organizationId,
    channelAccountId,
    subject,
    instagramMediaId,
    snapshotDate,
  }: ChannelAccountKey & {
    subject: InstagramInsightSnapshotSubject;
    instagramMediaId: string | null;
    snapshotDate: string;
  }): Promise<boolean> {
    const rows = await this.db()
      .select({ id: instagram_insight_snapshots.id })
      .from(instagram_insight_snapshots)
      .where(
        and(
          eq(instagram_insight_snapshots.organization_id, organizationId),
          eq(instagram_insight_snapshots.channel_account_id, channelAccountId),
          eq(instagram_insight_snapshots.subject, subject),
          sql`coalesce(${instagram_insight_snapshots.instagram_media_id}, '') = ${instagramMediaId ?? ''}`,
          eq(instagram_insight_snapshots.snapshot_date, snapshotDate),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  /**
   * The daily write (WC-1): the subject's snapshot of the day, inserted — or, when the day already
   * has it (a retry later that day), refreshed with Meta's newer numbers. Returns the stored row.
   */
  async upsertSnapshot(values: NewInstagramInsightSnapshot): Promise<InstagramInsightSnapshotRow> {
    const refresh = () =>
      this.db()
        .update(instagram_insight_snapshots)
        .set({
          metrics: values.metrics ?? {},
          demographics: values.demographics ?? null,
          taken_at: values.taken_at ?? sql`now()`,
        })
        .where(
          and(
            eq(instagram_insight_snapshots.organization_id, values.organization_id),
            eq(instagram_insight_snapshots.channel_account_id, values.channel_account_id),
            eq(instagram_insight_snapshots.subject, values.subject),
            sql`coalesce(${instagram_insight_snapshots.instagram_media_id}, '') = ${values.instagram_media_id ?? ''}`,
            eq(instagram_insight_snapshots.snapshot_date, values.snapshot_date),
          ),
        )
        .returning();
    const [refreshed] = await refresh();
    if (refreshed !== undefined) return refreshed;
    const [inserted] = await this.db()
      .insert(instagram_insight_snapshots)
      .values(values)
      .onConflictDoNothing()
      .returning();
    // Another worker stored the same day between the two statements: refresh its row.
    const row = inserted ?? (await refresh())[0];
    if (row === undefined) throw new Error('instagram_insight.snapshot_not_stored');
    return row;
  }
}

/**
 * {@link InstagramInsightRepository} bound to a job's organization handle — the daily snapshot writes
 * in the account's organization scope (WC-1).
 */
export function createWorkerInstagramInsightRepository(
  databaseHandle: WorkerDatabaseHandle,
): InstagramInsightRepository {
  assertWorkerDatabaseContext(['organization']);
  return new InstagramInsightRepository(databaseHandle);
}

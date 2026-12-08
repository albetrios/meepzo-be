import { uncountedMessageKindsSql } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.repository.js';
import { type SQL, sql } from 'drizzle-orm';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  type RequestScopedPostgresDatabase,
  assertWorkerDatabaseContext,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import type {
  AnalyticsDayCountAdd,
  AnalyticsDayCountValues,
} from '@/domains/app/app.channel-ports.js';
import { INSTAGRAM_INSIGHTS_MAX_RANGE_MONTHS } from '@/shared/constants/instagram.constants.js';
import { AUTOMATION_RUN_PART_DROP_AFTER_DAYS } from '@/domains/app/sub-domains/automation/automation-run/automation-run.constants.js';
import {
  INSTAGRAM_ANALYTICS_COUNTERS,
  INSTAGRAM_ANALYTICS_SLOTS,
  type InstagramAnalyticsGroupBy,
} from './instagram-analytics.constants.js';

/** Which rows one read sums (routes 182–184): one account's, one automation's or one broadcast's. */
export type InstagramAnalyticsSubject =
  | { kind: 'channel_account'; channelAccountId: number }
  | { kind: 'automation'; automationId: number }
  | { kind: 'broadcast'; broadcastId: number };

/** One month of the one-time fill: the days of it the fill rebuilds, `[fromDay, toDay)` as `YYYY-MM-DD`. */
export interface InstagramAnalyticsFillMonth {
  fromDay: string;
  toDay: string;
}

/** One period of a read: its first day and the summed numbers (zeros for a day with nothing). */
export interface InstagramAnalyticsPeriodRow extends AnalyticsDayCountValues {
  /** `YYYY-MM-DD` — the day, the week's Monday or the month's 1st. */
  periodStart: string;
}

/** The rows an `execute` answered, whatever the driver's shape. */
function rowsOf<TRow>(result: unknown): TRow[] {
  return (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as TRow[];
}

/** The period length of a `group_by`, as an interval literal. */
const PERIOD_INTERVAL: Record<InstagramAnalyticsGroupBy, string> = {
  day: '1 day',
  week: '1 week',
  month: '1 month',
};

/** The `WHERE` of one subject on the day-count alias `c`. */
function subjectCondition(subject: InstagramAnalyticsSubject): SQL {
  if (subject.kind === 'channel_account') {
    return sql`c.channel_account_id = ${subject.channelAccountId}`;
  }
  if (subject.kind === 'automation') return sql`c.automation_id = ${subject.automationId}`;
  return sql`c.broadcast_id = ${subject.broadcastId}`;
}

/** `sum(c.<counter>)` for every counter, zero when the period has no row. */
const SUMMED_COUNTERS = sql.raw(
  INSTAGRAM_ANALYTICS_COUNTERS.map(
    (counter) => `coalesce(sum(c.${counter}), 0)::bigint AS ${counter}`,
  ).join(', '),
);

/** The column list of every counter (the insert's and the update's). */
const COUNTER_COLUMNS = sql.raw(INSTAGRAM_ANALYTICS_COUNTERS.join(', '));

/** `<counter> = c.<counter> + excluded.<counter>` for every counter — a source commit's add. */
const ADDED_COUNTERS = sql.raw(
  INSTAGRAM_ANALYTICS_COUNTERS.map(
    (counter) => `${counter} = c.${counter} + excluded.${counter}`,
  ).join(', '),
);

/**
 * The post a source commit's add is counted on: the caller's media id, else the run's post read in
 * the same statement (AN2), else none.
 */
function addedMediaId(input: Omit<AnalyticsDayCountAdd, 'databaseHandle'>): SQL {
  if (input.instagramMediaId !== undefined && input.instagramMediaId !== null) {
    return sql`${input.instagramMediaId}::varchar`;
  }
  if (input.automationRun === undefined || input.automationRun === null) return sql`NULL::varchar`;
  return sql`(SELECT r.trigger_instagram_media_id FROM app.automation_runs r
    WHERE r.organization_id = ${input.organizationId}
      AND r.id = ${input.automationRun.id}
      AND r.started_at = ${input.automationRun.startedAt.toISOString()}::timestamptz)`;
}

/** The upsert's target — `idx_instagram_analytics_day_counts_once` (NULLS NOT DISTINCT). */
const ONCE_TARGET = sql.raw(
  '(organization_id, channel_account_id, day_date, automation_id, broadcast_id, instagram_media_id, slot)',
);

/**
 * Drizzle access to `app.instagram_analytics_day_counts` (feat-instagram-insights routes-final § 1,
 * AN1–AN6): a source commit's add, the reads of routes 182–184, and the one-time fill (WC-5).
 *
 * @remarks
 * - **Algorithm:** the add is one `INSERT … SELECT … ON CONFLICT ON idx_…_once DO UPDATE` whose day
 *   is `now()` in the organization's time zone, read in the same statement (AN3), and whose post is
 *   copied from the run when the caller has only the run (AN2); a read joins a `generate_series` of
 *   the periods to the summed rows (a period with nothing reads zeros — 1.10); the fill rebuilds one
 *   account's month of past days from the stored sources (conversation messages, run events,
 *   contacts): its rows deleted, the rebuilt ones inserted.
 * - **Failure modes:** none of its own; a missing account throws the composite key's 23503.
 * - **Side effects:** the add and the fill write day-count rows; reads none.
 * - **Notes:** every statement names `organization_id`; RLS holds it to the scope's organization.
 */
export class InstagramAnalyticsRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /**
   * Adds one source commit's numbers to today's row of the account (AN1). Nothing to add → no write,
   * `true`; `false` only when the statement wrote no row (the organization row not visible).
   */
  async addToToday(input: Omit<AnalyticsDayCountAdd, 'databaseHandle'>): Promise<boolean> {
    const values = INSTAGRAM_ANALYTICS_COUNTERS.map((counter) => input.counts[counter] ?? 0);
    if (values.every((value) => value === 0)) return true;
    const mediaId = addedMediaId(input);
    const result = await this.db().execute(sql`
      INSERT INTO app.instagram_analytics_day_counts AS c
        (organization_id, channel_account_id, day_date, automation_id, broadcast_id, instagram_media_id, slot, ${COUNTER_COLUMNS})
      SELECT ${input.organizationId}::bigint, ${input.channelAccountId}::bigint,
             (now() AT TIME ZONE o.timezone)::date,
             ${input.automationId ?? null}::bigint, ${input.broadcastId ?? null}::bigint, ${mediaId},
             ${input.contactId % INSTAGRAM_ANALYTICS_SLOTS}::smallint,
             ${sql.join(
               values.map((value, index) =>
                 index === values.length - 1 ? sql`${value}::bigint` : sql`${value}::int`,
               ),
               sql`, `,
             )}
      FROM tenancy.organizations o
      WHERE o.id = ${input.organizationId}
      ON CONFLICT ${ONCE_TARGET}
      DO UPDATE SET ${ADDED_COUNTERS}, updated_at = greatest(c.updated_at, now())
      RETURNING 1
    `);
    return rowsOf(result).length > 0;
  }

  /**
   * The subject's numbers per period from `from` to `to`, both included (routes 182–184): one row per
   * day, week (from Monday) or month, zeros where nothing happened, oldest first.
   */
  async readPeriods({
    organizationId,
    subject,
    from,
    to,
    groupBy,
  }: {
    organizationId: number;
    subject: InstagramAnalyticsSubject;
    /** `YYYY-MM-DD`, the organization's day. */
    from: string;
    /** `YYYY-MM-DD`, included. */
    to: string;
    groupBy: InstagramAnalyticsGroupBy;
  }): Promise<InstagramAnalyticsPeriodRow[]> {
    const step = PERIOD_INTERVAL[groupBy];
    const result = await this.db().execute(sql`
      WITH periods AS (
        SELECT generate_series(
                 date_trunc(${groupBy}, ${from}::date)::date,
                 ${to}::date,
                 ${step}::interval
               )::date AS period_start
      )
      SELECT p.period_start::text AS period_start, ${SUMMED_COUNTERS}
      FROM periods p
      LEFT JOIN app.instagram_analytics_day_counts c
        ON c.organization_id = ${organizationId}
       AND ${subjectCondition(subject)}
       AND c.day_date BETWEEN ${from}::date AND ${to}::date
       AND c.day_date >= p.period_start
       AND c.day_date < (p.period_start + ${step}::interval)::date
      GROUP BY p.period_start
      ORDER BY p.period_start
    `);
    return rowsOf<Record<string, string | number>>(result).map((row) => ({
      periodStart: String(row.period_start),
      dms_sent: Number(row.dms_sent),
      replies_received: Number(row.replies_received),
      links_tapped: Number(row.links_tapped),
      emails_collected: Number(row.emails_collected),
      phones_collected: Number(row.phones_collected),
      new_contacts: Number(row.new_contacts),
      responses: Number(row.responses),
      response_seconds_total: Number(row.response_seconds_total),
    }));
  }

  /**
   * Every post's DMs sent from `from` to `to`, both included (feat-instagram-insights IN5, routes
   * 186–187's "DMs started from this post"): the `dms_sent` of the account's rows that carry a post,
   * by Meta media id. A post with none is left out.
   */
  async sumDmsSentByMedia({
    organizationId,
    channelAccountId,
    from,
    to,
  }: {
    organizationId: number;
    channelAccountId: number;
    /** `YYYY-MM-DD`, the organization's day. */
    from: string;
    /** `YYYY-MM-DD`, included. */
    to: string;
  }): Promise<Map<string, number>> {
    const result = await this.db().execute(sql`
      SELECT c.instagram_media_id AS instagram_media_id, sum(c.dms_sent)::bigint AS dms_sent
      FROM app.instagram_analytics_day_counts c
      WHERE c.organization_id = ${organizationId}
        AND c.channel_account_id = ${channelAccountId}
        AND c.instagram_media_id IS NOT NULL
        AND c.day_date BETWEEN ${from}::date AND ${to}::date
      GROUP BY c.instagram_media_id
      HAVING sum(c.dms_sent) > 0
    `);
    return new Map(
      rowsOf<{ instagram_media_id: string; dms_sent: string | number }>(result).map((row) => [
        row.instagram_media_id,
        Number(row.dms_sent),
      ]),
    );
  }

  /**
   * One post's DMs sent per day from `from` to `to`, both included (IN5, route 187), oldest first;
   * days with none left out.
   */
  async listDmsSentByDay({
    organizationId,
    channelAccountId,
    instagramMediaId,
    from,
    to,
  }: {
    organizationId: number;
    channelAccountId: number;
    /** Meta's media id (digits). */
    instagramMediaId: string;
    /** `YYYY-MM-DD`, the organization's day. */
    from: string;
    /** `YYYY-MM-DD`, included. */
    to: string;
  }): Promise<Array<{ day_date: string; dms_started: number }>> {
    const result = await this.db().execute(sql`
      SELECT c.day_date::text AS day_date, sum(c.dms_sent)::bigint AS dms_sent
      FROM app.instagram_analytics_day_counts c
      WHERE c.organization_id = ${organizationId}
        AND c.channel_account_id = ${channelAccountId}
        AND c.instagram_media_id = ${instagramMediaId}
        AND c.day_date BETWEEN ${from}::date AND ${to}::date
      GROUP BY c.day_date
      HAVING sum(c.dms_sent) > 0
      ORDER BY c.day_date
    `);
    return rowsOf<{ day_date: string; dms_sent: string | number }>(result).map((row) => ({
      day_date: String(row.day_date),
      dms_started: Number(row.dms_sent),
    }));
  }

  /**
   * The organization's time zone and today in it (`YYYY-MM-DD`, K4); `null` when the organization is
   * gone.
   */
  async readOrganizationDay(
    organizationId: number,
  ): Promise<{ timeZone: string; today: string } | null> {
    const result = await this.db().execute(sql`
      SELECT o.timezone AS time_zone, (now() AT TIME ZONE o.timezone)::date::text AS today
      FROM tenancy.organizations o
      WHERE o.id = ${organizationId}
    `);
    const [row] = rowsOf<{ time_zone: string; today: string }>(result);
    return row === undefined ? null : { timeZone: row.time_zone, today: row.today };
  }

  /**
   * The months the one-time fill rebuilds for an organization (WC-5, AN4): each month from 13 months
   * back — never before the table's first monthly part, so no row lands in the DEFAULT part — up to
   * the organization's today, with the days of it the fill owns (`[fromDay, toDay)`, today excluded:
   * today belongs to the source commits' adds).
   *
   * @remarks
   * Algorithm: one read of the organization's time zone and today. Failure modes: none — an
   * organization the scope cannot see reads no month. Side effects: none.
   */
  async listFillMonths(organizationId: number): Promise<InstagramAnalyticsFillMonth[]> {
    const history = sql.raw(`'${INSTAGRAM_INSIGHTS_MAX_RANGE_MONTHS} months'`);
    const result = await this.db().execute(sql`
      WITH bounds AS (
        SELECT (now() AT TIME ZONE o.timezone)::date AS today,
               greatest(
                 ((now() AT TIME ZONE o.timezone)::date - interval ${history})::date,
                 date_trunc('month', (now() AT TIME ZONE 'UTC')::date - interval ${history})::date
               ) AS first_day
        FROM tenancy.organizations o
        WHERE o.id = ${organizationId}
      )
      SELECT to_char(greatest(month_start::date, b.first_day), 'YYYY-MM-DD') AS from_day,
             to_char(least((month_start + interval '1 month')::date, b.today), 'YYYY-MM-DD') AS to_day
      FROM bounds b,
           generate_series(date_trunc('month', b.first_day), date_trunc('month', b.today), interval '1 month') AS month_start
      WHERE greatest(month_start::date, b.first_day) < least((month_start + interval '1 month')::date, b.today)
      ORDER BY 1
    `);
    return rowsOf<{ from_day: string; to_day: string }>(result).map((row) => ({
      fromDay: row.from_day,
      toDay: row.to_day,
    }));
  }

  /**
   * Rebuilds one account's days `[fromDay, toDay)` — inside one month — from what is still stored
   * (WC-5, AN4): the account's rows of those days deleted, then the rebuilt ones inserted, both on the
   * caller's handle (one transaction). Answers the rows written. Running it again writes the same
   * rows (a rebuild, never an add on top).
   *
   * @remarks
   * - **Sources:** the account's conversation messages without reactions — an automation's or a
   *   broadcast's DM is `dms_sent` with its automation, broadcast and the run's post (the run read in
   *   its own parts, bounded by the message's time), her message `replies_received`, a team member's
   *   message answering hers (the message before it hers) a `response` with its seconds (read from a
   *   month before the days, so a reply early in the month still finds hers); the run events — a hello
   *   or follow tap `links_tapped`, an email or phone received; the contacts first seen on the account
   *   `new_contacts`. Each day is the organization's.
   * - **Concurrency:** the insert adds to a row a source commit wrote meanwhile (`c.x + excluded.x`),
   *   so a commit that started just before the organization's midnight and lands on a rebuilt day is
   *   kept, not overwritten. The delete and the insert run at read committed (the context wrapper
   *   takes no isolation level), so such a commit landing between the two is counted twice on that
   *   day — a seconds-wide window right after the organization's midnight; the fill runs away from it.
   * - **Failure modes:** a database error propagates — the caller's unit rolls back the month.
   * - **Side effects:** deletes and inserts day-count rows of one account and one month.
   */
  async rebuildAccountDays({
    organizationId,
    channelAccountId,
    fromDay,
    toDay,
  }: {
    organizationId: number;
    channelAccountId: number;
    fromDay: string;
    toDay: string;
  }): Promise<number> {
    const slot = sql.raw(`% ${INSTAGRAM_ANALYTICS_SLOTS}`);
    const runLookback = sql.raw(`'${AUTOMATION_RUN_PART_DROP_AFTER_DAYS} days'`);
    await this.db().execute(sql`
      DELETE FROM app.instagram_analytics_day_counts c
      WHERE c.organization_id = ${organizationId}
        AND c.channel_account_id = ${channelAccountId}
        AND c.day_date >= ${fromDay}::date
        AND c.day_date < ${toDay}::date
    `);
    const result = await this.db().execute(sql`
      WITH bounds AS (
        SELECT o.timezone AS timezone,
               ${fromDay}::date AS from_day,
               ${toDay}::date AS to_day
        FROM tenancy.organizations o
        WHERE o.id = ${organizationId}
      ),
      messages AS (
        SELECT m.sender_type, m.automation_id, m.broadcast_id, m.automation_run_id,
               m.contact_id, m.sent_at,
               lag(m.sender_type) OVER (PARTITION BY m.instagram_conversation_id ORDER BY m.sent_at, m.id) AS previous_sender_type,
               lag(m.sent_at) OVER (PARTITION BY m.instagram_conversation_id ORDER BY m.sent_at, m.id) AS previous_sent_at
        FROM app.instagram_conversation_messages m, bounds b
        WHERE m.organization_id = ${organizationId}
          AND m.channel_account_id = ${channelAccountId}
          AND m.kind NOT IN (${uncountedMessageKindsSql()})
          AND m.sent_at >= (b.from_day - interval '1 month')::timestamp AT TIME ZONE b.timezone
          AND m.sent_at < b.to_day::timestamp AT TIME ZONE b.timezone
      ),
      events AS (
        SELECT (m.sent_at AT TIME ZONE b.timezone)::date AS day_date,
               m.automation_id, m.broadcast_id,
               (SELECT r.trigger_instagram_media_id FROM app.automation_runs r
                 WHERE r.organization_id = ${organizationId} AND r.id = m.automation_run_id
                   AND r.started_at <= m.sent_at
                   AND r.started_at > m.sent_at - interval ${runLookback}
                 LIMIT 1) AS instagram_media_id,
               m.contact_id ${slot} AS slot,
               1 AS dms_sent, 0 AS replies_received, 0 AS links_tapped, 0 AS emails_collected,
               0 AS phones_collected, 0 AS new_contacts, 0 AS responses, 0::bigint AS response_seconds_total
        FROM messages m, bounds b
        WHERE m.sender_type IN ('automation', 'broadcast')
        UNION ALL
        SELECT (m.sent_at AT TIME ZONE b.timezone)::date, NULL::bigint, NULL::bigint, NULL::varchar,
               m.contact_id ${slot}, 0, 1, 0, 0, 0, 0, 0, 0
        FROM messages m, bounds b
        WHERE m.sender_type = 'contact'
        UNION ALL
        SELECT (m.sent_at AT TIME ZONE b.timezone)::date, NULL::bigint, NULL::bigint, NULL::varchar,
               m.contact_id ${slot}, 0, 0, 0, 0, 0, 0, 1,
               greatest(0, floor(extract(epoch FROM m.sent_at - m.previous_sent_at)))::bigint
        FROM messages m, bounds b
        WHERE m.sender_type = 'team_member' AND m.previous_sender_type = 'contact'
        UNION ALL
        SELECT (e.created_at AT TIME ZONE b.timezone)::date, r.automation_id, NULL::bigint,
               r.trigger_instagram_media_id, r.contact_id ${slot}, 0, 0,
               CASE WHEN e.event_type IN ('hello_tapped', 'follow_tapped') THEN 1 ELSE 0 END,
               CASE WHEN e.event_type = 'email_received' THEN 1 ELSE 0 END,
               CASE WHEN e.event_type = 'phone_received' THEN 1 ELSE 0 END,
               0, 0, 0
        FROM app.automation_run_events e
        JOIN app.automation_runs r
          ON r.organization_id = e.organization_id
         AND r.id = e.automation_run_id
         AND r.started_at = e.automation_run_started_at
        JOIN app.automations a ON a.organization_id = r.organization_id AND a.id = r.automation_id,
        bounds b
        WHERE e.organization_id = ${organizationId}
          AND a.channel_account_id = ${channelAccountId}
          AND e.event_type IN ('hello_tapped', 'follow_tapped', 'email_received', 'phone_received')
          AND e.created_at >= b.from_day::timestamp AT TIME ZONE b.timezone
          AND e.created_at < b.to_day::timestamp AT TIME ZONE b.timezone
        UNION ALL
        SELECT (ct.first_seen_at AT TIME ZONE b.timezone)::date, NULL::bigint, NULL::bigint, NULL::varchar,
               ct.id ${slot}, 0, 0, 0, 0, 0, 1, 0, 0
        FROM app.contacts ct, bounds b
        WHERE ct.organization_id = ${organizationId}
          AND ct.channel_account_id = ${channelAccountId}
          AND ct.first_seen_at >= b.from_day::timestamp AT TIME ZONE b.timezone
          AND ct.first_seen_at < b.to_day::timestamp AT TIME ZONE b.timezone
      ),
      days AS (
        SELECT ev.day_date, ev.automation_id, ev.broadcast_id, ev.instagram_media_id, ev.slot,
               sum(ev.dms_sent)::int AS dms_sent, sum(ev.replies_received)::int AS replies_received,
               sum(ev.links_tapped)::int AS links_tapped, sum(ev.emails_collected)::int AS emails_collected,
               sum(ev.phones_collected)::int AS phones_collected, sum(ev.new_contacts)::int AS new_contacts,
               sum(ev.responses)::int AS responses, sum(ev.response_seconds_total)::bigint AS response_seconds_total
        FROM events ev, bounds b
        WHERE ev.day_date >= b.from_day AND ev.day_date < b.to_day
        GROUP BY ev.day_date, ev.automation_id, ev.broadcast_id, ev.instagram_media_id, ev.slot
      ),
      written AS (
        INSERT INTO app.instagram_analytics_day_counts AS c
          (organization_id, channel_account_id, day_date, automation_id, broadcast_id, instagram_media_id, slot, ${COUNTER_COLUMNS})
        SELECT ${organizationId}::bigint, ${channelAccountId}::bigint, d.day_date, d.automation_id, d.broadcast_id,
               d.instagram_media_id, d.slot, ${COUNTER_COLUMNS}
        FROM days d
        ON CONFLICT ${ONCE_TARGET}
        DO UPDATE SET ${ADDED_COUNTERS}, updated_at = now()
        RETURNING 1
      )
      SELECT count(*)::int AS written_count FROM written
    `);
    const [row] = rowsOf<{ written_count: number }>(result);
    return Number(row?.written_count ?? 0);
  }
}

/** {@link InstagramAnalyticsRepository} bound to a job's organization handle (the fill, the adds in a worker). */
export function createWorkerInstagramAnalyticsRepository(
  databaseHandle: WorkerDatabaseHandle,
): InstagramAnalyticsRepository {
  assertWorkerDatabaseContext(['organization']);
  return new InstagramAnalyticsRepository(databaseHandle);
}

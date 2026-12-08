import { uncountedMessageKindsSql } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.repository.js';
import { type SQL, sql } from 'drizzle-orm';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  type RequestScopedPostgresDatabase,
  assertWorkerDatabaseContext,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import { INSTAGRAM_WEBHOOK_EVENT_KEEP_DAYS } from '@/shared/constants/instagram.constants.js';
import {
  AUTOMATION_RUN_KEEP_DAYS,
  AUTOMATION_RUN_PART_DROP_AFTER_DAYS,
} from '@/domains/app/sub-domains/automation/automation-run/automation-run.constants.js';
import { INSTAGRAM_MESSAGE_KEEP_DAYS } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.constants.js';
import { instagramFailedMessageVerdictSql } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.repository.js';
import {
  AUTOMATION_OUTCOME_SLOTS,
  type AutomationOutcome,
} from './automation-outcome.constants.js';
import { automationOutcomeReasonCheck } from './automation-outcome.schema.js';
import type { AutomationOutcomeCount } from './automation-outcome.types.js';
import type { AutomationTraceLogRow, AutomationTraceMessageRow } from './automation-trace.types.js';

/** A timestamp column as a `Date`, or `null`. */
function dateOrNull(value: unknown): Date | null {
  return value === null || value === undefined ? null : new Date(value as string);
}

/** A numeric column as a number, or `null`. */
function numberOrNull(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

/** The rows an `execute` answered, whatever the driver's shape. */
function rowsOf<TRow>(result: unknown): TRow[] {
  return (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as TRow[];
}

/**
 * Whose outcomes one lookup reads (routes 1–2): one contact (optionally one automation's), or one
 * comment of an account.
 */
export type AutomationOutcomeLookupTarget =
  | {
      kind: 'contact';
      contactId: number;
      channelAccountId: number;
      /** Her Instagram user id — the webhook events name her by it. */
      instagramUserId: string | null;
      automationId?: number | undefined;
    }
  | { kind: 'comment'; channelAccountId: number; instagramCommentId: string };

/** One row of a lookup's merged read, newest first. */
export interface AutomationOutcomeLookupRow {
  at: Date;
  source: 'run' | 'message' | 'event' | 'comment_log';
  automationPublicId: string | null;
  automationName: string | null;
  outcome: string;
  reason: string | null;
  runPublicId: string | null;
  messageType: string | null;
  errorCode: number | null;
  errorSubcode: number | null;
  /** A failed message's verdict now (SN18), else `null`. */
  verdict: string | null;
}

/** The trace's log filter: one comment's logs, or one contact's (optionally one automation's). */
function traceLogTargetSql(
  target:
    | { kind: 'comment'; instagramCommentId: string }
    | { kind: 'contact'; contactId: number; automationId?: number | undefined },
): SQL {
  if (target.kind === 'comment') return sql`l.instagram_comment_id = ${target.instagramCommentId}`;
  const oneAutomation =
    target.automationId === undefined ? sql`` : sql`AND l.automation_id = ${target.automationId}`;
  return sql`l.contact_id = ${target.contactId}
    AND l.ignored_reason IS DISTINCT FROM 'comment_already_answered'
    ${oneAutomation}`;
}

/**
 * The webhook events a lookup reads (AO6): hers on the account — none under an automation filter
 * (the events name no automation) or without her Instagram id — or the comment's own event.
 */
function eventTargetSql(target: AutomationOutcomeLookupTarget): SQL {
  if (target.kind === 'comment') {
    const commentKey = `comment:${target.instagramCommentId}`;
    const liveCommentKey = `live_comment:${target.instagramCommentId}`;
    return sql`e.channel_account_id = ${target.channelAccountId}
          AND e.event_key IN (${commentKey}, ${liveCommentKey})`;
  }
  if (target.instagramUserId === null || target.automationId !== undefined) return sql`FALSE`;
  return sql`e.channel_account_id = ${target.channelAccountId}
            AND e.contact_instagram_user_id = ${target.instagramUserId}`;
}

/** One summed line of a range: an automation's outcome with its reason and count. */
export interface AutomationOutcomeSumRow {
  automationId: number;
  outcome: AutomationOutcome;
  reason: string;
  count: number;
}

/**
 * Drizzle access to `app.automation_outcome_day_counts` (feat-automation-health routes-final § 1,
 * AO3, AO5, AO8): the add each source commit makes, the funnel's sums and the one-time fill's
 * rebuild of past days.
 *
 * @remarks
 * - **Algorithm:** the day is the organization's (`now()` in `tenancy.organizations.timezone`, read
 *   in the same statement); a count lands in slot `contact id mod 8`, and every read sums the slots.
 * - **Failure modes:** a database error propagates — on the add it rolls the source commit back
 *   with it (K1).
 * - **Side effects:** the add upserts rows; the rebuild deletes and inserts one account's days.
 * - **Notes:** every statement names `organization_id`; RLS holds it to the scope's organization.
 */
export class AutomationOutcomeRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /**
   * Adds one source commit's outcomes to today's rows of the automation (AO3). Nothing to add → no
   * write, `true`; `false` only when the statement wrote no row (the organization row not visible).
   */
  async addToToday({
    organizationId,
    channelAccountId,
    automationId,
    contactId,
    outcomes,
  }: {
    organizationId: number;
    channelAccountId: number;
    automationId: number;
    contactId: number;
    outcomes: readonly AutomationOutcomeCount[];
  }): Promise<boolean> {
    const added = outcomes.filter((entry) => (entry.count ?? 1) > 0);
    if (added.length === 0) return true;
    const values = sql.join(
      added.map(
        (entry) =>
          sql`(${entry.outcome}::varchar, ${entry.reason}::varchar, ${entry.count ?? 1}::int)`,
      ),
      sql`, `,
    );
    const result = await this.db().execute(sql`
      INSERT INTO app.automation_outcome_day_counts AS c
        (organization_id, channel_account_id, automation_id, day_date, outcome, reason, slot, count)
      SELECT ${organizationId}::bigint, ${channelAccountId}::bigint, ${automationId}::bigint,
             (now() AT TIME ZONE o.timezone)::date, v.outcome, v.reason,
             ${contactId % AUTOMATION_OUTCOME_SLOTS}::smallint, sum(v.count)::int
      FROM tenancy.organizations o, (VALUES ${values}) AS v(outcome, reason, count)
      WHERE o.id = ${organizationId}
      GROUP BY o.timezone, v.outcome, v.reason
      ON CONFLICT ON CONSTRAINT automation_outcome_day_counts_pkey
      DO UPDATE SET count = c.count + excluded.count, updated_at = greatest(c.updated_at, now())
      RETURNING 1
    `);
    return rowsOf(result).length > 0;
  }

  /**
   * The summed outcomes of the organization's automations from `fromDay` to `toDay`, both included
   * — one automation's when `automationId` is given (the health funnel, sub-domain 2), one account's
   * automations when `channelAccountId` is (feat-never-silent diagnostics, SD1).
   */
  async sumByAutomation({
    organizationId,
    automationId,
    channelAccountId,
    fromDay,
    toDay,
  }: {
    organizationId: number;
    automationId?: number | undefined;
    channelAccountId?: number | undefined;
    fromDay: string;
    toDay: string;
  }): Promise<AutomationOutcomeSumRow[]> {
    const oneAutomation =
      automationId === undefined ? sql`` : sql`AND c.automation_id = ${automationId}`;
    const oneAccount =
      channelAccountId === undefined ? sql`` : sql`AND c.channel_account_id = ${channelAccountId}`;
    const result = await this.db().execute(sql`
      SELECT c.automation_id, c.outcome, c.reason, sum(c.count)::int AS count
      FROM app.automation_outcome_day_counts c
      WHERE c.organization_id = ${organizationId}
        ${oneAutomation}
        ${oneAccount}
        AND c.day_date >= ${fromDay}::date
        AND c.day_date <= ${toDay}::date
      GROUP BY c.automation_id, c.outcome, c.reason
      ORDER BY c.automation_id, c.outcome, c.reason
    `);
    return rowsOf<{
      automation_id: number;
      outcome: AutomationOutcome;
      reason: string;
      count: number;
    }>(result).map((row) => ({
      automationId: Number(row.automation_id),
      outcome: row.outcome,
      reason: row.reason,
      count: Number(row.count),
    }));
  }

  /**
   * The lookup's merged read (AO6): the target's runs (`triggered`), automation messages that ended
   * (their status and reason, a failure's Meta error and verdict), webhook events ignored (8 days)
   * and comment logs ignored — each within what its source keeps — newest first, at most `limit`
   * rows. An automation filter leaves out the webhook events (they name no automation).
   */
  async listLookupRows({
    organizationId,
    target,
    limit,
  }: {
    organizationId: number;
    target: AutomationOutcomeLookupTarget;
    limit: number;
  }): Promise<AutomationOutcomeLookupRow[]> {
    const runKeep = sql.raw(`'${AUTOMATION_RUN_KEEP_DAYS} days'`);
    const messageKeep = sql.raw(`'${INSTAGRAM_MESSAGE_KEEP_DAYS} days'`);
    const eventKeep = sql.raw(`'${INSTAGRAM_WEBHOOK_EVENT_KEEP_DAYS} days'`);
    const isContact = target.kind === 'contact';
    const automationFilter = (column: SQL) =>
      isContact && target.automationId !== undefined
        ? sql`AND ${column} = ${target.automationId}`
        : sql``;
    const runTarget = isContact
      ? sql`r.contact_id = ${target.contactId}`
      : sql`r.trigger_instagram_comment_id = ${target.instagramCommentId}
          AND a.channel_account_id = ${target.channelAccountId}`;
    const messageTarget = isContact
      ? sql`m.contact_id = ${target.contactId}`
      : sql`EXISTS (SELECT 1 FROM app.automation_runs r
          WHERE r.organization_id = m.organization_id AND r.id = m.automation_run_id
            AND r.started_at = m.automation_run_started_at
            AND r.trigger_instagram_comment_id = ${target.instagramCommentId})
          AND m.channel_account_id = ${target.channelAccountId}`;
    const logTarget = isContact
      ? sql`l.contact_id = ${target.contactId}`
      : sql`l.instagram_comment_id = ${target.instagramCommentId}
          AND a.channel_account_id = ${target.channelAccountId}`;
    const eventTarget = eventTargetSql(target);
    const result = await this.db().execute(sql`
      (SELECT r.started_at AS at, 'run' AS source, a.public_id AS automation_public_id,
              a.name AS automation_name, 'triggered' AS outcome, NULL::varchar AS reason,
              r.public_id AS run_public_id, NULL::varchar AS message_type,
              NULL::int AS error_code, NULL::int AS error_subcode, NULL::varchar AS verdict
       FROM app.automation_runs r
       JOIN app.automations a ON a.organization_id = r.organization_id AND a.id = r.automation_id
       WHERE r.organization_id = ${organizationId}
         AND ${runTarget}
         ${automationFilter(sql`r.automation_id`)}
         AND r.started_at >= now() - interval ${runKeep}
       ORDER BY r.started_at DESC LIMIT ${limit})
      UNION ALL
      (SELECT coalesce(m.sent_at, m.updated_at), 'message', a.public_id, a.name, m.status,
              CASE WHEN m.status = 'failed' THEN coalesce((
                     SELECT t.result_group FROM app.instagram_send_attempts t
                     WHERE t.organization_id = m.organization_id AND t.instagram_message_id = m.id
                       AND t.result_group IS NOT NULL
                     ORDER BY t.started_at DESC LIMIT 1), m.reason)
                   ELSE m.reason END,
              r.public_id, m.message_type, m.error_code, m.error_subcode,
              CASE WHEN m.status = 'failed' THEN ${instagramFailedMessageVerdictSql()} END
       FROM app.instagram_outgoing_messages m
       JOIN app.automations a ON a.organization_id = m.organization_id AND a.id = m.automation_id
       LEFT JOIN app.contacts c ON c.organization_id = m.organization_id AND c.id = m.contact_id
       LEFT JOIN app.contact_activities ca
         ON ca.organization_id = m.organization_id AND ca.contact_id = m.contact_id
       LEFT JOIN app.automation_runs r
         ON r.organization_id = m.organization_id AND r.id = m.automation_run_id
        AND r.started_at = m.automation_run_started_at
       WHERE m.organization_id = ${organizationId}
         AND ${messageTarget}
         ${automationFilter(sql`m.automation_id`)}
         AND m.status IN ('sent', 'unknown', 'skipped', 'failed', 'expired')
         AND m.created_at >= now() - interval ${messageKeep}
       ORDER BY coalesce(m.sent_at, m.updated_at) DESC LIMIT ${limit})
      UNION ALL
      (SELECT e.created_at, 'event', NULL, NULL, 'ignored', e.ignored_reason, NULL, NULL,
              NULL, NULL, NULL
       FROM app.instagram_webhook_events e
       WHERE e.organization_id = ${organizationId}
         AND ${eventTarget}
         AND e.ignored_reason IS NOT NULL
         AND e.created_at >= now() - interval ${eventKeep}
       ORDER BY e.created_at DESC LIMIT ${limit})
      UNION ALL
      (SELECT l.created_at, 'comment_log', a.public_id, l.automation_name, 'ignored', l.ignored_reason,
              NULL, NULL, NULL, NULL, NULL
       FROM app.automation_comment_logs l
       JOIN app.automations a ON a.organization_id = l.organization_id AND a.id = l.automation_id
       WHERE l.organization_id = ${organizationId}
         AND ${logTarget}
         ${automationFilter(sql`l.automation_id`)}
         AND l.overall_status = 'ignored'
         AND l.created_at >= now() - interval ${runKeep}
       ORDER BY l.created_at DESC LIMIT ${limit})
      ORDER BY 1 DESC
      LIMIT ${limit}
    `);
    return rowsOf<{
      at: string | Date;
      source: AutomationOutcomeLookupRow['source'];
      automation_public_id: string | null;
      automation_name: string | null;
      outcome: string;
      reason: string | null;
      run_public_id: string | null;
      message_type: string | null;
      error_code: number | null;
      error_subcode: number | null;
      verdict: string | null;
    }>(result).map((row) => ({
      at: new Date(row.at),
      source: row.source,
      automationPublicId: row.automation_public_id,
      automationName: row.automation_name,
      outcome: row.outcome,
      reason: row.reason,
      runPublicId: row.run_public_id,
      messageType: row.message_type,
      errorCode: row.error_code === null ? null : Number(row.error_code),
      errorSubcode: row.error_subcode === null ? null : Number(row.error_subcode),
      verdict: row.verdict,
    }));
  }

  /**
   * Rebuilds one account's days `[fromDay, toDay)` — inside one month — from what is still stored
   * (AO8): the account's rows of those days deleted, then the rebuilt ones inserted, both on the
   * caller's handle (one transaction). Answers the rows written. Running it again writes the same
   * rows (a rebuild, never an add on top).
   *
   * @remarks
   * - **Sources:** the account's automations' runs (`triggered`, by `started_at`); their comment logs'
   *   run-ignored reasons (`ignored` — the webhook events name no automation, so their ignores are
   *   not filled); the automation messages that ended (`sent`, `unknown`, `skipped`, `failed`,
   *   `expired`, by `sent_at` else `updated_at`), a failure's reason its newest send attempt's result
   *   group; her message right after an automation's DM (`replied`, the conversation messages, read
   *   from a month before the days). Each day is the organization's. A row whose reason its outcome
   *   does not take, or whose automation is gone, is left out.
   * - **Concurrency:** the insert adds to a row a source commit wrote meanwhile, as the analytics
   *   rebuild does (the same seconds-wide window right after the organization's midnight).
   * - **Failure modes:** a database error propagates — the caller's unit rolls back the month.
   * - **Side effects:** deletes and inserts outcome rows of one account and one month.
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
    const slot = sql.raw(`% ${AUTOMATION_OUTCOME_SLOTS}`);
    const runLookback = sql.raw(`'${AUTOMATION_RUN_PART_DROP_AFTER_DAYS} days'`);
    await this.db().execute(sql`
      DELETE FROM app.automation_outcome_day_counts c
      WHERE c.organization_id = ${organizationId}
        AND c.channel_account_id = ${channelAccountId}
        AND c.day_date >= ${fromDay}::date
        AND c.day_date < ${toDay}::date
    `);
    const result = await this.db().execute(sql`
      WITH bounds AS (
        SELECT o.timezone AS timezone,
               ${fromDay}::date AS from_day,
               ${toDay}::date AS to_day,
               ${fromDay}::date::timestamp AT TIME ZONE o.timezone AS from_at,
               ${toDay}::date::timestamp AT TIME ZONE o.timezone AS to_at
        FROM tenancy.organizations o
        WHERE o.id = ${organizationId}
      ),
      conversation_messages AS (
        SELECT m.sender_type, m.contact_id, m.sent_at,
               lag(m.sender_type) OVER (PARTITION BY m.instagram_conversation_id ORDER BY m.sent_at, m.id) AS previous_sender_type,
               lag(m.automation_id) OVER (PARTITION BY m.instagram_conversation_id ORDER BY m.sent_at, m.id) AS previous_automation_id
        FROM app.instagram_conversation_messages m, bounds b
        WHERE m.organization_id = ${organizationId}
          AND m.channel_account_id = ${channelAccountId}
          AND m.kind NOT IN (${uncountedMessageKindsSql()})
          AND m.sent_at >= b.from_at - interval '1 month'
          AND m.sent_at < b.to_at
      ),
      events AS (
        SELECT (r.started_at AT TIME ZONE b.timezone)::date AS day_date, r.automation_id,
               'triggered'::varchar AS outcome, ''::varchar AS reason, r.contact_id ${slot} AS slot
        FROM app.automation_runs r
        JOIN app.automations a ON a.organization_id = r.organization_id AND a.id = r.automation_id,
        bounds b
        WHERE r.organization_id = ${organizationId}
          AND a.channel_account_id = ${channelAccountId}
          AND r.started_at >= b.from_at AND r.started_at < b.to_at
        UNION ALL
        SELECT (l.created_at AT TIME ZONE b.timezone)::date, l.automation_id, 'ignored', l.ignored_reason,
               l.contact_id ${slot}
        FROM app.automation_comment_logs l
        JOIN app.automations a ON a.organization_id = l.organization_id AND a.id = l.automation_id,
        bounds b
        WHERE l.organization_id = ${organizationId}
          AND a.channel_account_id = ${channelAccountId}
          AND l.overall_status = 'ignored'
          AND l.ignored_reason IS NOT NULL
          AND l.created_at >= b.from_at AND l.created_at < b.to_at
        UNION ALL
        SELECT (coalesce(m.sent_at, m.updated_at) AT TIME ZONE b.timezone)::date, m.automation_id, m.status,
               CASE
                 WHEN m.status IN ('skipped', 'expired') THEN coalesce(m.reason, '')
                 WHEN m.status = 'failed' THEN coalesce((
                   SELECT a.result_group FROM app.instagram_send_attempts a
                   WHERE a.organization_id = m.organization_id AND a.instagram_message_id = m.id
                     AND a.result_group IS NOT NULL
                   ORDER BY a.started_at DESC LIMIT 1), '')
                 ELSE ''
               END,
               m.contact_id ${slot}
        FROM app.instagram_outgoing_messages m, bounds b
        WHERE m.organization_id = ${organizationId}
          AND m.channel_account_id = ${channelAccountId}
          AND m.automation_id IS NOT NULL
          AND m.status IN ('sent', 'unknown', 'skipped', 'failed', 'expired')
          AND m.created_at > b.from_at - interval ${runLookback}
          AND coalesce(m.sent_at, m.updated_at) >= b.from_at
          AND coalesce(m.sent_at, m.updated_at) < b.to_at
        UNION ALL
        SELECT (m.sent_at AT TIME ZONE b.timezone)::date, m.previous_automation_id, 'replied', '',
               m.contact_id ${slot}
        FROM conversation_messages m, bounds b
        WHERE m.sender_type = 'contact'
          AND m.previous_sender_type = 'automation'
          AND m.previous_automation_id IS NOT NULL
          AND m.sent_at >= b.from_at
      ),
      days AS (
        SELECT ev.day_date, ev.automation_id, ev.outcome, ev.reason, ev.slot, count(*)::int AS count
        FROM events ev
        JOIN app.automations a ON a.organization_id = ${organizationId} AND a.id = ev.automation_id,
        bounds b
        WHERE ev.day_date >= b.from_day AND ev.day_date < b.to_day
          AND (${automationOutcomeReasonCheck({ outcomeColumn: sql`ev.outcome`, reasonColumn: sql`ev.reason` })})
        GROUP BY ev.day_date, ev.automation_id, ev.outcome, ev.reason, ev.slot
      ),
      written AS (
        INSERT INTO app.automation_outcome_day_counts AS c
          (organization_id, channel_account_id, automation_id, day_date, outcome, reason, slot, count)
        SELECT ${organizationId}::bigint, ${channelAccountId}::bigint, d.automation_id, d.day_date,
               d.outcome, d.reason, d.slot, d.count
        FROM days d
        ON CONFLICT ON CONSTRAINT automation_outcome_day_counts_pkey
        DO UPDATE SET count = c.count + excluded.count, updated_at = now()
        RETURNING 1
      )
      SELECT count(*)::int AS written_count FROM written
    `);
    const [row] = rowsOf<{ written_count: number }>(result);
    return Number(row?.written_count ?? 0);
  }

  /**
   * The comment logs a trace reads (feat-never-silent routes-final § 1, TR2–TR5): one comment's, or
   * one contact's, newest first, within the runs' keep time, each with its automation, run, opening
   * message (status, reason, its last attempt's result group and Meta codes) and her last DM. A
   * contact's read leaves out `comment_already_answered` logs (each comment once); `limit` caps it.
   */
  async listTraceLogs({
    organizationId,
    target,
    limit,
  }: {
    organizationId: number;
    target:
      | { kind: 'comment'; instagramCommentId: string }
      | { kind: 'contact'; contactId: number; automationId?: number | undefined };
    limit: number;
  }): Promise<AutomationTraceLogRow[]> {
    const runKeep = sql.raw(`'${AUTOMATION_RUN_KEEP_DAYS} days'`);
    const where = traceLogTargetSql(target);
    const result = await this.db().execute(sql`
      SELECT l.created_at, l.instagram_comment_id, l.instagram_media_id,
             l.comment_occurred_at, l.overall_status, l.ignored_reason, a.public_id AS automation_public_id,
             l.automation_name, r.public_id AS run_public_id, l.public_reply_status,
             l.public_reply_skip_reason, l.public_reply_at, l.opening_dm_status, l.opening_dm_at,
             m.status AS message_status, m.reason AS message_reason, sa.result_group, sa.error_code,
             sa.error_subcode, ca.last_direct_message_received_at
      FROM app.automation_comment_logs l
      LEFT JOIN app.automations a ON a.organization_id = l.organization_id AND a.id = l.automation_id
      LEFT JOIN app.automation_runs r ON r.organization_id = l.organization_id
        AND r.id = l.automation_run_id AND r.started_at = l.automation_run_started_at
      LEFT JOIN LATERAL (
        SELECT om.id, om.status, om.reason, om.created_at FROM app.instagram_outgoing_messages om
        WHERE om.organization_id = l.organization_id AND om.automation_run_id = l.automation_run_id
          AND om.automation_run_started_at = l.automation_run_started_at
          AND om.message_type = 'opening_message'
        ORDER BY om.created_at, om.id LIMIT 1
      ) m ON TRUE
      LEFT JOIN LATERAL (
        SELECT att.result_group, att.error_code, att.error_subcode FROM app.instagram_send_attempts att
        WHERE att.organization_id = l.organization_id AND att.instagram_message_id = m.id
          AND att.started_at >= m.created_at
        ORDER BY att.started_at DESC LIMIT 1
      ) sa ON TRUE
      LEFT JOIN app.contact_activities ca ON ca.organization_id = l.organization_id
        AND ca.contact_id = l.contact_id
      WHERE l.organization_id = ${organizationId}
        AND (${where})
        AND l.created_at >= now() - interval ${runKeep}
      ORDER BY l.created_at DESC, l.id DESC
      LIMIT ${limit}
    `);
    return rowsOf<Record<string, unknown>>(result).map((row) => ({
      createdAt: new Date(row.created_at as string),
      instagramCommentId: String(row.instagram_comment_id),
      instagramMediaId: String(row.instagram_media_id),
      commentOccurredAt: dateOrNull(row.comment_occurred_at),
      overallStatus: String(row.overall_status),
      ignoredReason: (row.ignored_reason as string | null) ?? null,
      automationPublicId: (row.automation_public_id as string | null) ?? null,
      automationName: (row.automation_name as string | null) ?? null,
      runPublicId: (row.run_public_id as string | null) ?? null,
      publicReplyStatus: String(row.public_reply_status),
      publicReplySkipReason: (row.public_reply_skip_reason as string | null) ?? null,
      publicReplyAt: dateOrNull(row.public_reply_at),
      openingDmStatus: String(row.opening_dm_status),
      openingDmAt: dateOrNull(row.opening_dm_at),
      messageStatus: (row.message_status as string | null) ?? null,
      messageReason: (row.message_reason as string | null) ?? null,
      resultGroup: (row.result_group as string | null) ?? null,
      errorCode: numberOrNull(row.error_code),
      errorSubcode: numberOrNull(row.error_subcode),
      lastDirectMessageReceivedAt: dateOrNull(row.last_direct_message_received_at),
    }));
  }

  /**
   * Her automation messages outside a comment run (TR5): newest first within the messages' keep
   * time, each with how it ended and its last attempt's result group and Meta codes.
   */
  async listTraceMessages({
    organizationId,
    contactId,
    automationId,
    limit,
  }: {
    organizationId: number;
    contactId: number;
    /** One automation's only (route 2's filter). */
    automationId?: number | undefined;
    limit: number;
  }): Promise<AutomationTraceMessageRow[]> {
    const messageKeep = sql.raw(`'${INSTAGRAM_MESSAGE_KEEP_DAYS} days'`);
    const result = await this.db().execute(sql`
      SELECT coalesce(m.sent_at, m.created_at) AS at, a.public_id AS automation_public_id, a.name AS automation_name,
             r.public_id AS run_public_id, m.message_type, m.status, m.reason, sa.result_group,
             sa.error_code, sa.error_subcode
      FROM app.instagram_outgoing_messages m
      JOIN app.automation_runs r ON r.organization_id = m.organization_id
        AND r.id = m.automation_run_id AND r.started_at = m.automation_run_started_at
      LEFT JOIN app.automations a ON a.organization_id = m.organization_id AND a.id = m.automation_id
      LEFT JOIN LATERAL (
        SELECT att.result_group, att.error_code, att.error_subcode FROM app.instagram_send_attempts att
        WHERE att.organization_id = m.organization_id AND att.instagram_message_id = m.id
          AND att.started_at >= m.created_at
        ORDER BY att.started_at DESC LIMIT 1
      ) sa ON TRUE
      WHERE m.organization_id = ${organizationId}
        AND m.contact_id = ${contactId}
        AND r.trigger_type NOT IN ('comment', 'live_comment', 'ad_comment')
        ${automationId === undefined ? sql`` : sql`AND m.automation_id = ${automationId}`}
        AND m.created_at >= now() - interval ${messageKeep}
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT ${limit}
    `);
    return rowsOf<Record<string, unknown>>(result).map((row) => ({
      at: new Date(row.at as string),
      automationPublicId: (row.automation_public_id as string | null) ?? null,
      automationName: (row.automation_name as string | null) ?? null,
      runPublicId: (row.run_public_id as string | null) ?? null,
      messageType: String(row.message_type),
      status: String(row.status),
      reason: (row.reason as string | null) ?? null,
      resultGroup: (row.result_group as string | null) ?? null,
      errorCode: numberOrNull(row.error_code),
      errorSubcode: numberOrNull(row.error_subcode),
    }));
  }
}

/** {@link AutomationOutcomeRepository} bound to a job's organization handle (the fill, the adds in a worker). */
export function createWorkerAutomationOutcomeRepository(
  databaseHandle: WorkerDatabaseHandle,
): AutomationOutcomeRepository {
  assertWorkerDatabaseContext(['organization']);
  return new AutomationOutcomeRepository(databaseHandle);
}

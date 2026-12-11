import { ORGANIZATION_ACTIVE_CONDITION } from '@/domains/app/app-organization-active.repository.js';
import {
  and,
  asc,
  eq,
  getTableColumns,
  inArray,
  isNull,
  notInArray,
  type SQL,
  sql,
} from 'drizzle-orm';
import {
  type RequestScopedPostgresDatabase,
  assertWorkerDatabaseContext,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  type BatchDeleteResult,
  deleteInBatchesByCondition,
  readOldestOverdueSeconds,
} from '@/infrastructure/database/utils/batch-delete.util.js';
import { countWithCap } from '@/infrastructure/database/utils/capped-count.util.js';
import { databaseUpdatedAtTimestamp } from '@/shared/utils/infrastructure/database-timestamp.util.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { runInsertWithPublicIdentifierRetry } from '@/shared/utils/infrastructure/postgres-error.util.js';
import {
  type CursorTimestampRow,
  cursorTimestampSelection,
} from '@/shared/utils/http/pagination.util.js';
import {
  buildSearchCondition,
  finishKeysetPage,
  resolveKeysetSort,
} from '@/shared/utils/http/list-query.util.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { automations } from '@/domains/app/sub-domains/automation/automation.schema.js';
import { segments } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment.schema.js';
import type { SegmentConditions } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.dto.js';
import {
  BROADCAST_ACTIVE_STATUSES,
  BROADCAST_CANCELLABLE_STATUSES,
  type BroadcastMode,
  type BroadcastStatus,
} from './broadcast.constants.js';
import type { BroadcastMessages } from './broadcast.dto.js';
import { broadcasts } from './broadcast.schema.js';
import type { BroadcastRepositoryListQuery } from './broadcast.types.js';

/** `updated_at` for every change of a broadcast — never before the row's `created_at`. */
const broadcastUpdatedAtTimestamp = databaseUpdatedAtTimestamp(broadcasts.created_at);

/** One `app.broadcasts` row as Drizzle reads it. */
export type BroadcastRow = typeof broadcasts.$inferSelect;

/** A broadcast with the public ids of its account, segment and button automation. */
export type BroadcastViewRow = BroadcastRow & {
  channel_account_public_id: string;
  segment_public_id: string | null;
  start_automation_public_id: string | null;
};

/** A list row: the view row and the cursor timestamp. */
export type BroadcastListRow = BroadcastViewRow & CursorTimestampRow;

/** One page of route 70 as the repository returns it. */
export interface BroadcastListPage {
  items: BroadcastListRow[];
  total: number | null;
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
}

/** One broadcast a duty read found (WC-28, WC-29), with the public ids its jobs and notice name. */
export interface BroadcastDutyRow {
  broadcast_id: number;
  organization_id: number;
  organization_public_id: string;
  broadcast_public_id: string;
  channel_account_public_id: string;
  status: BroadcastStatus;
  cancel_reason: string | null;
  /** The channel whose sending port cancels its messages. */
  channel: string;
  /** False when its organization is suspended, archived or being erased (K12, R12). */
  organization_is_active: boolean;
}

/** The rows of a raw `execute` — postgres-js answers an array, node-postgres `{ rows }`. */
function dutyRowsOf<Row>(result: unknown): Row[] {
  return (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as Row[];
}

/**
 * Whether a `sending` broadcast's audience build has finished — the end duty's mark (7.A.10):
 * `app.broadcasts.audience_built_at`, set in the commit of the build's last piece (ROUTE row R46),
 * so the end duty never ends a broadcast whose audience is still being built (P319).
 */
const BROADCAST_AUDIENCE_BUILT_CONDITION = sql`b.audience_built_at IS NOT NULL`;

/**
 * Nobody waits on a broadcast (fix-broadcast-done-follow-ups B-D1, B-09): no recipient `waiting`
 * and no message of it `waiting` or `sending` — messages 2–3 wait as outgoing messages after her
 * recipient left `waiting` with message 1, so the recipients alone would end it too early. An
 * `unknown` message does not hold it (B-D2). One condition for the end list and the guarded end, so
 * they never disagree; `idx_instagram_outgoing_messages_broadcast` serves the message read.
 */
function nobodyWaitsCondition({
  organizationId,
  broadcastId,
}: {
  /** The broadcast row's `organization_id` column in the caller's statement. */
  organizationId: SQL;
  /** The broadcast row's `id` column in the caller's statement. */
  broadcastId: SQL;
}): SQL {
  return sql`NOT EXISTS (
      SELECT 1 FROM app.broadcast_recipients r
      WHERE r.organization_id = ${organizationId} AND r.broadcast_id = ${broadcastId}
        AND r.status = 'waiting')
    AND NOT EXISTS (
      SELECT 1 FROM app.instagram_outgoing_messages m
      WHERE m.organization_id = ${organizationId} AND m.broadcast_id = ${broadcastId}
        AND m.status IN ('waiting', 'sending'))`;
}

/** The duties' reads across organizations (`app.global_retention_cleanup` arm). */
const BROADCAST_DUTY_COLUMNS = sql`
  b.id AS broadcast_id, b.organization_id, o.public_id AS organization_public_id,
  b.public_id AS broadcast_public_id, a.public_id AS channel_account_public_id, b.status,
  b.cancel_reason, b.channel, ${ORGANIZATION_ACTIVE_CONDITION} AS organization_is_active`;
const BROADCAST_DUTY_JOINS = sql`
  JOIN tenancy.organizations o ON o.id = b.organization_id
  JOIN app.channel_accounts a ON a.organization_id = b.organization_id AND a.id = b.channel_account_id`;

/** The two keys every single-broadcast statement names. */
export interface BroadcastKey {
  organizationId: number;
  broadcastId: number;
}

/** The draft fields routes 71 and 73 write (BC8; feat-audience BC1 — `skip_in_automation`). */
export interface BroadcastDraftValues {
  name?: string;
  segment_id?: number | null;
  conditions?: SegmentConditions | null;
  messages?: BroadcastMessages;
  start_automation_id?: number | null;
  /** Left out on an insert → the column default `true`. */
  skip_in_automation?: boolean;
}

/** What route 75's send writes on the draft (BC10). */
export interface BroadcastSendValues {
  status: BroadcastStatus;
  mode: BroadcastMode;
  /** The copy of the audience — a segment's conditions, or the one-off ones. */
  conditions: SegmentConditions;
  scheduledAt: Date | null;
  endsAt: Date | null;
  /** Set for `now` and `when_chat_opens`; the start duty sets it for `scheduled` (R47). */
  isStarted: boolean;
}

/** The live-broadcast guard every read and write carries (BC4). */
const LIVE_BROADCAST = isNull(broadcasts.deleted_at);

/** The public ids every read returns, as scalar sub-selects (so `FOR UPDATE` locks the broadcast only). */
const BROADCAST_VIEW_COLUMNS = {
  ...getTableColumns(broadcasts),
  channel_account_public_id: sql<string>`(
    SELECT ${channel_accounts.public_id} FROM ${channel_accounts}
    WHERE ${channel_accounts.organization_id} = ${broadcasts.organization_id}
      AND ${channel_accounts.id} = ${broadcasts.channel_account_id}
  )`,
  segment_public_id: sql<string | null>`(
    SELECT ${segments.public_id} FROM ${segments}
    WHERE ${segments.organization_id} = ${broadcasts.organization_id}
      AND ${segments.id} = ${broadcasts.segment_id}
  )`,
  start_automation_public_id: sql<string | null>`(
    SELECT ${automations.public_id} FROM ${automations}
    WHERE ${automations.organization_id} = ${broadcasts.organization_id}
      AND ${automations.id} = ${broadcasts.start_automation_id}
  )`,
};

/** The single live broadcast `key` names. */
function liveBroadcastWhere({ organizationId, broadcastId }: BroadcastKey): SQL | undefined {
  return and(
    eq(broadcasts.organization_id, organizationId),
    eq(broadcasts.id, broadcastId),
    LIVE_BROADCAST,
  );
}

/**
 * Drizzle access to `app.broadcasts` (feat-instagram-dm-sending routes-final § 7.A — routes 70–76):
 * the list, the reads, the draft writes and each status move as one guarded statement (BC9).
 *
 * @remarks
 * - **Algorithm:** every statement names `organization_id`, and a single-broadcast statement its
 *   internal `id` too, so tenant isolation does not rest on RLS alone; every read and write carries
 *   `deleted_at IS NULL` (BC4). Each transition is one `UPDATE … WHERE status IN (<from>)` — a row
 *   that left its status meanwhile is not touched (`null` / `false`). The list keysets on
 *   `(created_at, id)` or `(name, id)` through `finishKeysetPage`.
 * - **Failure modes:** none of its own; a CHECK violation would be a service bug.
 * - **Side effects:** writes `app.broadcasts` only; reads `app.channel_accounts`, `app.segments` and
 *   `app.automations` for their public ids and the button's live automation — join-only uses inside
 *   the app domain.
 * - **Notes:** HTTP paths run inside the caller's `withAppDatabaseContext`.
 */
export class BroadcastRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /** One page of one account's live broadcasts (route 70), with the capped total on the first page. */
  async list({
    organizationId,
    query,
  }: {
    organizationId: number;
    query: BroadcastRepositoryListQuery;
  }): Promise<BroadcastListPage> {
    const where = and(
      eq(broadcasts.organization_id, organizationId),
      eq(broadcasts.channel_account_id, query.channelAccountId),
      LIVE_BROADCAST,
      query.statuses.length === 0 ? undefined : inArray(broadcasts.status, [...query.statuses]),
      query.mode === undefined ? undefined : eq(broadcasts.mode, query.mode),
      buildSearchCondition({ columns: [broadcasts.name], q: query.q }),
    );
    const { orderBy, cursorCondition, sortValueFor, filterFingerprint } =
      resolveKeysetSort<BroadcastListRow>({
        columns: {
          created_at: { column: broadcasts.created_at, kind: 'created_at' },
          name: { column: broadcasts.name, kind: 'text', getSortValue: (row) => row.name },
        },
        idColumn: broadcasts.id,
        defaultSort: 'created_at',
        sort: query.sort,
        order: query.order,
        q: query.q,
        filters: {
          channel_account_id: query.channelAccountId,
          status: query.statuses.join(','),
          mode: query.mode ?? null,
        },
        after: query.after,
      });
    const rows = (await this.db()
      .select({
        ...BROADCAST_VIEW_COLUMNS,
        cursor_created_at: cursorTimestampSelection(broadcasts.created_at),
      })
      .from(broadcasts)
      .where(and(where, cursorCondition))
      .orderBy(...orderBy)
      .limit(query.limit + 1)) as BroadcastListRow[];
    const page = finishKeysetPage({
      rows,
      args: { limit: query.limit, sortValueFor, filterFingerprint },
    });
    const total =
      query.after === undefined
        ? await countWithCap({ database: this.db(), table: broadcasts, where })
        : null;
    return { ...page, total };
  }

  /**
   * The organization's live broadcast with this public id (routes 72–76); `null` when absent,
   * deleted or another organization's. `lock` takes `FOR UPDATE` (every write).
   */
  async findLiveByPublicId({
    organizationId,
    broadcastPublicId,
    lock = false,
  }: {
    organizationId: number;
    broadcastPublicId: string;
    lock?: boolean;
  }): Promise<BroadcastViewRow | null> {
    const query = this.db()
      .select(BROADCAST_VIEW_COLUMNS)
      .from(broadcasts)
      .where(
        and(
          eq(broadcasts.organization_id, organizationId),
          eq(broadcasts.public_id, broadcastPublicId),
          LIVE_BROADCAST,
        ),
      )
      .limit(1);
    const rows = lock ? await query.for('update') : await query;
    return rows[0] ?? null;
  }

  /** The live broadcast `key` names, with its public ids (after a write). */
  async findLiveView(key: BroadcastKey): Promise<BroadcastViewRow | null> {
    const rows = await this.db()
      .select(BROADCAST_VIEW_COLUMNS)
      .from(broadcasts)
      .where(liveBroadcastWhere(key))
      .limit(1);
    return rows[0] ?? null;
  }

  /**
   * The internal id of a live automation of this account (`status = 'live'`, not deleted) — the
   * button's automation (BC8); `null` otherwise.
   */
  async findLiveAccountAutomationId({
    organizationId,
    channelAccountId,
    automationPublicId,
  }: {
    organizationId: number;
    channelAccountId: number;
    automationPublicId: string;
  }): Promise<number | null> {
    const rows = await this.db()
      .select({ id: automations.id })
      .from(automations)
      .where(
        and(
          eq(automations.organization_id, organizationId),
          eq(automations.channel_account_id, channelAccountId),
          eq(automations.public_id, automationPublicId),
          eq(automations.status, 'live'),
          isNull(automations.deleted_at),
        ),
      )
      .limit(1);
    return rows[0]?.id ?? null;
  }

  /** Saves a new draft (route 71); `skip_in_automation` left out takes the column default `true`. */
  async insert({
    organizationId,
    channelAccount,
    name,
    values,
    createdByUserId,
  }: {
    organizationId: number;
    channelAccount: { id: number; channel: string };
    name: string;
    values: BroadcastDraftValues;
    createdByUserId: number | null;
  }): Promise<BroadcastRow> {
    const rows = await runInsertWithPublicIdentifierRetry({
      insert: () =>
        this.db()
          .insert(broadcasts)
          .values({
            public_id: generatePublicId('broadcast'),
            organization_id: organizationId,
            channel_account_id: channelAccount.id,
            channel: channelAccount.channel,
            name,
            segment_id: values.segment_id ?? null,
            conditions: values.conditions ?? null,
            messages: values.messages ?? [],
            start_automation_id: values.start_automation_id ?? null,
            ...(values.skip_in_automation === undefined
              ? {}
              : { skip_in_automation: values.skip_in_automation }),
            created_by_user_id: createdByUserId,
            updated_by_user_id: createdByUserId,
          })
          .returning(),
    });
    const row = rows[0];
    if (row === undefined) throw new Error('broadcast insert returned no row');
    return row;
  }

  /** Writes a live draft's fields (route 73, BC8); `false` when it left `draft` or was deleted. */
  async updateDraft({
    organizationId,
    broadcastId,
    values,
    updatedByUserId,
  }: BroadcastKey & {
    values: BroadcastDraftValues;
    updatedByUserId: number | null;
  }): Promise<boolean> {
    const rows = await this.db()
      .update(broadcasts)
      .set({
        ...values,
        updated_by_user_id: updatedByUserId,
        updated_at: broadcastUpdatedAtTimestamp,
      })
      .where(
        and(liveBroadcastWhere({ organizationId, broadcastId }), eq(broadcasts.status, 'draft')),
      )
      .returning({ id: broadcasts.id });
    return rows.length > 0;
  }

  /**
   * Sends a live draft (route 75, BC10): its status and mode, the times, the copy of its audience;
   * `false` when it left `draft` or was deleted.
   */
  async markSent({
    organizationId,
    broadcastId,
    values,
    updatedByUserId,
  }: BroadcastKey & {
    values: BroadcastSendValues;
    updatedByUserId: number | null;
  }): Promise<boolean> {
    const rows = await this.db()
      .update(broadcasts)
      .set({
        status: values.status,
        mode: values.mode,
        conditions: values.conditions,
        scheduled_at: values.scheduledAt,
        ends_at: values.endsAt,
        started_at: values.isStarted ? sql`now()` : null,
        updated_by_user_id: updatedByUserId,
        updated_at: broadcastUpdatedAtTimestamp,
      })
      .where(
        and(liveBroadcastWhere({ organizationId, broadcastId }), eq(broadcasts.status, 'draft')),
      )
      .returning({ id: broadcasts.id });
    return rows.length > 0;
  }

  /**
   * Cancels a live broadcast by its owner (route 76, BC11) from `draft`, `scheduled`, `sending` or
   * `waiting_for_chats`; `false` when it is `done`, `cancelled` or deleted.
   */
  async cancelByOwner({
    organizationId,
    broadcastId,
    updatedByUserId,
  }: BroadcastKey & { updatedByUserId: number | null }): Promise<boolean> {
    const rows = await this.db()
      .update(broadcasts)
      .set({
        status: 'cancelled',
        cancelled_at: sql`now()`,
        cancel_reason: 'owner',
        updated_by_user_id: updatedByUserId,
        updated_at: broadcastUpdatedAtTimestamp,
      })
      .where(
        and(
          liveBroadcastWhere({ organizationId, broadcastId }),
          inArray(broadcasts.status, [...BROADCAST_CANCELLABLE_STATUSES]),
        ),
      )
      .returning({ id: broadcasts.id });
    return rows.length > 0;
  }

  /**
   * Cancels the organization's live `scheduled` and `waiting_for_chats` broadcasts because a move
   * down turned the plan's `broadcasts` switch off (BC9, WC-38, AC-9.11) — `cancel_reason`
   * `plan_feature_off`; drafts stay. Returns how many it cancelled.
   */
  async cancelForPlanFeatureOff(organizationId: number): Promise<number> {
    const rows = await this.db()
      .update(broadcasts)
      .set({
        status: 'cancelled',
        cancelled_at: sql`now()`,
        cancel_reason: 'plan_feature_off',
        updated_at: broadcastUpdatedAtTimestamp,
      })
      .where(
        and(
          eq(broadcasts.organization_id, organizationId),
          LIVE_BROADCAST,
          inArray(broadcasts.status, ['scheduled', 'waiting_for_chats']),
        ),
      )
      .returning({ id: broadcasts.id });
    return rows.length;
  }

  /**
   * Soft-deletes a live broadcast that is not active (route 74, BC4, BC11); `false` when it is
   * `scheduled`, `sending`, `waiting_for_chats` or already deleted.
   */
  async softDelete({
    organizationId,
    broadcastId,
    updatedByUserId,
  }: BroadcastKey & { updatedByUserId: number | null }): Promise<boolean> {
    const rows = await this.db()
      .update(broadcasts)
      .set({
        deleted_at: sql`now()`,
        updated_by_user_id: updatedByUserId,
        updated_at: broadcastUpdatedAtTimestamp,
      })
      .where(
        and(
          liveBroadcastWhere({ organizationId, broadcastId }),
          notInArray(broadcasts.status, [...BROADCAST_ACTIVE_STATUSES]),
        ),
      )
      .returning({ id: broadcasts.id });
    return rows.length > 0;
  }

  /**
   * Sets `matched` of a live "when her chat opens" broadcast to the background count (BC10, WC-39 —
   * ROUTE row R46), only while it still waits for chats. Answers whether it changed.
   */
  async setWaitingMatched({
    organizationId,
    broadcastId,
    matched,
  }: {
    organizationId: number;
    broadcastId: number;
    matched: number;
  }): Promise<boolean> {
    const rows = await this.db()
      .update(broadcasts)
      .set({ matched })
      .where(
        and(
          eq(broadcasts.organization_id, organizationId),
          eq(broadcasts.id, broadcastId),
          eq(broadcasts.status, 'waiting_for_chats'),
          LIVE_BROADCAST,
        ),
      )
      .returning({ id: broadcasts.id });
    return rows.length > 0;
  }

  /**
   * Scheduled broadcasts whose time came (WC-28, `idx_broadcasts_scheduled_at`), live and of a live
   * organization, keyset by id — read across organizations on a retention handle.
   */
  async listDueScheduled({
    now,
    afterBroadcastId,
    limit,
  }: {
    now: Date;
    afterBroadcastId: number;
    limit: number;
  }): Promise<BroadcastDutyRow[]> {
    return dutyRowsOf<BroadcastDutyRow>(
      await this.db().execute(sql`
        SELECT ${BROADCAST_DUTY_COLUMNS}
        FROM app.broadcasts b ${BROADCAST_DUTY_JOINS}
        WHERE b.status = 'scheduled' AND b.scheduled_at <= ${now.toISOString()}::timestamptz
          AND b.deleted_at IS NULL AND o.deleted_at IS NULL AND b.id > ${afterBroadcastId}
        ORDER BY b.id
        LIMIT ${limit}`),
    );
  }

  /**
   * Broadcasts the end duty has work on (WC-29): a cancelled one still holding a waiting recipient
   * or message; a "when her chat opens" one past its end with nobody waiting; a sending one whose
   * audience is built with nobody waiting — no recipient waiting and no message waiting or sending
   * (`nobodyWaitsCondition`, B-09); with `includeInactiveOrganizations` (R12, BC5) a
   * scheduled, sending or waiting one of an organization no longer active — keyset by id, on a
   * retention handle.
   */
  async listToEnd({
    now,
    afterBroadcastId,
    limit,
    includeInactiveOrganizations = false,
  }: {
    now: Date;
    afterBroadcastId: number;
    limit: number;
    /** Also the active broadcasts of an organization no longer active (R12, BC5, K12). */
    includeInactiveOrganizations?: boolean;
  }): Promise<BroadcastDutyRow[]> {
    const inactiveOrganizations = includeInactiveOrganizations
      ? sql`OR (b.status IN ('scheduled', 'sending', 'waiting_for_chats') AND b.deleted_at IS NULL
          AND o.deleted_at IS NULL AND NOT ${ORGANIZATION_ACTIVE_CONDITION})`
      : sql``;
    const nobodyWaits = nobodyWaitsCondition({
      organizationId: sql`b.organization_id`,
      broadcastId: sql`b.id`,
    });
    return dutyRowsOf<BroadcastDutyRow>(
      await this.db().execute(sql`
        SELECT ${BROADCAST_DUTY_COLUMNS}
        FROM app.broadcasts b ${BROADCAST_DUTY_JOINS}
        WHERE b.id > ${afterBroadcastId} AND (
          (b.status = 'cancelled' AND (
            EXISTS (SELECT 1 FROM app.broadcast_recipients r
              WHERE r.organization_id = b.organization_id AND r.broadcast_id = b.id
                AND r.status = 'waiting')
            OR EXISTS (SELECT 1 FROM app.instagram_outgoing_messages m
              WHERE m.organization_id = b.organization_id AND m.broadcast_id = b.id
                AND m.status = 'waiting')))
          OR (b.status = 'waiting_for_chats' AND b.ends_at <= ${now.toISOString()}::timestamptz
            AND ${nobodyWaits})
          OR (b.status = 'sending' AND ${BROADCAST_AUDIENCE_BUILT_CONDITION} AND ${nobodyWaits})
          ${inactiveOrganizations})
        ORDER BY b.id
        LIMIT ${limit}`),
    );
  }

  /**
   * The duties' cancel of an organization no longer active (fix-dm-engine-hardening R12, BC5, K12):
   * a live `scheduled`, `sending` or `waiting_for_chats` broadcast becomes `cancelled` ·
   * `organization_off`; the end duty then settles its waiting recipients and messages. `false`
   * when it moved meanwhile.
   */
  async cancelForOrganizationOff({ organizationId, broadcastId }: BroadcastKey): Promise<boolean> {
    const rows = await this.db()
      .update(broadcasts)
      .set({
        status: 'cancelled',
        cancelled_at: sql`now()`,
        cancel_reason: 'organization_off',
        updated_at: broadcastUpdatedAtTimestamp,
      })
      .where(
        and(
          liveBroadcastWhere({ organizationId, broadcastId }),
          inArray(broadcasts.status, ['scheduled', 'sending', 'waiting_for_chats']),
        ),
      )
      .returning({ id: broadcasts.id });
    return rows.length > 0;
  }

  /**
   * Cancels a live active broadcast whose audience can no longer be built: its conditions name an
   * automation that no longer resolves (`automation_gone`, fix-broadcast-missing-automation B-08) or
   * no longer read (`audience_invalid`, feat-audience BC5). `scheduled`, `sending` or
   * `waiting_for_chats` becomes `cancelled` with that reason; the end duty then settles what already
   * waits. Answers what its notice names (the organization's public id, its own, its name and who
   * made it), or `null` when it moved meanwhile — so only the call that cancelled it tells anyone.
   */
  async cancelForAudienceProblem({
    organizationId,
    broadcastId,
    reason,
  }: BroadcastKey & { reason: 'automation_gone' | 'audience_invalid' }): Promise<{
    organizationPublicId: string;
    broadcastPublicId: string;
    name: string;
    createdByUserId: number | null;
  } | null> {
    const rows = await this.db()
      .update(broadcasts)
      .set({
        status: 'cancelled',
        cancelled_at: sql`now()`,
        cancel_reason: reason,
        updated_at: broadcastUpdatedAtTimestamp,
      })
      .where(
        and(
          liveBroadcastWhere({ organizationId, broadcastId }),
          inArray(broadcasts.status, [...BROADCAST_ACTIVE_STATUSES]),
        ),
      )
      .returning({
        organizationPublicId: sql<string>`(
          SELECT o.public_id FROM tenancy.organizations o WHERE o.id = ${broadcasts.organization_id}
        )`,
        broadcastPublicId: broadcasts.public_id,
        name: broadcasts.name,
        createdByUserId: broadcasts.created_by_user_id,
      });
    return rows[0] ?? null;
  }

  /**
   * `sending` broadcasts whose audience build stalled (fix-dm-engine-hardening R12, BC1, WC-11;
   * `idx_broadcasts_audience_resume`): no "built" mark, and the last piece — or the start, before
   * any — older than `resumeAfterSeconds` on the database clock (K13); live, of an organization not
   * soft-deleted, keyset by id, read across organizations on a retention handle. Each row carries
   * the committed cursor and whether its organization is active (K12). `isFirstPieceOnly`
   * (fix-instagram-automation-test-run SN5, `RESUME_SWEEPS_ENABLED` off — no piece commits a
   * cursor then): only those whose audience was never started — no piece committed and no
   * recipient yet (a first piece that ran made recipients, or found none and set the mark).
   */
  async listAudienceToResume({
    resumeAfterSeconds,
    afterBroadcastId,
    limit,
    isFirstPieceOnly = false,
  }: {
    resumeAfterSeconds: number;
    afterBroadcastId: number;
    limit: number;
    isFirstPieceOnly?: boolean | undefined;
  }): Promise<(BroadcastDutyRow & { audience_cursor: string | null })[]> {
    const neverStarted = isFirstPieceOnly
      ? sql`AND b.audience_piece_at IS NULL AND NOT EXISTS (
          SELECT 1 FROM app.broadcast_recipients r
          WHERE r.organization_id = b.organization_id AND r.broadcast_id = b.id)`
      : sql``;
    return dutyRowsOf<BroadcastDutyRow & { audience_cursor: string | null }>(
      await this.db().execute(sql`
        SELECT ${BROADCAST_DUTY_COLUMNS}, b.audience_cursor
        FROM app.broadcasts b ${BROADCAST_DUTY_JOINS}
        WHERE b.status = 'sending' AND b.audience_built_at IS NULL
          AND COALESCE(b.audience_piece_at, b.started_at)
            < now() - make_interval(secs => ${resumeAfterSeconds})
          ${neverStarted}
          AND b.deleted_at IS NULL AND o.deleted_at IS NULL AND b.id > ${afterBroadcastId}
        ORDER BY b.id
        LIMIT ${limit}`),
    );
  }

  /**
   * The start duty's move (WC-28): a live `scheduled` broadcast whose time came becomes `sending`
   * with `started_at`. `false` when it moved meanwhile (a cancel, an earlier run).
   */
  async startScheduled({
    organizationId,
    broadcastId,
    now,
  }: BroadcastKey & { now: Date }): Promise<boolean> {
    const rows = await this.db()
      .update(broadcasts)
      .set({ status: 'sending', started_at: sql`now()`, updated_at: broadcastUpdatedAtTimestamp })
      .where(
        and(
          liveBroadcastWhere({ organizationId, broadcastId }),
          eq(broadcasts.status, 'scheduled'),
          sql`${broadcasts.scheduled_at} <= ${now.toISOString()}::timestamptz`,
        ),
      )
      .returning({ id: broadcasts.id });
    return rows.length > 0;
  }

  /**
   * The end duty's `done` (WC-29): a `sending` or `waiting_for_chats` broadcast with nobody waiting
   * — no recipient waiting and no message of it waiting or sending (`nobodyWaitsCondition`, B-09) —
   * gets `finished_at`. Answers the row's name, numbers and creator, or `null` when it moved.
   *
   * @remarks
   * Notes: `lockFirst` (fix-dm-engine-hardening R12, BC2) takes the row `FOR UPDATE` in a statement
   * of its own first: it waits for a "chat opened" add holding the row `FOR SHARE`, and the update
   * then reads the waiting recipients that add committed (READ COMMITTED takes a new snapshot per
   * statement) — so a broadcast never ends while someone is being added.
   */
  async markDone({
    organizationId,
    broadcastId,
    lockFirst = false,
  }: BroadcastKey & { lockFirst?: boolean }): Promise<Pick<
    BroadcastRow,
    'public_id' | 'name' | 'sent' | 'skipped' | 'replies' | 'created_by_user_id'
  > | null> {
    if (lockFirst) {
      await this.db()
        .select({ id: broadcasts.id })
        .from(broadcasts)
        .where(and(eq(broadcasts.organization_id, organizationId), eq(broadcasts.id, broadcastId)))
        .for('update');
    }
    const [row] = await this.db()
      .update(broadcasts)
      .set({ status: 'done', finished_at: sql`now()`, updated_at: broadcastUpdatedAtTimestamp })
      .where(
        and(
          eq(broadcasts.organization_id, organizationId),
          eq(broadcasts.id, broadcastId),
          inArray(broadcasts.status, ['sending', 'waiting_for_chats']),
          nobodyWaitsCondition({
            organizationId: sql`${broadcasts.organization_id}`,
            broadcastId: sql`${broadcasts.id}`,
          }),
        ),
      )
      .returning({
        public_id: broadcasts.public_id,
        name: broadcasts.name,
        sent: broadcasts.sent,
        skipped: broadcasts.skipped,
        replies: broadcasts.replies,
        created_by_user_id: broadcasts.created_by_user_id,
      });
    return row ?? null;
  }

  /**
   * The account's live "when her chat opens" broadcasts still inside their days (BC17 — intake's
   * hook, `idx_broadcasts_account_waiting_for_chats`), with the copy of their audience, oldest first.
   */
  async listWaitingForChats({
    organizationId,
    channelAccountId,
  }: {
    organizationId: number;
    channelAccountId: number;
  }): Promise<Pick<BroadcastRow, 'id' | 'conditions'>[]> {
    return (
      this.db()
        .select({ id: broadcasts.id, conditions: broadcasts.conditions })
        .from(broadcasts)
        .where(
          and(
            eq(broadcasts.organization_id, organizationId),
            eq(broadcasts.channel_account_id, channelAccountId),
            eq(broadcasts.status, 'waiting_for_chats'),
            isNull(broadcasts.deleted_at),
            sql`${broadcasts.ends_at} > now()`,
          ),
        )
        // The oldest first (plan §27.15 rule 5): the one she gets when several match.
        .orderBy(asc(broadcasts.created_at), asc(broadcasts.id))
    );
  }

  /**
   * Empties `segment_id` on the organization's live drafts that use this segment (BC17) — the
   * segment delete's step (route 81), in its transaction. Sent broadcasts keep theirs: their copy
   * of the conditions is what they send.
   */
  async clearDraftSegment({
    organizationId,
    segmentId,
  }: {
    organizationId: number;
    segmentId: number;
  }): Promise<number> {
    const rows = await this.db()
      .update(broadcasts)
      .set({ segment_id: null, updated_at: broadcastUpdatedAtTimestamp })
      .where(
        and(
          eq(broadcasts.organization_id, organizationId),
          eq(broadcasts.segment_id, segmentId),
          eq(broadcasts.status, 'draft'),
          LIVE_BROADCAST,
        ),
      )
      .returning({ id: broadcasts.id });
    return rows.length;
  }

  /**
   * The deleted broadcasts' purge (WC-62, BC4, P75): deletes the broadcasts deleted before
   * `cutoff`, at most `maxBatches` batches in this unit of work (`idx_broadcasts_tombstoned`);
   * their recipients and messages go by cascade. Needs the retention context
   * ({@link createRetentionBroadcastRepository}).
   */
  async deleteTombstonedBefore({
    cutoff,
    maxBatches,
  }: {
    cutoff: Date;
    maxBatches: number;
  }): Promise<BatchDeleteResult> {
    return deleteInBatchesByCondition({
      databaseHandle: this.db(),
      table: broadcasts,
      idColumn: broadcasts.id,
      whereCondition: this.tombstonedBefore(cutoff),
      maxBatches,
      logContext: 'broadcast-tombstone-retention',
      tableLabel: 'app.broadcasts',
    });
  }

  /** Seconds the oldest broadcast deleted before `cutoff` is past it — the purge's gauge (P92). */
  async readTombstonedOverdueSeconds(cutoff: Date): Promise<number> {
    return readOldestOverdueSeconds({
      databaseHandle: this.db(),
      table: broadcasts,
      column: broadcasts.deleted_at,
      cutoff,
      whereCondition: this.tombstonedBefore(cutoff),
    });
  }

  private tombstonedBefore(cutoff: Date): SQL {
    return sql`${broadcasts.deleted_at} IS NOT NULL AND ${broadcasts.deleted_at} < ${cutoff.toISOString()}::timestamptz`;
  }
}

/**
 * {@link BroadcastRepository} bound to a retention handle (`runGlobalRetentionWorkerJob`) — the deleted broadcasts' 90-day purge (WC-62), which only
 * deletes (the policy's sweep arm is in `USING`).
 */
export function createRetentionBroadcastRepository(
  databaseHandle: WorkerDatabaseHandle,
): BroadcastRepository {
  assertWorkerDatabaseContext(['global_retention_cleanup']);
  return new BroadcastRepository(databaseHandle);
}

import {
  and,
  desc,
  eq,
  getTableColumns,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { AutomationRunIgnoredReason } from '@/domains/app/sub-domains/automation/automation-run/automation-run.constants.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  type RequestScopedPostgresDatabase,
  assertWorkerDatabaseContext,
  resolveRepositoryDatabaseHandle,
  setLocalDatabaseConfig,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import { countWithCap } from '@/infrastructure/database/utils/capped-count.util.js';
import { fieldValidationError } from '@/shared/errors/index.js';
import {
  computeListFilterFingerprint,
  finishKeysetPage,
} from '@/shared/utils/http/list-query.util.js';
import {
  buildDescendingCreatedAtIdCursorCondition,
  cursorTimestampSelection,
  parseListCursor,
} from '@/shared/utils/http/pagination.util.js';
import {
  databaseNowTimestamp,
  databaseUpdatedAtTimestamp,
} from '@/shared/utils/infrastructure/database-timestamp.util.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { runInsertWithPublicIdentifierRetry } from '@/shared/utils/infrastructure/postgres-error.util.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { instagram_webhook_events } from './instagram-webhook-event.schema.js';
import {
  INSTAGRAM_WEBHOOK_EVENT_FINAL_SKIP_REASONS,
  INSTAGRAM_WEBHOOK_EVENT_WAITING_STATUSES,
  type InstagramWebhookEventIntakeGroup,
  type InstagramWebhookEventKind,
  type InstagramWebhookEventSkipReason,
} from './instagram-webhook-event.constants.js';
import type { InstagramWebhookEventListFilters } from './instagram-webhook-event.types.js';
import type { ChannelInboundBacklogPort } from '@/domains/app/app.channel-ports.js';
import { INSTAGRAM_WEBHOOK_EVENT_MASKED_PAYLOAD_KEEP_HOURS } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook.constants.js';

/** One `app.instagram_webhook_events` row as Drizzle reads it. */
export type InstagramWebhookEventRow = typeof instagram_webhook_events.$inferSelect;

/**
 * A list row: the event, its channel account's public id (route 62's `channel_account_id`) and its
 * microsecond cursor timestamp.
 */
export type InstagramWebhookEventListRow = InstagramWebhookEventRow & {
  channel_account_public_id: string;
  cursor_created_at: string;
};

/** The account every event write is scoped by: its organization and its channel account. */
export interface InstagramWebhookEventAccountKey {
  /** `tenancy.organizations.id` of the owning organization. */
  organizationId: number;
  /** `app.channel_accounts.id` the events were saved for (feat-instagram-dm-sending § 5.B.3). */
  channelAccountId: number;
}

/**
 * One event as the receiver (4.A) stores it (WH9, WH10): its kind, key and item. A `skipReason`
 * makes the row born `skipped` (final at once); without one it is born `received`.
 */
export interface NewInstagramWebhookEvent {
  /** The delivery entry's `id` — the account's webhook user id; digits only. */
  instagramUserId: string;
  /** The sender (an echo: the recipient), or `null` when the item names nobody else. */
  contactInstagramUserId: string | null;
  eventKind: InstagramWebhookEventKind;
  /** WH9's key, at most 512 characters; its repeat guard is the key table (WH20). */
  eventKey: string;
  /** Set to store the event `skipped` with this reason; `null` stores it `received`. */
  skipReason: InstagramWebhookEventSkipReason | null;
  /** The event item as received (a JSON object) — stored only for a `received` row (WH22). */
  payload: Record<string, unknown>;
  /** Meta's own time: the item's `timestamp`, else the entry's `time`; `null` when neither. */
  occurredAt: Date | null;
}

/**
 * A claimed event (WH12): its account, its internal id and the attempt count the claim set. The
 * attempt count is the claim's token — a mark or release applies only while the row still carries
 * it, so a run whose 5-minute lease ran out (and another run claimed the event again) changes
 * nothing.
 */
export interface InstagramWebhookEventClaimKey extends InstagramWebhookEventAccountKey {
  /** `app.instagram_webhook_events.id`. */
  eventId: number;
  /** `attempt_count` as the claim left it. */
  claimedAttemptCount: number;
}

/**
 * Which waiting event {@link InstagramWebhookEventRepository.claimOldestWaitingEvent} takes:
 * `account_head` — the group's oldest, never skipping ahead (strict order per account, WH11);
 * `conversation_head` — the oldest event that heads its own conversation (account, contact) and no
 * run holds, so a stuck conversation holds back only itself (fix-dm-engine-hardening WH2);
 * `oldest_free` — the oldest row no run holds, `SKIP LOCKED` (comments, S11).
 */
export type InstagramWebhookEventClaimOrder = 'account_head' | 'conversation_head' | 'oldest_free';

/** No older waiting row of `event`'s account and kind group whose contact matches `contactMatch`. */
function noOlderWaitingRow(contactMatch: SQL): SQL {
  return sql`NOT EXISTS (
            SELECT 1
              FROM app.instagram_webhook_events AS older
             WHERE older.organization_id = event.organization_id
               AND older.channel_account_id = event.channel_account_id
               AND ${contactMatch}
               AND older.intake_group = event.intake_group
               AND older.status IN ('received', 'queued')
               AND (older.created_at, older.id) < (event.created_at, event.id))`;
}

/**
 * A waiting event with no older waiting event of the same conversation — the same account and
 * kind group, the same contact (no contact is one conversation of its own) — `event` being the
 * outer row's alias (fix-dm-engine-hardening WH2). Probed through
 * `idx_instagram_webhook_events_waiting_conversation` (account, contact, created_at) — one plain
 * equality or `IS NULL` arm each, so the probe stays an index scan.
 */
const CONVERSATION_HEAD_CONDITION = sql`(CASE WHEN event.contact_instagram_user_id IS NULL
            THEN ${noOlderWaitingRow(sql`older.contact_instagram_user_id IS NULL`)}
            ELSE ${noOlderWaitingRow(sql`older.contact_instagram_user_id = event.contact_instagram_user_id`)}
          END)`;

/** What {@link InstagramWebhookEventRepository.claimOldestWaitingEvent} did to the account's head. */
export type InstagramWebhookEventClaimResult =
  /** The head is claimed: one more attempt, the lease started. */
  | { outcome: 'claimed'; event: InstagramWebhookEventRow }
  /** The head had used every attempt: it is now `failed` (`processing_attempts_exhausted`). */
  | { outcome: 'exhausted'; event: InstagramWebhookEventRow };

/**
 * One channel account the stuck-event pick-up hands back to processing (WH17): the two public ids
 * its processing job carries — never an internal id (queue rule § 3.1, WHC4).
 */
export interface InstagramWebhookStuckAccount {
  /** The account's organization — the job's `organizationPublicId` (K8). */
  organizationPublicId: string;
  /** `cha_…` — the job's `channelAccountPublicId`. */
  channelAccountPublicId: string;
  /** The kind group whose events wait — the intake job to add (WH5). */
  intakeGroup: InstagramWebhookEventIntakeGroup;
}

/**
 * One `failed` event the hourly retry found due (WH17, WH21): its organization and account (public
 * ids, for the jobs) and its row keys (for the write in its own organization's scope).
 */
export interface InstagramWebhookDueFailedEvent {
  organizationPublicId: string;
  channelAccountPublicId: string;
  /** `app.instagram_webhook_events.id`. */
  eventId: number;
  /** The row's `created_at` — its day part's key. */
  createdAt: Date;
}

/** An event the hourly retry sent back to `received`: its id and kind group (the job to add). */
export interface InstagramWebhookRetriedEvent {
  /** `app.instagram_webhook_events.id`. */
  eventId: number;
  intakeGroup: InstagramWebhookEventIntakeGroup;
}

/** The `error_message` of an event whose attempts ran out (WH12, WH14). */
export const INSTAGRAM_WEBHOOK_EVENT_ATTEMPTS_EXHAUSTED_ERROR = 'processing_attempts_exhausted';

/** The longest `error_message` the column holds. */
const ERROR_MESSAGE_MAX_LENGTH = 2000;

/**
 * A done event's masked payload to keep (fix-dm-engine-hardening WH4, D7): `null` (the default)
 * clears the body as before.
 */
interface MaskedPayloadKeep {
  maskedPayload?: Record<string, unknown> | null;
}

/**
 * The body columns of a done event: none, or the masked copy kept until
 * `payload_expires_at` — the expiry a replayed event already carries is kept (WH4).
 */
function donePayloadColumns(maskedPayload: Record<string, unknown> | null) {
  if (maskedPayload === null) return { payload: null, payload_expires_at: null };
  return {
    payload: maskedPayload,
    payload_expires_at: sql`coalesce(${instagram_webhook_events.payload_expires_at}, now() + make_interval(hours => ${INSTAGRAM_WEBHOOK_EVENT_MASKED_PAYLOAD_KEEP_HOURS}))`,
  };
}

/** The sort the list's cursor fingerprint names (route 62 has one order). */
const LIST_SORT = 'received_at';

/**
 * `updated_at` for every change of an event: Postgres `now()`, never before the row's
 * `created_at`. `now()` is the transaction's start time, and a processing transaction that began
 * before the receiver's insert committed still sees the row (READ COMMITTED) — a plain `now()` would
 * then land before `created_at` and break `chk_instagram_webhook_events_updated`.
 */
const eventUpdatedAtTimestamp = databaseUpdatedAtTimestamp(instagram_webhook_events.created_at);

/** A done event whose masked payload's keep time has passed by the database's clock (WC-17). */
function expiredMaskedPayload(): SQL {
  return and(
    inArray(instagram_webhook_events.status, ['processed', 'skipped']),
    sql`${instagram_webhook_events.payload_expires_at} <= now()`,
  ) as SQL;
}

/**
 * An event the operator replay may send back to intake (fix-dm-engine-hardening WH4, owner
 * decision): a `skipped` event still holding its masked payload (`payload_expires_at` ahead) whose
 * skip is not final ({@link INSTAGRAM_WEBHOOK_EVENT_FINAL_SKIP_REASONS} — `erased` and `unsent` stay
 * skipped), or a `failed` one (a failed row always keeps its body, WH22). A `processed` event is
 * never replayed — the run engine's "already handled" check matches only a run's last event key, so
 * a second pass could send a DM twice; its masked payload stays readable through route 62 for the 72 h.
 */
function replayableEvent(): SQL {
  return or(
    and(
      eq(instagram_webhook_events.status, 'skipped'),
      notInArray(instagram_webhook_events.skip_reason, [
        ...INSTAGRAM_WEBHOOK_EVENT_FINAL_SKIP_REASONS,
      ]),
      sql`${instagram_webhook_events.payload_expires_at} > now()`,
    ),
    eq(instagram_webhook_events.status, 'failed'),
  ) as SQL;
}

/** The rows of a raw `execute()` result. */
function rowsOf<T>(result: unknown): T[] {
  return Array.isArray(result) ? (result as T[]) : ((result as { rows?: T[] }).rows ?? []);
}

/** Route 62's filters as SQL, the organization first (RLS plus the repository's own filter). */
function buildListConditions({
  organizationId,
  filters,
}: {
  organizationId: number;
  filters: InstagramWebhookEventListFilters;
}): SQL[] {
  const conditions: SQL[] = [eq(instagram_webhook_events.organization_id, organizationId)];
  if (filters.channelAccountPublicId !== undefined) {
    // An id of another organization (or none) resolves to NULL, so the page is empty (5.B.9).
    conditions.push(
      eq(
        instagram_webhook_events.channel_account_id,
        sql`(SELECT ${channel_accounts.id} FROM ${channel_accounts}
          WHERE ${channel_accounts.organization_id} = ${organizationId}
            AND ${channel_accounts.public_id} = ${filters.channelAccountPublicId})`,
      ),
    );
  }
  if (filters.status !== undefined) {
    conditions.push(eq(instagram_webhook_events.status, filters.status));
  }
  if (filters.eventKind !== undefined) {
    conditions.push(eq(instagram_webhook_events.event_kind, filters.eventKind));
  }
  if (filters.receivedFrom !== undefined) {
    conditions.push(gte(instagram_webhook_events.created_at, new Date(filters.receivedFrom)));
  }
  if (filters.receivedTo !== undefined) {
    conditions.push(lt(instagram_webhook_events.created_at, new Date(filters.receivedTo)));
  }
  return conditions;
}

/**
 * The SHA-256 of route 62's filter set, bound into every cursor it mints (sec-U12) — `limit` and
 * `include_total` stay out, so a continuation may change the page size.
 */
function computeListFingerprint(filters: InstagramWebhookEventListFilters): string {
  return computeListFilterFingerprint({
    q: undefined,
    sort: LIST_SORT,
    order: 'desc',
    filters: {
      channel_account_id: filters.channelAccountPublicId ?? null,
      status: filters.status ?? null,
      event_kind: filters.eventKind ?? null,
      received_from: filters.receivedFrom ?? null,
      received_to: filters.receivedTo ?? null,
    },
  });
}

/**
 * The `400` of a cursor route 62 cannot continue (5.B.9): not minted here, or minted under other
 * filters. Named on `after`.
 */
function invalidCursorError() {
  return fieldValidationError({
    field: 'after',
    messageKey: 'errors:validation.invalidPagination',
  });
}

/** The guard every claim-bound write carries: the row, still waiting, still this claim's. */
function claimCondition(claim: InstagramWebhookEventClaimKey): SQL | undefined {
  return and(
    eq(instagram_webhook_events.organization_id, claim.organizationId),
    eq(instagram_webhook_events.channel_account_id, claim.channelAccountId),
    eq(instagram_webhook_events.id, claim.eventId),
    inArray(instagram_webhook_events.status, [...INSTAGRAM_WEBHOOK_EVENT_WAITING_STATUSES]),
    eq(instagram_webhook_events.attempt_count, claim.claimedAttemptCount),
  );
}

/**
 * Drizzle access to `app.instagram_webhook_events` (feat-instagram-dm-sending routes-final § 5.B.3,
 * 5.B.10, WHC11): the insert of a delivery's new events, the claim of a kind group's oldest waiting
 * event (a `MATERIALIZED` CTE), the guarded final marks (which clear the body, WH22) and the claim
 * release, intake's reads (the flood count, the owner's echoes, the waiting count), route 62's
 * keyset list and the stuck-event pick-up's read (the launch's batch clean-up is retired: rows go
 * with their day part, ROUTE R49).
 *
 * @remarks
 * - **Algorithm:** every row statement names `organization_id` (and the channel account and the row
 *   id where it has them), so tenant isolation does not rest on RLS alone. The table is split by day
 *   (WH19): the repeat guard is `app.instagram_webhook_event_keys` — the store function inserts only
 *   the events whose key it just claimed there (WH9 step 6). The claim reads one kind group's head
 *   (oldest `received` / `queued`, by `created_at`, `id`) in a `MATERIALIZED` CTE and updates it
 *   only while no other run holds its lease — never skipping ahead for messages and Live, the
 *   oldest free row `SKIP LOCKED` for comments (WH11, S11). The try count the claim sets is its
 *   token: every later mark of that claim requires it.
 * - **Failure modes:** a cursor not minted here, or minted under other filters, is a `400` on
 *   `after`; guarded writes return `false` / `null` when the row is not in the state they require.
 * - **Side effects:** writes `app.instagram_webhook_events` only. Rows are created only by the
 *   store function, changed only by intake and go with their day part (5.B.10) — a contact erase
 *   leaves them (WH24), and route 62 never changes one.
 * - **Notes:** HTTP paths run inside the caller's `withAppDatabaseContext` (the receiver's
 *   `VERIFIED` scope, route 62's request scope); workers bind a handle through
 *   {@link createWorkerInstagramWebhookEventRepository} (processing, under the job's organization
 *   scope its worker mints) or {@link createRetentionInstagramWebhookEventRepository} (the
 *   stuck-event pick-up's retention context). The repository never mints a scope itself.
 */
export class InstagramWebhookEventRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /**
   * Caps every later statement of the surrounding unit of work at `milliseconds` —
   * `set_config('statement_timeout', …, true)`, the transaction-local `SET LOCAL` (WH2, WHC2): the
   * webhook's store unit, so a slow Postgres answers inside Meta's 5-second budget.
   */
  async limitStatementTime(milliseconds: number): Promise<void> {
    await setLocalDatabaseConfig({
      databaseHandle: this.db(),
      key: 'statement_timeout',
      value: String(milliseconds),
    });
  }

  /**
   * Stores one account's new events in one `INSERT` (WH9 step 6): a row without a skip reason is
   * born `received` with its body, one with a skip reason `skipped`, final (`processed_at` set) and
   * without a body (WH22). The caller passes only the events whose key it just claimed in
   * `app.instagram_webhook_event_keys`, so a repeat never reaches here.
   */
  async insertEvents({
    organizationId,
    channelAccountId,
    requestId,
    events,
  }: InstagramWebhookEventAccountKey & {
    /** The delivery's request id, or `null`. */
    requestId: string | null;
    events: readonly NewInstagramWebhookEvent[];
  }): Promise<InstagramWebhookEventRow[]> {
    if (events.length === 0) return [];
    return runInsertWithPublicIdentifierRetry({
      insert: () =>
        this.db()
          .insert(instagram_webhook_events)
          .values(
            events.map((event) => ({
              public_id: generatePublicId('instagramWebhookEvent'),
              organization_id: organizationId,
              channel_account_id: channelAccountId,
              instagram_user_id: event.instagramUserId,
              contact_instagram_user_id: event.contactInstagramUserId,
              event_kind: event.eventKind,
              event_key: event.eventKey,
              status: event.skipReason === null ? 'received' : 'skipped',
              skip_reason: event.skipReason,
              payload: event.skipReason === null ? event.payload : null,
              occurred_at: event.occurredAt,
              processed_at: event.skipReason === null ? null : databaseNowTimestamp,
              request_id: requestId,
            })),
          )
          .returning(),
    });
  }

  /**
   * Claims the oldest waiting event of one kind group of the account (WH11, WH12 step 1): when no
   * other run holds its lease (no claim in the last `claimLeaseMinutes`), adds one to its try count
   * and starts the lease — or, when it already used `maxProcessingAttempts`, marks it `failed`
   * (`processing_attempts_exhausted`, `next_attempt_at` = `retryAfterMinutes` later) instead.
   * Returns `null` when nothing of the group waits, or (strict order) its head is leased — per
   * conversation, when every conversation's head is leased or held back.
   *
   * @remarks
   * - **Algorithm:** a `MATERIALIZED` CTE reads the row once (`created_at`, `id`; served by
   *   `idx_instagram_webhook_events_pending`, which leads with `(channel_account_id, intake_group)`);
   *   the `UPDATE … FROM` re-checks status and lease on the row it locks, so two runs racing for one
   *   row claim it once. **`account_head`** (`live`, and `messages` flag off — WH11): the group's
   *   head only, never skipping ahead. **`conversation_head`** (`messages` with
   *   `FAIR_SENDING_ENABLED`, fix-dm-engine-hardening WH2): walks the group's waiting rows oldest
   *   first, one day window at a time from the oldest (the first window holding a match wins — the
   *   walk never merges every day part, R21 / D61), and takes the first whose lease is free, that no
   *   older waiting row of the same contact precedes ({@link CONVERSATION_HEAD_CONDITION}, one index
   *   probe per row) and whose contact the job did not hold back — so a leased (stuck) head holds
   *   back only its own conversation, and a conversation never runs out of order; `FOR UPDATE SKIP
   *   LOCKED`. **`oldest_free`**
   *   (`comments`, scale review S11): the oldest row whose lease is free, `FOR UPDATE SKIP LOCKED`,
   *   so several comment-intake jobs of one account work side by side (her contact's lock keeps
   *   one person's events in order). The claimed row is read back through Drizzle (typed columns).
   * - **Notes:** the caller passes the intake constants — this method owns no policy number.
   */
  async claimOldestWaitingEvent({
    organizationId,
    channelAccountId,
    intakeGroup,
    claimOrder,
    heldBackContactInstagramUserIds = [],
    maxProcessingAttempts,
    claimLeaseMinutes,
    retryAfterMinutes,
  }: InstagramWebhookEventAccountKey & {
    /** The kind group the job claims (WH11). */
    intakeGroup: InstagramWebhookEventIntakeGroup;
    /** Which waiting event to take ({@link InstagramWebhookEventClaimOrder}). */
    claimOrder: InstagramWebhookEventClaimOrder;
    /**
     * `conversation_head` only: the conversations (by contact; `null` — the one without) this job
     * leaves for its retry after a temporary failure (WH2).
     */
    heldBackContactInstagramUserIds?: readonly (string | null)[];
    /** A row that already used this many tries is failed instead of claimed. */
    maxProcessingAttempts: number;
    /** How long a claim holds the event (the "stuck" lease). */
    claimLeaseMinutes: number;
    /** An exhausted row's `next_attempt_at` is this many minutes later (WH12). */
    retryAfterMinutes: number;
  }): Promise<InstagramWebhookEventClaimResult | null> {
    const leaseFree = sql`(last_attempted_at IS NULL
              OR last_attempted_at <= now() - make_interval(mins => ${claimLeaseMinutes}))`;
    const heldBack =
      heldBackContactInstagramUserIds.length === 0
        ? sql``
        : sql`AND coalesce(event.contact_instagram_user_id, '') NOT IN (${sql.join(
            heldBackContactInstagramUserIds.map((contact) => sql`${contact ?? ''}`),
            sql`, `,
          )})`;
    // One day of the backlog at a time, oldest first, the first day holding a free head wins (the
    // outer LIMIT stops the lateral loop there). A single walk across the day parts merges one
    // ordered scan per part, and every later part — whose rows all have an older row of their
    // person in an earlier part — is walked to its end: about N² probes to drain an account (R21,
    // D61). The windows bound each walk to its own day; they need not match the parts. No outer
    // ORDER BY: the series comes oldest first and the nested loop keeps that order, so the LIMIT
    // stops at the first day with a match — a sort would run (and lock) every day first.
    const conversationPick = sql`SELECT pick.id, pick.created_at
          FROM generate_series(
                 date_trunc('day', (SELECT min(oldest.created_at)
                                      FROM app.instagram_webhook_events AS oldest
                                     WHERE oldest.organization_id = ${organizationId}
                                       AND oldest.channel_account_id = ${channelAccountId}
                                       AND oldest.intake_group = ${intakeGroup}
                                       AND oldest.status IN ('received', 'queued'))),
                 now(),
                 interval '1 day') AS backlog_day(day_start)
          CROSS JOIN LATERAL (
            SELECT event.id, event.created_at
              FROM app.instagram_webhook_events AS event
             WHERE event.organization_id = ${organizationId}
               AND event.channel_account_id = ${channelAccountId}
               AND event.intake_group = ${intakeGroup}
               AND event.status IN ('received', 'queued')
               AND event.created_at >= backlog_day.day_start
               AND event.created_at < backlog_day.day_start + interval '1 day'
               AND (event.last_attempted_at IS NULL
                    OR event.last_attempted_at <= now() - make_interval(mins => ${claimLeaseMinutes}))
               ${heldBack}
               AND ${CONVERSATION_HEAD_CONDITION}
             ORDER BY event.created_at ASC, event.id ASC
             LIMIT 1
             FOR UPDATE OF event SKIP LOCKED) AS pick
         LIMIT 1`;
    let pick: SQL;
    if (claimOrder === 'conversation_head') {
      pick = conversationPick;
    } else if (claimOrder === 'oldest_free') {
      pick = sql`SELECT id, created_at
          FROM app.instagram_webhook_events
         WHERE organization_id = ${organizationId}
           AND channel_account_id = ${channelAccountId}
           AND intake_group = ${intakeGroup}
           AND status IN ('received', 'queued')
           AND ${leaseFree}
         ORDER BY created_at ASC, id ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED`;
    } else {
      pick = sql`SELECT id, created_at
          FROM app.instagram_webhook_events
         WHERE organization_id = ${organizationId}
           AND channel_account_id = ${channelAccountId}
           AND intake_group = ${intakeGroup}
           AND status IN ('received', 'queued')
         ORDER BY created_at ASC, id ASC
         LIMIT 1`;
    }
    const result = await this.db().execute(sql`
      WITH head AS MATERIALIZED (${pick})
      UPDATE app.instagram_webhook_events AS head_event
         SET attempt_count = CASE WHEN head_event.attempt_count >= ${maxProcessingAttempts}
                                  THEN head_event.attempt_count ELSE head_event.attempt_count + 1 END,
             last_attempted_at = CASE WHEN head_event.attempt_count >= ${maxProcessingAttempts}
                                      THEN head_event.last_attempted_at ELSE now() END,
             status = CASE WHEN head_event.attempt_count >= ${maxProcessingAttempts}
                           THEN 'failed' ELSE head_event.status END,
             error_message = CASE WHEN head_event.attempt_count >= ${maxProcessingAttempts}
                                  THEN ${INSTAGRAM_WEBHOOK_EVENT_ATTEMPTS_EXHAUSTED_ERROR}
                                  ELSE head_event.error_message END,
             next_attempt_at = CASE WHEN head_event.attempt_count >= ${maxProcessingAttempts}
                                    THEN now() + make_interval(mins => ${retryAfterMinutes})
                                    ELSE head_event.next_attempt_at END,
             processed_at = CASE WHEN head_event.attempt_count >= ${maxProcessingAttempts}
                                 THEN now() ELSE head_event.processed_at END,
             updated_at = greatest(head_event.created_at, now())
        FROM head
       WHERE head_event.id = head.id
         AND head_event.created_at = head.created_at
         AND head_event.organization_id = ${organizationId}
         AND head_event.status IN ('received', 'queued')
         AND (head_event.last_attempted_at IS NULL
              OR head_event.last_attempted_at <= now() - make_interval(mins => ${claimLeaseMinutes}))
      RETURNING head_event.id, head_event.status
    `);
    const [claimed] = rowsOf<{ id: number | string; status: string }>(result);
    if (claimed === undefined) return null;
    const rows = await this.db()
      .select()
      .from(instagram_webhook_events)
      .where(
        and(
          eq(instagram_webhook_events.organization_id, organizationId),
          eq(instagram_webhook_events.id, Number(claimed.id)),
        ),
      )
      .limit(1);
    const event = rows[0];
    if (event === undefined) {
      throw new Error('claimed instagram webhook event could not be read back');
    }
    return claimed.status === 'failed'
      ? { outcome: 'exhausted', event }
      : { outcome: 'claimed', event };
  }

  /**
   * How many of her message-group events (echoes and message changes aside) the account saved since `since` — the
   * inbound flood count (WH16, P63), served by `idx_instagram_webhook_events_flood`.
   */
  async countContactMessageEventsSince({
    organizationId,
    channelAccountId,
    contactInstagramUserId,
    since,
    before,
    upToEventId,
  }: InstagramWebhookEventAccountKey & {
    contactInstagramUserId: string;
    since: Date;
    /**
     * The window's end, exclusive (fix-dm-engine-hardening WH1): only events received before it
     * count — a late event never counts the messages saved after it. Absent: no end.
     */
    before?: Date | undefined;
    /**
     * The last event that counts, inclusive (fix-inbound-flood-window): events saved in the same
     * instant — one delivery's batch shares its `created_at` — count up to this id. Absent: no bound.
     */
    upToEventId?: number | undefined;
  }): Promise<number> {
    const [row] = await this.db()
      .select({ count: sql<number>`count(*)::int` })
      .from(instagram_webhook_events)
      .where(
        and(
          eq(instagram_webhook_events.organization_id, organizationId),
          eq(instagram_webhook_events.channel_account_id, channelAccountId),
          eq(instagram_webhook_events.contact_instagram_user_id, contactInstagramUserId),
          eq(instagram_webhook_events.intake_group, 'messages'),
          gte(instagram_webhook_events.created_at, since),
          ...(before === undefined ? [] : [lt(instagram_webhook_events.created_at, before)]),
          ...(upToEventId === undefined ? [] : [lte(instagram_webhook_events.id, upToEventId)]),
          // Echoes and the inbox's message changes (edits, unsents, read receipts — R11) are no
          // message of hers to count.
          sql`${instagram_webhook_events.event_kind} NOT IN ('echo', 'edit', 'unsent', 'seen')`,
        ),
      );
    return Number(row?.count ?? 0);
  }

  /**
   * Whether one of her message-group events (echoes aside) that happened at or before
   * `occurredBefore` (Meta's time, else when we received it) still waits — `received` / `queued`, or
   * `failed` with a retry due — the run expiry's late-answer check (fix-dm-engine-hardening AU3). Her
   * Instagram id is her contact's, in the same statement; served by
   * `idx_instagram_webhook_events_flood`.
   */
  async hasWaitingContactEventBefore({
    organizationId,
    contactId,
    occurredBefore,
  }: {
    organizationId: number;
    contactId: number;
    occurredBefore: Date;
  }): Promise<boolean> {
    const result = await this.db().execute(sql`
      SELECT 1
        FROM app.contacts AS contact
        JOIN app.instagram_webhook_events AS event
          ON event.organization_id = contact.organization_id
         AND event.channel_account_id = contact.channel_account_id
         AND event.contact_instagram_user_id = contact.instagram_user_id
       WHERE contact.organization_id = ${organizationId}
         AND contact.id = ${contactId}
         AND event.intake_group = 'messages'
         AND event.event_kind <> 'echo'
         AND (event.status IN ('received', 'queued')
              OR (event.status = 'failed' AND event.next_attempt_at IS NOT NULL))
         AND COALESCE(event.occurred_at, event.created_at) <= ${occurredBefore.toISOString()}::timestamptz
       LIMIT 1
    `);
    return rowsOf<{ '?column?': number }>(result).length > 0;
  }

  /**
   * The Meta message ids (`mid`) of the echoes to her the account took in since `since` — the
   * owner's hand-typed messages the quiet time reads (WH10), from the rows' `echo:<mid>` keys (the
   * body is cleared once done, the key stays).
   */
  async listEchoMessageIdsSince({
    organizationId,
    channelAccountId,
    contactInstagramUserId,
    since,
  }: InstagramWebhookEventAccountKey & {
    contactInstagramUserId: string;
    since: Date;
  }): Promise<string[]> {
    const rows = await this.db()
      .select({ event_key: instagram_webhook_events.event_key })
      .from(instagram_webhook_events)
      .where(
        and(
          eq(instagram_webhook_events.organization_id, organizationId),
          eq(instagram_webhook_events.channel_account_id, channelAccountId),
          eq(instagram_webhook_events.contact_instagram_user_id, contactInstagramUserId),
          eq(instagram_webhook_events.intake_group, 'messages'),
          eq(instagram_webhook_events.event_kind, 'echo'),
          eq(instagram_webhook_events.status, 'processed'),
          gte(instagram_webhook_events.created_at, since),
        ),
      );
    return rows.flatMap((row) =>
      row.event_key.startsWith('echo:') ? [row.event_key.slice('echo:'.length)] : [],
    );
  }

  /**
   * How many events of one kind group of the account still wait, counted up to `cap` (WH11: over
   * `INSTAGRAM_INTAKE_ACCOUNT_SOFT_LIMIT` waiting comments, the comment intake runs at the lowest
   * priority).
   */
  async countWaitingEvents({
    organizationId,
    channelAccountId,
    intakeGroup,
    cap,
  }: InstagramWebhookEventAccountKey & {
    intakeGroup: InstagramWebhookEventIntakeGroup;
    cap: number;
  }): Promise<number> {
    const result = await this.db().execute(sql`
      SELECT count(*)::int AS count FROM (
        SELECT 1 FROM app.instagram_webhook_events
         WHERE organization_id = ${organizationId}
           AND channel_account_id = ${channelAccountId}
           AND intake_group = ${intakeGroup}
           AND status IN ('received', 'queued')
         LIMIT ${cap}
      ) AS waiting
    `);
    const [row] = rowsOf<{ count: number | string }>(result);
    return Number(row?.count ?? 0);
  }

  /**
   * Marks a claimed event `processed` (WH12 step 4) and clears its body in the same statement
   * (WH22) — or keeps its masked copy for 72 h (fix-dm-engine-hardening WH4). `false` when the claim
   * no longer holds.
   */
  async markProcessed({
    maskedPayload = null,
    ...claim
  }: InstagramWebhookEventClaimKey & MaskedPayloadKeep): Promise<boolean> {
    const rows = await this.db()
      .update(instagram_webhook_events)
      .set({
        status: 'processed',
        ...donePayloadColumns(maskedPayload),
        processed_at: databaseNowTimestamp,
        updated_at: eventUpdatedAtTimestamp,
      })
      .where(claimCondition(claim))
      .returning({ id: instagram_webhook_events.id });
    return rows.length > 0;
  }

  /**
   * Keeps why a processed event started or moved no run (fix-instagram-automation-test-run WH1):
   * `ignored_reason` on the event this claim just marked `processed`, in the same unit — the mark is
   * the unit's first statement, the engine's answer comes after it. `false` when the row is not that
   * claim's processed event.
   */
  async recordIgnoredReason({
    ignoredReason,
    ...claim
  }: InstagramWebhookEventClaimKey & {
    ignoredReason: AutomationRunIgnoredReason;
  }): Promise<boolean> {
    const rows = await this.db()
      .update(instagram_webhook_events)
      .set({ ignored_reason: ignoredReason, updated_at: eventUpdatedAtTimestamp })
      .where(
        and(
          eq(instagram_webhook_events.organization_id, claim.organizationId),
          eq(instagram_webhook_events.channel_account_id, claim.channelAccountId),
          eq(instagram_webhook_events.id, claim.eventId),
          eq(instagram_webhook_events.status, 'processed'),
          eq(instagram_webhook_events.attempt_count, claim.claimedAttemptCount),
        ),
      )
      .returning({ id: instagram_webhook_events.id });
    return rows.length > 0;
  }

  /**
   * Marks a claimed event `skipped` with its reason — the account's switch went off, or it is no
   * longer `connected`, while the event waited (WH12 step 2) — and clears its body (WH22), or keeps
   * its masked copy for 72 h (fix-dm-engine-hardening WH4). `false` when the claim no longer holds.
   */
  async markSkipped({
    skipReason,
    maskedPayload = null,
    ...claim
  }: InstagramWebhookEventClaimKey &
    MaskedPayloadKeep & {
      skipReason: InstagramWebhookEventSkipReason;
    }): Promise<boolean> {
    const rows = await this.db()
      .update(instagram_webhook_events)
      .set({
        status: 'skipped',
        skip_reason: skipReason,
        ...donePayloadColumns(maskedPayload),
        processed_at: databaseNowTimestamp,
        updated_at: eventUpdatedAtTimestamp,
      })
      .where(claimCondition(claim))
      .returning({ id: instagram_webhook_events.id });
    return rows.length > 0;
  }

  /**
   * Marks a claimed event `failed` with its error (WH14): a code and a short reason
   * (`instagram_api:<code>/<subcode>`), never payload text — cut to the column's 2000 characters.
   * `false` when the claim no longer holds.
   */
  async markFailed({
    errorMessage,
    retryAfterMinutes,
    ...claim
  }: InstagramWebhookEventClaimKey & {
    errorMessage: string;
    /** `next_attempt_at` this many minutes later (the hourly retry, WH12); `null` — never again. */
    retryAfterMinutes: number | null;
  }): Promise<boolean> {
    const rows = await this.db()
      .update(instagram_webhook_events)
      .set({
        status: 'failed',
        error_message: errorMessage.slice(0, ERROR_MESSAGE_MAX_LENGTH),
        next_attempt_at:
          retryAfterMinutes === null
            ? null
            : sql`now() + make_interval(mins => ${retryAfterMinutes})`,
        processed_at: databaseNowTimestamp,
        updated_at: eventUpdatedAtTimestamp,
      })
      .where(claimCondition(claim))
      .returning({ id: instagram_webhook_events.id });
    return rows.length > 0;
  }

  /**
   * Gives a claim back, so the next run claims the event at once (WH14): the lease ends, and —
   * unless `isAttemptSpent` — the attempt count goes back down. An outage (Postgres unreachable,
   * no worker database slot, an Instagram outage's open circuit) spends no attempt; a temporary failure keeps its attempt and only ends the lease, so the job's
   * backoff retry (5 s, then growing) claims the event again instead of waiting out the 5-minute
   * lease. `false` when the claim no longer holds.
   */
  async releaseClaim({
    isAttemptSpent = false,
    ...claim
  }: InstagramWebhookEventClaimKey & {
    /** `true` keeps the attempt this claim added (a temporary failure); default `false` gives it back. */
    isAttemptSpent?: boolean;
  }): Promise<boolean> {
    const rows = await this.db()
      .update(instagram_webhook_events)
      .set({
        ...(isAttemptSpent
          ? {}
          : { attempt_count: sql`GREATEST(${instagram_webhook_events.attempt_count} - 1, 0)` }),
        last_attempted_at: null,
        updated_at: eventUpdatedAtTimestamp,
      })
      .where(claimCondition(claim))
      .returning({ id: instagram_webhook_events.id });
    return rows.length > 0;
  }

  /**
   * The stuck-event pick-up's read across organizations (WH17, WC-12): the channel accounts — of
   * live organizations, read from `app.channel_accounts` (no Instagram account join, R17) — that have an event still `received` or `queued` more than
   * `stuckAfterMinutes` after it arrived and not claimed in as long, oldest waiting first, at most
   * `limit` accounts. Runs only on a retention handle
   * ({@link createRetentionInstagramWebhookEventRepository}): the sweep arm is in the policies'
   * `USING`, so it reads every organization's rows and can change none.
   *
   * @remarks
   * Served by `idx_instagram_webhook_events_pending` (only waiting rows are in it). Returns public
   * ids only — the jobs the pick-up adds carry nothing else.
   */
  async listAccountsWithStuckEvents({
    stuckAfterMinutes,
    leaseMinutes = stuckAfterMinutes,
    limit,
  }: {
    /** "Stuck": arrived more than this many minutes ago (WH17: 1). */
    stuckAfterMinutes: number;
    /** …and not claimed in this many minutes (intake's lease, 5); defaults to `stuckAfterMinutes`. */
    leaseMinutes?: number;
    /** Most accounts one run hands back. */
    limit: number;
  }): Promise<InstagramWebhookStuckAccount[]> {
    const stuckBefore = sql`now() - make_interval(mins => ${stuckAfterMinutes})`;
    const leaseEndedBefore = sql`now() - make_interval(mins => ${leaseMinutes})`;
    return this.db()
      .select({
        organizationPublicId: organizations.public_id,
        channelAccountPublicId: channel_accounts.public_id,
        intakeGroup: sql<InstagramWebhookEventIntakeGroup>`${instagram_webhook_events.intake_group}`,
      })
      .from(instagram_webhook_events)
      .innerJoin(
        channel_accounts,
        and(
          eq(channel_accounts.organization_id, instagram_webhook_events.organization_id),
          eq(channel_accounts.id, instagram_webhook_events.channel_account_id),
        ),
      )
      .innerJoin(organizations, eq(organizations.id, instagram_webhook_events.organization_id))
      .where(
        and(
          inArray(instagram_webhook_events.status, [...INSTAGRAM_WEBHOOK_EVENT_WAITING_STATUSES]),
          lte(instagram_webhook_events.created_at, stuckBefore),
          or(
            isNull(instagram_webhook_events.last_attempted_at),
            lte(instagram_webhook_events.last_attempted_at, leaseEndedBefore),
          ),
          isNull(organizations.deleted_at),
        ),
      )
      .groupBy(
        organizations.public_id,
        channel_accounts.public_id,
        instagram_webhook_events.intake_group,
      )
      .orderBy(sql`min(${instagram_webhook_events.created_at})`)
      .limit(limit);
  }

  /**
   * The hourly retry's read across organizations (WH17, WH21, WC-12): `failed` events whose
   * `next_attempt_at` is due, oldest due first, at most `limit` — each with its keys, its kind group
   * and its trigger's own time. Runs only on a retention handle (the sweep arm is in `USING` only: it
   * reads and changes nothing); each organization's rows are then changed in its own scope
   * ({@link InstagramWebhookEventRepository.retryDueFailedEvents}).
   *
   * @remarks
   * Served by `idx_instagram_webhook_events_next_attempt_at` (only `failed` rows with a retry time).
   */
  async listDueFailedEvents({
    limit,
  }: {
    limit: number;
  }): Promise<InstagramWebhookDueFailedEvent[]> {
    const rows = await this.db()
      .select({
        organizationPublicId: organizations.public_id,
        channelAccountPublicId: channel_accounts.public_id,
        eventId: instagram_webhook_events.id,
        createdAt: instagram_webhook_events.created_at,
      })
      .from(instagram_webhook_events)
      .innerJoin(
        channel_accounts,
        and(
          eq(channel_accounts.organization_id, instagram_webhook_events.organization_id),
          eq(channel_accounts.id, instagram_webhook_events.channel_account_id),
        ),
      )
      .innerJoin(organizations, eq(organizations.id, instagram_webhook_events.organization_id))
      .where(
        and(
          eq(instagram_webhook_events.status, 'failed'),
          lte(instagram_webhook_events.next_attempt_at, sql`now()`),
          isNull(organizations.deleted_at),
        ),
      )
      .orderBy(instagram_webhook_events.next_attempt_at)
      .limit(limit);
    return rows;
  }

  /**
   * The hourly retry's write in one organization (WH17, WH21): of the given `failed` events whose
   * `next_attempt_at` is due, those whose trigger (Meta's own time, else the received time) is newer
   * than `retryUntilAfter` go back to `received` with their tries from 0 (the 5 tries start again);
   * the older ones keep `failed` and lose their retry time for good. Returns the ids and kind groups
   * of the events sent back, for their intake jobs.
   *
   * @remarks
   * Algorithm: two `UPDATE`s keyed by `(id, created_at)` and re-checking `status = 'failed'` and the
   * due time, so a run racing another changes each row once. The body stays (a `failed` row keeps
   * it, WH22). Failure modes: none of its own. Side effects: the rows' status, tries, error, lease
   * and retry time.
   */
  async retryDueFailedEvents({
    events,
    retryUntilAfter,
  }: {
    events: readonly { eventId: number; createdAt: Date }[];
    /** A trigger older than this is never tried again (7 days: a private reply's window). */
    retryUntilAfter: Date;
  }): Promise<{ retried: InstagramWebhookRetriedEvent[]; endedCount: number }> {
    if (events.length === 0) return { retried: [], endedCount: 0 };
    const keys = or(
      ...events.map((event) =>
        and(
          eq(instagram_webhook_events.id, event.eventId),
          eq(instagram_webhook_events.created_at, event.createdAt),
        ),
      ),
    );
    const due = and(
      keys,
      eq(instagram_webhook_events.status, 'failed'),
      lte(instagram_webhook_events.next_attempt_at, sql`now()`),
    );
    const triggerTime = sql`coalesce(${instagram_webhook_events.occurred_at}, ${instagram_webhook_events.created_at})`;
    const retried = await this.db()
      .update(instagram_webhook_events)
      .set({
        status: 'received',
        error_message: null,
        processed_at: null,
        attempt_count: 0,
        last_attempted_at: null,
        next_attempt_at: null,
        updated_at: eventUpdatedAtTimestamp,
      })
      .where(and(due, sql`${triggerTime} > ${retryUntilAfter.toISOString()}::timestamptz`))
      .returning({
        eventId: instagram_webhook_events.id,
        intakeGroup: sql<InstagramWebhookEventIntakeGroup>`${instagram_webhook_events.intake_group}`,
      });
    const ended = await this.db()
      .update(instagram_webhook_events)
      .set({ next_attempt_at: null, updated_at: eventUpdatedAtTimestamp })
      .where(and(due, sql`${triggerTime} <= ${retryUntilAfter.toISOString()}::timestamptz`))
      .returning({ id: instagram_webhook_events.id });
    return { retried, endedCount: ended.length };
  }

  /**
   * The database's clock (fix-dm-engine-hardening WH9, K13): `now()` — the unit's start time — so
   * the replay guard and a time-less event's day never read a drifting server clock.
   */
  async readDatabaseNow(): Promise<Date> {
    const result = await this.db().execute(sql`SELECT now() AS now`);
    const [row] = rowsOf<{ now: Date | string }>(result);
    return row === undefined ? new Date() : new Date(row.now);
  }

  /**
   * The stuck-event pick-up's indexed due scan (fix-dm-engine-hardening WH10): each (channel account,
   * kind group)'s oldest waiting event — one index probe per group through
   * `idx_instagram_webhook_events_pending` (a skip scan), never an aggregate over every waiting row —
   * then (1) the oldest waiting event's age per kind group, and (2) the groups of live organizations
   * whose head arrived more than `stuckAfterMinutes` ago and no run holds (`leaseMinutes`), oldest
   * first, at most `limit`. Runs only on a retention handle (the sweep arm in `USING`).
   *
   * @remarks
   * Notes: the head is what a strict-order claim takes next; a comment group whose head is leased
   * has a job working it, whose follow-up takes the rest. With `isMessagesPerConversation`
   * (fix-dm-engine-hardening WH2) a message group whose head is leased is still handed back when
   * another conversation's head ({@link CONVERSATION_HEAD_CONDITION}) waits past
   * `stuckAfterMinutes` with no run on it — a stuck conversation never hides another one from the
   * pick-up; that look runs only for leased message heads, through the pending index.
   */
  async scanWaitingHeads({
    stuckAfterMinutes,
    leaseMinutes,
    limit,
    isMessagesPerConversation = false,
  }: {
    stuckAfterMinutes: number;
    leaseMinutes: number;
    limit: number;
    /** Messages are claimed per conversation (WH2): look past a leased head. */
    isMessagesPerConversation?: boolean;
  }): Promise<{
    stuck: InstagramWebhookStuckAccount[];
    oldestWaitingSecondsByGroup: Partial<Record<InstagramWebhookEventIntakeGroup, number>>;
  }> {
    const result = await this.db().execute(sql`
      WITH RECURSIVE heads AS (
        (SELECT organization_id, channel_account_id, intake_group, created_at, last_attempted_at
           FROM app.instagram_webhook_events
          WHERE status IN ('received', 'queued')
          ORDER BY channel_account_id, intake_group, created_at, id
          LIMIT 1)
        UNION ALL
        SELECT next_head.*
          FROM heads,
          LATERAL (
            SELECT organization_id, channel_account_id, intake_group, created_at, last_attempted_at
              FROM app.instagram_webhook_events AS event
             WHERE event.status IN ('received', 'queued')
               AND (event.channel_account_id, event.intake_group)
                   > (heads.channel_account_id, heads.intake_group)
             ORDER BY event.channel_account_id, event.intake_group, event.created_at, event.id
             LIMIT 1
          ) AS next_head
      ),
      live_heads AS MATERIALIZED (
        SELECT heads.*, organization.public_id AS organization_public_id,
               account.public_id AS channel_account_public_id
          FROM heads
          JOIN tenancy.organizations AS organization
            ON organization.id = heads.organization_id AND organization.deleted_at IS NULL
          JOIN app.channel_accounts AS account
            ON account.organization_id = heads.organization_id
           AND account.id = heads.channel_account_id
      )
      SELECT 'oldest' AS row_kind, intake_group, NULL AS organization_public_id,
             NULL AS channel_account_public_id,
             extract(epoch FROM now() - min(created_at))::float8 AS waiting_seconds
        FROM live_heads
       GROUP BY intake_group
      UNION ALL
      (SELECT 'stuck', intake_group, organization_public_id, channel_account_public_id,
              extract(epoch FROM now() - created_at)::float8
         FROM live_heads
        WHERE created_at <= now() - make_interval(mins => ${stuckAfterMinutes})
          AND (last_attempted_at IS NULL
               OR last_attempted_at <= now() - make_interval(mins => ${leaseMinutes})
               OR (${isMessagesPerConversation} AND intake_group = 'messages' AND EXISTS (
                    SELECT 1
                      FROM app.instagram_webhook_events AS event
                     WHERE event.organization_id = live_heads.organization_id
                       AND event.channel_account_id = live_heads.channel_account_id
                       AND event.intake_group = 'messages'
                       AND event.status IN ('received', 'queued')
                       AND event.created_at <= now() - make_interval(mins => ${stuckAfterMinutes})
                       AND (event.last_attempted_at IS NULL
                            OR event.last_attempted_at <= now() - make_interval(mins => ${leaseMinutes}))
                       AND ${CONVERSATION_HEAD_CONDITION})))
        ORDER BY created_at
        LIMIT ${limit})
    `);
    const stuck: InstagramWebhookStuckAccount[] = [];
    const oldestWaitingSecondsByGroup: Partial<Record<InstagramWebhookEventIntakeGroup, number>> =
      {};
    for (const row of rowsOf<{
      row_kind: string;
      intake_group: InstagramWebhookEventIntakeGroup;
      organization_public_id: string | null;
      channel_account_public_id: string | null;
      waiting_seconds: number | string;
    }>(result)) {
      if (row.row_kind === 'oldest') {
        oldestWaitingSecondsByGroup[row.intake_group] = Math.max(0, Number(row.waiting_seconds));
      } else if (row.organization_public_id !== null && row.channel_account_public_id !== null) {
        stuck.push({
          organizationPublicId: row.organization_public_id,
          channelAccountPublicId: row.channel_account_public_id,
          intakeGroup: row.intake_group,
        });
      }
    }
    return { stuck, oldestWaitingSecondsByGroup };
  }

  /**
   * The done events whose masked payload expired by the database's clock (fix-dm-engine-hardening
   * WH4, WC-17), oldest expiry first, at most `limit` — with their organization's public id and row
   * keys, for the clear in each organization's own scope. Runs only on a retention handle: the sweep
   * arm is in `USING` only, so it reads and cannot change them. Served by
   * `idx_instagram_webhook_events_payload_expires_at`.
   */
  async listExpiredMaskedPayloads({ limit }: { limit: number }): Promise<
    {
      organizationId: number;
      organizationPublicId: string;
      eventId: number;
      createdAt: Date;
    }[]
  > {
    return this.db()
      .select({
        organizationId: instagram_webhook_events.organization_id,
        organizationPublicId: organizations.public_id,
        eventId: instagram_webhook_events.id,
        createdAt: instagram_webhook_events.created_at,
      })
      .from(instagram_webhook_events)
      .innerJoin(organizations, eq(organizations.id, instagram_webhook_events.organization_id))
      .where(expiredMaskedPayload())
      .orderBy(instagram_webhook_events.payload_expires_at)
      .limit(limit);
  }

  /**
   * How many seconds the oldest expired masked payload is past its `payload_expires_at`
   * (fix-dm-engine-hardening WC-17) — the clean-up's "oldest row past its keep time" gauge; `0` when
   * none is due. A retention handle.
   */
  async readMaskedPayloadOverdueSeconds(): Promise<number> {
    const [row] = await this.db()
      .select({
        seconds: sql<number>`coalesce(extract(epoch FROM now() - min(${instagram_webhook_events.payload_expires_at})), 0)::float8`,
      })
      .from(instagram_webhook_events)
      .where(expiredMaskedPayload());
    return Math.max(0, Number(row?.seconds ?? 0));
  }

  /**
   * Removes the expired masked payloads of the given events in one organization
   * (fix-dm-engine-hardening WH4, WC-17): payload and `payload_expires_at` cleared, keyed by
   * `(id, created_at)` and re-checking the expiry. Answers how many it cleared. An organization
   * handle (the clear is an update, which the sweep arm cannot do).
   */
  async clearExpiredMaskedPayloads({
    organizationId,
    events,
  }: {
    organizationId: number;
    events: readonly { eventId: number; createdAt: Date }[];
  }): Promise<number> {
    if (events.length === 0) return 0;
    const rows = await this.db()
      .update(instagram_webhook_events)
      .set({ payload: null, payload_expires_at: null, updated_at: eventUpdatedAtTimestamp })
      .where(
        and(
          eq(instagram_webhook_events.organization_id, organizationId),
          or(
            ...events.map((event) =>
              and(
                eq(instagram_webhook_events.id, event.eventId),
                eq(instagram_webhook_events.created_at, event.createdAt),
              ),
            ),
          ),
          expiredMaskedPayload(),
        ),
      )
      .returning({ id: instagram_webhook_events.id });
    return rows.length;
  }

  /**
   * The operator replay's read (fix-dm-engine-hardening WH4): one organization's replayable events —
   * `skipped` ones (except `erased` / `unsent`) still holding their masked payload and `failed` ones,
   * never `processed` (owner
   * decision; {@link replayableEvent}) — received in `[receivedFrom, receivedTo)`, optionally of one
   * channel account, oldest first, at most `limit` — with their row keys. Runs on a retention handle
   * (maintenance scope): it reads and cannot change them.
   */
  async listReplayableEvents({
    organizationPublicId,
    channelAccountPublicId,
    receivedFrom,
    receivedTo,
    limit,
  }: {
    organizationPublicId: string;
    channelAccountPublicId?: string | undefined;
    receivedFrom: Date;
    receivedTo: Date;
    limit: number;
  }): Promise<
    {
      organizationId: number;
      eventId: number;
      createdAt: Date;
      channelAccountPublicId: string;
    }[]
  > {
    return this.db()
      .select({
        organizationId: instagram_webhook_events.organization_id,
        eventId: instagram_webhook_events.id,
        createdAt: instagram_webhook_events.created_at,
        channelAccountPublicId: channel_accounts.public_id,
      })
      .from(instagram_webhook_events)
      .innerJoin(organizations, eq(organizations.id, instagram_webhook_events.organization_id))
      .innerJoin(
        channel_accounts,
        and(
          eq(channel_accounts.organization_id, instagram_webhook_events.organization_id),
          eq(channel_accounts.id, instagram_webhook_events.channel_account_id),
        ),
      )
      .where(
        and(
          eq(organizations.public_id, organizationPublicId),
          ...(channelAccountPublicId === undefined
            ? []
            : [eq(channel_accounts.public_id, channelAccountPublicId)]),
          gte(instagram_webhook_events.created_at, receivedFrom),
          lt(instagram_webhook_events.created_at, receivedTo),
          replayableEvent(),
        ),
      )
      .orderBy(instagram_webhook_events.created_at, instagram_webhook_events.id)
      .limit(limit);
  }

  /**
   * The operator replay's write in one organization (fix-dm-engine-hardening WH4): the given events
   * that are still replayable ({@link replayableEvent} re-checked — `skipped` (except `erased` /
   * `unsent`) with its masked payload, or `failed`; never `processed`) go back to `received` — tries from 0, no claim, no error, no skip
   * reason, no retry time — keeping the payload and its expiry, so intake takes them in again.
   * Answers the ids and kind groups it sent back. An organization handle.
   */
  async returnEventsForReplay({
    organizationId,
    events,
  }: {
    organizationId: number;
    events: readonly { eventId: number; createdAt: Date }[];
  }): Promise<InstagramWebhookRetriedEvent[]> {
    if (events.length === 0) return [];
    return this.db()
      .update(instagram_webhook_events)
      .set({
        status: 'received',
        skip_reason: null,
        error_message: null,
        processed_at: null,
        attempt_count: 0,
        last_attempted_at: null,
        next_attempt_at: null,
        updated_at: eventUpdatedAtTimestamp,
      })
      .where(
        and(
          eq(instagram_webhook_events.organization_id, organizationId),
          or(
            ...events.map((event) =>
              and(
                eq(instagram_webhook_events.id, event.eventId),
                eq(instagram_webhook_events.created_at, event.createdAt),
              ),
            ),
          ),
          replayableEvent(),
        ),
      )
      .returning({
        eventId: instagram_webhook_events.id,
        intakeGroup: sql<InstagramWebhookEventIntakeGroup>`${instagram_webhook_events.intake_group}`,
      });
  }

  /**
   * Route 62's page (WH23): the organization's events newest first by received time, then id,
   * filtered by channel account, status, kind and received window; `limit + 1` rows through
   * `finishKeysetPage`, the cursor bound to the filters; a capped count when asked. Each row carries
   * its channel account's public id.
   *
   * @remarks
   * Failure modes: an `after` this server did not mint, or minted under other filters, throws a
   * `400` on `after` (5.B.9) — never a silent restart. A `channel_account_id` of another
   * organization finds nothing (an empty page, not a `404`).
   */
  async listByOrganization({
    organizationId,
    filters,
  }: {
    organizationId: number;
    filters: InstagramWebhookEventListFilters;
  }): Promise<{
    items: InstagramWebhookEventListRow[];
    total: number | null;
    limit: number;
    has_more: boolean;
    next_cursor: string | null;
  }> {
    const filterFingerprint = computeListFingerprint(filters);
    const cursor = parseListCursor(filters.after);
    const hasAfter = filters.after !== undefined && filters.after.length > 0;
    if (hasAfter && (cursor === null || cursor.filter_fingerprint !== filterFingerprint)) {
      throw invalidCursorError();
    }

    const filterConditions = buildListConditions({ organizationId, filters });
    const cursorCondition = buildDescendingCreatedAtIdCursorCondition({
      createdAtColumn: instagram_webhook_events.created_at,
      idColumn: instagram_webhook_events.id,
      cursor,
    });
    const pageConditions =
      cursorCondition === undefined ? filterConditions : [...filterConditions, cursorCondition];

    const rowsPromise = this.db()
      .select({
        ...getTableColumns(instagram_webhook_events),
        channel_account_public_id: channel_accounts.public_id,
        cursor_created_at: cursorTimestampSelection(instagram_webhook_events.created_at),
      })
      .from(instagram_webhook_events)
      .innerJoin(
        channel_accounts,
        and(
          eq(channel_accounts.organization_id, instagram_webhook_events.organization_id),
          eq(channel_accounts.id, instagram_webhook_events.channel_account_id),
        ),
      )
      .where(and(...pageConditions))
      .orderBy(desc(instagram_webhook_events.created_at), desc(instagram_webhook_events.id))
      .limit(filters.limit + 1);
    const totalPromise = filters.includeTotal
      ? countWithCap({
          database: this.db(),
          table: instagram_webhook_events,
          where: and(...filterConditions),
        })
      : Promise.resolve(null);

    const [rows, total] = await Promise.all([rowsPromise, totalPromise]);
    return finishKeysetPage({
      rows,
      args: { limit: filters.limit, total, filterFingerprint },
    });
  }
}

/**
 * {@link InstagramWebhookEventRepository} bound to a job's organization handle (a job-minted
 * organization scope, or `runOrganizationScopedWorkerJob`) — event processing's claim and marks
 * (WH12–WH14).
 */
export function createWorkerInstagramWebhookEventRepository(
  databaseHandle: WorkerDatabaseHandle,
): InstagramWebhookEventRepository {
  assertWorkerDatabaseContext(['organization']);
  return new InstagramWebhookEventRepository(databaseHandle);
}

/**
 * {@link InstagramWebhookEventRepository} bound to a retention maintenance handle
 * (`runGlobalRetentionWorkerJob`) — the cross-organization reads and deletes through the sweep arm
 * the policy carries in `USING` only: the stuck-event pick-up (WH15). (Events and keys expire by
 * day-part drops — the shared partition upkeep, WC-55.)
 */
export function createRetentionInstagramWebhookEventRepository(
  databaseHandle: WorkerDatabaseHandle,
): InstagramWebhookEventRepository {
  assertWorkerDatabaseContext(['global_retention_cleanup']);
  return new InstagramWebhookEventRepository(databaseHandle);
}

/**
 * Instagram's {@link ChannelInboundBacklogPort} (fix-dm-engine-hardening AU3): her stored webhook
 * events that still wait, read in the run engine's transaction.
 *
 * @remarks
 * Notes: stateless — the app container wires it into the run engine's `inboundBacklogPorts`.
 */
export const instagramInboundBacklogPort: ChannelInboundBacklogPort = {
  hasWaitingContactEventBefore: ({ databaseHandle, organizationId, contactId, occurredBefore }) =>
    new InstagramWebhookEventRepository(
      databaseHandle as RequestScopedPostgresDatabase,
    ).hasWaitingContactEventBefore({ organizationId, contactId, occurredBefore }),
};

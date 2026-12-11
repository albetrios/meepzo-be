import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  gt,
  gte,
  inArray,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  type RequestScopedPostgresDatabase,
  assertWorkerDatabaseContext,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import { countWithCap } from '@/infrastructure/database/utils/capped-count.util.js';
import {
  databaseNowTimestamp,
  databaseUpdatedAtTimestamp,
} from '@/shared/utils/infrastructure/database-timestamp.util.js';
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
import { automation_runs } from '@/domains/app/sub-domains/automation/automation-run/automation-run.schema.js';
import { CONTACT_SEARCH_STATEMENT_TIMEOUT_MS } from './contact.constants.js';
import { contacts } from './contact.schema.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { contact_activities } from './contact-activity.schema.js';
import { contact_property_values } from './contact-property/contact-property.schema.js';
import { contact_tag_counts } from './contact-tag-count.schema.js';
import { contact_tag_count_deltas } from './contact-tag-count-delta.schema.js';
import { newestOpenRunAutomationJoin } from './contact-open-run.repository.js';
import { env } from '@/shared/config/env.config.js';
import type { ContactFilter, ContactRepositoryListQuery } from './contact.types.js';

/** `updated_at` for every change of a contact — never before the row's `created_at`. */
const contactUpdatedAtTimestamp = databaseUpdatedAtTimestamp(contacts.created_at);

/** The contact's activity row (1:1, S5): every read of a live contact joins it. */
const CONTACT_ACTIVITY_JOIN = and(
  eq(contact_activities.organization_id, contacts.organization_id),
  eq(contact_activities.contact_id, contacts.id),
);

/** The activity columns a {@link ContactRow} carries beside the contact's own. */
const CONTACT_ACTIVITY_COLUMNS = {
  last_message_received_at: contact_activities.last_message_received_at,
  last_direct_message_received_at: contact_activities.last_direct_message_received_at,
  ad_conversation_started_at: contact_activities.ad_conversation_started_at,
  last_message_sent_at: contact_activities.last_message_sent_at,
  last_opening_message_at: contact_activities.last_opening_message_at,
  first_message_at: contact_activities.first_message_at,
  last_comment_at: contact_activities.last_comment_at,
  comment_count: contact_activities.comment_count,
  last_story_activity_at: contact_activities.last_story_activity_at,
  last_broadcast_at: contact_activities.last_broadcast_at,
};

/** A live contact's columns: its own and its activity row's (S5). */
const CONTACT_ROW_COLUMNS = { ...getTableColumns(contacts), ...CONTACT_ACTIVITY_COLUMNS };

/** Her first run's automation, read with the contact (a deleted one too — its row stays until purged). */
const FIRST_AUTOMATION_JOIN = and(
  eq(automations.organization_id, contacts.organization_id),
  eq(automations.id, contacts.first_automation_id),
);

/**
 * The automation of her newest open run (feat-audience CT8) — read through the left lateral join of
 * {@link newestOpenRunAutomationJoin}; both `null` when she holds no open run.
 */
const CURRENT_AUTOMATION_COLUMNS = {
  current_automation_public_id: newestOpenRunAutomationJoin.public_id,
  current_automation_name: newestOpenRunAutomationJoin.name,
};

/** The contact's account (for its public id). */
const CONTACT_CHANNEL_ACCOUNT_JOIN = and(
  eq(channel_accounts.organization_id, contacts.organization_id),
  eq(channel_accounts.id, contacts.channel_account_id),
);

/** One `app.contacts` row alone, as Drizzle reads it. */
export type ContactRecord = typeof contacts.$inferSelect;

/** One `app.contact_activities` row, as Drizzle reads it. */
export type ContactActivityRecord = typeof contact_activities.$inferSelect;

/** A live contact as every read returns it: the contact row and its activity row's times (S5). */
export type ContactRow = ContactRecord &
  Omit<ContactActivityRecord, 'id' | 'contact_id' | 'organization_id' | 'channel_account_id'>;

/**
 * A contact as the routes show it: the row, its account's and first automation's public ids, and
 * the automation of her newest open run (feat-audience CT8).
 */
export type ContactViewRow = ContactRow & {
  /** `cha_…` of the contact's account. */
  channel_account_public_id: string;
  /** `aut_…` of her first run's automation, or `null`. */
  first_automation_public_id: string | null;
  /** `aut_…` of her newest open run's automation, or `null` when she holds no open run. */
  current_automation_public_id: string | null;
  /** That automation's name, or `null`. */
  current_automation_name: string | null;
};

/** A contact list row: the view row and the cursor timestamp. */
export type ContactListRow = ContactViewRow & CursorTimestampRow;

/** The detail's extra reads (CT13). */
export type ContactDetailRow = ContactViewRow & {
  first_automation_name: string | null;
  open_run_count: number;
};

/** One page of the contact list as the repository returns it. */
export interface ContactListPage {
  items: ContactListRow[];
  total: number | null;
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
}

/** The two keys every single-contact statement names: its organization and its internal id. */
export interface ContactKey {
  /** `tenancy.organizations.id`. */
  organizationId: number;
  /** `app.contacts.id`. */
  contactId: number;
}

/** What one processed event writes onto its contact (`recordContactInteraction`, 2.10). */
export interface ContactInteractionValues {
  organizationId: number;
  channelAccountId: number;
  instagramUserId: string;
  /** Set when given; an event without one never blanks the stored username. */
  username: string | null;
  occurredAt: Date;
  /** `true` on a DM, story reply or button click — they also move `last_direct_message_received_at`. */
  isDirectMessage: boolean;
}

/** The profile columns one profile read or follow check sets; `undefined` leaves a column as is. */
export interface ContactProfileValues {
  username?: string;
  full_name?: string | null;
  profile_picture_url?: string | null;
  followers_count?: number | null;
  is_following_account?: boolean;
  follow_checked_at?: Date;
  /** Whether the account follows her (feat-audience CT11); only a `true` / `false` is ever set. */
  is_followed_by_account?: boolean;
}

/** One tag count change: `delta` contacts more (positive) or fewer (negative) hold `tag`. */
export interface ContactTagCountDelta {
  tag: string;
  delta: number;
}

/**
 * The list's search expression — username, full name, email and phone in one string. It is
 * `idx_contacts_search_trgm`'s expression verbatim (led by the account, S6), so the trigram index
 * serves `q` (CT12).
 */
const CONTACT_SEARCH_EXPRESSION = sql`(coalesce(${contacts.username}, '') || ' ' || coalesce(${contacts.full_name}, '') || ' ' || coalesce(${contacts.email}, '') || ' ' || coalesce(${contacts.phone}, ''))`;

/** The live-contact guard every write carries: an erased contact is never changed (CT2). */
const LIVE_CONTACT = isNull(contacts.deleted_at);

/**
 * The contact filter's `WHERE` part (`undefined` = no filter) as the audience filter port builds it
 * (feat-audience CTC4) — named here so the contact types and service carry it without importing the
 * query builder.
 */
export type ContactFilterWhere = SQL | undefined;

/**
 * A bulk selection's filter as the repository takes it (feat-audience CTC5): the flat filters and
 * the condition tree as SQL (the audience filter port's), and the list's own `q`.
 */
export interface ContactBulkFilterSql {
  where: ContactFilterWhere;
  q: string | undefined;
}

/**
 * A bulk selection as the count and a delete's snapshot read it (route 21, CT7; feat-audience
 * AU-D34): the account, and the named ids or the filter.
 */
export interface ContactBulkSelection {
  organizationId: number;
  channelAccountId: number;
  contactPublicIds: readonly string[] | null;
  filter: ContactBulkFilterSql | null;
}

/**
 * What a tag or pause piece's lock picks by (WC-36): the selection, the cursor's id and the piece
 * size.
 */
export interface ContactBulkPieceSelection extends ContactBulkSelection {
  afterContactId: number;
  limit: number;
}

/**
 * One contact as the CSV export reads her (feat-audience CE5, CTC18): her internal id (the page's
 * cursor) and the fixed columns' sources — her row's identity fields, tags and arrival, her activity
 * row's last message and comment count. Never the note, the Instagram user id or the picture link.
 */
export interface ContactExportRecord {
  id: number;
  username: string | null;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  followers_count: number | null;
  is_following_account: boolean | null;
  is_followed_by_account: boolean | null;
  tags: string[];
  came_in_via: string | null;
  first_seen_at: Date;
  last_message_received_at: Date;
  comment_count: number;
}

/**
 * Drizzle access to `app.contacts`, its 1:1 `app.contact_activities` and the per-account
 * `app.contact_tag_counts` (routes-final § 3, 3.A.3; scale review S5–S7): the list (route 18), the
 * detail (19), the owner's changes (20), the bulk selection count (21), the tag list (22), the erase
 * (23) and the writes event processing and the run engine make through the contact service.
 *
 * @remarks
 * - **Algorithm:** every statement names `organization_id`, and a single-contact statement the
 *   internal `id` too, so tenant isolation does not rest on RLS alone. Every read of a live contact
 *   inner-joins its activity row (deleted by the erase, so the join reads live contacts only); every
 *   contact write carries `deleted_at IS NULL` and returns the changed row, or `null` when there was
 *   none. The interaction upsert keys on the unique `(organization_id, channel_account_id,
 *   instagram_user_id)` index (CT18); `xmax = 0` tells an insert from an update; the contact row is
 *   rewritten only when the username changes — the times go to the activity row (S5).
 * - **Failure modes:** a value that breaks a CHECK throws Postgres 23514 — the service normalises
 *   every value first. A search page over {@link CONTACT_SEARCH_STATEMENT_TIMEOUT_MS} is cancelled
 *   (57014, S6).
 * - **Side effects:** reads `app.channel_accounts` (the account's public id), `app.automations` (her
 *   first automation), `app.automation_runs` (the open-run count and every run's count) and
 *   `app.automation_run_open_keys` (her newest open run's automation, through
 *   `contact-open-run.repository.ts`) — join-only uses inside the app domain; writes the three
 *   contact tables only.
 * - **Notes:** HTTP paths run inside the caller's `withAppDatabaseContext`; event processing binds
 *   its job's handle through {@link createWorkerContactRepository}.
 */
export class ContactRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /**
   * The organization's channel account with this public id (any status — a revoked account's
   * contacts stay), or `null`: routes 18, 21 and 22 name it (CT2).
   */
  async findChannelAccountId({
    organizationId,
    channelAccountPublicId,
  }: {
    organizationId: number;
    channelAccountPublicId: string;
  }): Promise<number | null> {
    const rows = await this.db()
      .select({ id: channel_accounts.id })
      .from(channel_accounts)
      .where(
        and(
          eq(channel_accounts.organization_id, organizationId),
          eq(channel_accounts.public_id, channelAccountPublicId),
        ),
      )
      .limit(1);
    return rows[0]?.id ?? null;
  }

  /**
   * One page of one account's live contacts (route 18, CT2, CT12): the filters, `q` over the trigram
   * expression under its own statement timeout (S6), the keyset sort (`last_message_received_at` on
   * the activity row's index, `first_seen_at` and `username` on the contact's) and, on the first page,
   * the capped total.
   */
  async list({
    organizationId,
    query,
  }: {
    organizationId: number;
    query: ContactRepositoryListQuery;
  }): Promise<ContactListPage> {
    const where = and(
      eq(contacts.organization_id, organizationId),
      eq(contacts.channel_account_id, query.channelAccountId),
      LIVE_CONTACT,
      query.filterWhere,
      this.searchCondition(query.q),
    );
    const sortColumn = {
      last_message_received_at: contact_activities.last_message_received_at,
      first_seen_at: contacts.first_seen_at,
      username: contacts.username,
    }[query.sort];
    const { orderBy, cursorCondition, sortValueFor, filterFingerprint } =
      resolveKeysetSort<ContactListRow>({
        columns: {
          last_message_received_at: {
            column: contact_activities.last_message_received_at,
            kind: 'created_at',
          },
          first_seen_at: { column: contacts.first_seen_at, kind: 'created_at' },
          username: {
            column: contacts.username,
            kind: 'text',
            nulls: 'last',
            getSortValue: (row) => row.username,
          },
        },
        idColumn:
          query.sort === 'last_message_received_at' ? contact_activities.contact_id : contacts.id,
        defaultSort: 'last_message_received_at',
        sort: query.sort,
        order: query.order,
        q: query.q,
        filters: {
          channel_account_id: query.channelAccountId,
          ...this.filterFingerprintParts(query),
        },
        after: query.after,
      });
    // The search and the condition tree run under the 2 s timeout (S6, feat-audience CT13).
    if (query.q !== undefined || query.conditionsText !== undefined) {
      await this.db().execute(
        sql`SET LOCAL statement_timeout = ${sql.raw(String(CONTACT_SEARCH_STATEMENT_TIMEOUT_MS))}`,
      );
    }
    const rows = (await this.db()
      .select({
        ...CONTACT_ROW_COLUMNS,
        channel_account_public_id: channel_accounts.public_id,
        first_automation_public_id: automations.public_id,
        ...CURRENT_AUTOMATION_COLUMNS,
        // The time sorts keyset on their own column; the username sort on created_at (unused).
        cursor_created_at: cursorTimestampSelection(
          query.sort === 'username' ? contacts.created_at : sortColumn,
        ),
      })
      .from(contacts)
      .innerJoin(contact_activities, CONTACT_ACTIVITY_JOIN)
      .innerJoin(channel_accounts, CONTACT_CHANNEL_ACCOUNT_JOIN)
      .leftJoin(automations, FIRST_AUTOMATION_JOIN)
      // One probe of her open keys per page row (feat-audience CT8).
      .leftJoinLateral(newestOpenRunAutomationJoin, sql`true`)
      .where(
        and(
          where,
          // The activity row's copy of the account, so its sort index reads one account (S5).
          eq(contact_activities.organization_id, organizationId),
          eq(contact_activities.channel_account_id, query.channelAccountId),
          cursorCondition,
        ),
      )
      .orderBy(...orderBy)
      .limit(query.limit + 1)) as ContactListRow[];
    const page = finishKeysetPage({
      rows,
      args: { limit: query.limit, sortValueFor, filterFingerprint },
    });
    const total =
      query.after === undefined
        ? await countWithCap({
            database: this.db(),
            table: contacts,
            where,
            joins: [{ table: contact_activities, on: CONTACT_ACTIVITY_JOIN }],
          })
        : null;
    return { ...page, total };
  }

  /**
   * The filters' values for the cursor fingerprint (a cursor never crosses filter sets): every flat
   * filter — the tag mode, the follower range and `is_followed_by_account` included (feat-audience
   * CT5, CT6, CT11) — and the raw `conditions` text (feat-audience CT14).
   */
  private filterFingerprintParts(query: ContactFilter): Record<string, unknown> {
    return {
      tags: query.tags,
      tags_match: query.tagsMatch ?? null,
      followers_min: query.followersMin ?? null,
      followers_max: query.followersMax ?? null,
      has_email: query.hasEmail ?? null,
      has_phone: query.hasPhone ?? null,
      is_following_account: query.isFollowingAccount ?? null,
      is_followed_by_account: query.isFollowedByAccount ?? null,
      first_seen_from: query.firstSeenFrom?.toISOString() ?? null,
      first_seen_to: query.firstSeenTo?.toISOString() ?? null,
      automation_id: query.automationPublicId ?? null,
      is_opted_out: query.isOptedOut ?? null,
      is_automations_paused: query.isAutomationsPaused ?? null,
      came_in_via: query.cameInVia,
      first_automation_id: query.firstAutomationPublicId ?? null,
      is_in_automation: query.isInAutomation ?? null,
      is_unread: query.isUnread ?? null,
      assignee: query.assignee ?? null,
      is_window_open: query.isWindowOpen ?? null,
      conditions: query.conditionsText ?? null,
    };
  }

  /**
   * The list's own filter, `q` over the trigram expression (S6) — the only filter left here: the
   * others are the condition language's, built by the audience filter port (feat-audience CT3).
   */
  private searchCondition(q: string | undefined): SQL | undefined {
    return buildSearchCondition({ columns: [CONTACT_SEARCH_EXPRESSION], q, everyWord: true });
  }

  /**
   * The live contacts of one account a bulk selection matches (route 21, CT7): the named ids
   * (`con_…`), or every match of the filter — its SQL built by the audience filter port, and `q` —
   * over the contact and her activity row, which the caller joins (feat-audience CT13). The one
   * condition the count and a delete's snapshot share, so the snapshot holds what was counted.
   */
  private bulkSelectionCondition({
    organizationId,
    channelAccountId,
    contactPublicIds,
    filter,
  }: ContactBulkSelection): SQL | undefined {
    return and(
      eq(contacts.organization_id, organizationId),
      eq(contacts.channel_account_id, channelAccountId),
      LIVE_CONTACT,
      contactPublicIds === null ? undefined : inArray(contacts.public_id, [...contactPublicIds]),
      filter?.where,
      this.searchCondition(filter?.q),
    );
  }

  /**
   * How many live contacts of one account a bulk action selects (route 21, CT7), counted up to
   * `cap`: the named ids (`con_…`), or every match of the filter — its SQL built by the audience
   * filter port, and `q` — over the contact and her activity row (feat-audience CT13).
   */
  async countBulkSelection({
    cap,
    ...selection
  }: ContactBulkSelection & { cap: number }): Promise<number> {
    return countWithCap({
      database: this.db(),
      table: contacts,
      where: this.bulkSelectionCondition(selection),
      cap,
      joins: [{ table: contact_activities, on: CONTACT_ACTIVITY_JOIN }],
    });
  }

  /**
   * A bulk delete's snapshot at the click (feat-audience AU-D34): an `ARRAY(SELECT …)` expression of
   * the internal ids of the live contacts the selection matches — exactly as
   * {@link countBulkSelection} counts them — ascending, at most `limit`. Not run here: the action
   * row's insert stores it, so the matched set is read and kept in that one statement.
   */
  bulkSelectionIdArray({ limit, ...selection }: ContactBulkSelection & { limit: number }): SQL {
    const matched = this.db()
      .select({ id: contacts.id })
      .from(contacts)
      .innerJoin(contact_activities, CONTACT_ACTIVITY_JOIN)
      .where(this.bulkSelectionCondition(selection))
      .orderBy(asc(contacts.id))
      .limit(limit);
    return sql`ARRAY(${matched})`;
  }

  /**
   * One piece of a bulk action (WC-36, CT7): up to `limit` live contacts of the account after the
   * cursor's id, in id order, selected by the named ids or the filter as {@link countBulkSelection}
   * counts them — joined to her activity row, which a condition may read — and locks those contact
   * rows `FOR NO KEY UPDATE` for the piece's commit (the contact lock first — the lock order; the
   * activity row is read, never locked — feat-audience CT13). The joined pick is a subquery and the
   * outer lock reads `app.contacts` alone: Postgres refuses a schema-qualified `FOR … OF` (the
   * conversation repository's pattern). The pick is read as `= any(array(…))`, which Postgres runs
   * once: as `in (…)` with its limit it became a semi-join that re-ran the pick for every contact —
   * under the row-security role, before the tables had statistics, 1,200 contacts took 0.6–20 s and
   * hit the statement timeout; this form takes about 1 ms (feat-audience push fix).
   */
  async lockBulkPiece(
    piece: ContactBulkPieceSelection,
  ): Promise<Array<Pick<ContactRow, 'id' | 'public_id' | 'tags' | 'automations_off_at'>>> {
    return this.db()
      .select({
        id: contacts.id,
        public_id: contacts.public_id,
        tags: contacts.tags,
        automations_off_at: contacts.automations_off_at,
      })
      .from(contacts)
      .where(
        and(
          eq(contacts.organization_id, piece.organizationId),
          LIVE_CONTACT,
          sql`${contacts.id} = any(array(${this.pickBulkPieceIds(piece)}))`,
        ),
      )
      .orderBy(asc(contacts.id))
      .for('no key update');
  }

  /**
   * One piece of a bulk delete (feat-audience CB5, AU-D34): of the snapshot ids the piece picked,
   * the contacts still live and still of the organization and the account, locked `FOR UPDATE` in
   * id order — the single erase's own lock ({@link lockLiveByPublicId}), so a racing write or run
   * waits and then finds her erased. No filter is read: an erased contact is never locked (live
   * only), so a repeated piece erases nobody twice.
   */
  async lockBulkDeletePiece({
    organizationId,
    channelAccountId,
    contactIds,
  }: {
    organizationId: number;
    channelAccountId: number;
    contactIds: readonly number[];
  }): Promise<Array<Pick<ContactRecord, 'id' | 'public_id' | 'instagram_user_id' | 'tags'>>> {
    if (contactIds.length === 0) return [];
    return this.db()
      .select({
        id: contacts.id,
        public_id: contacts.public_id,
        instagram_user_id: contacts.instagram_user_id,
        tags: contacts.tags,
      })
      .from(contacts)
      .where(
        and(
          eq(contacts.organization_id, organizationId),
          eq(contacts.channel_account_id, channelAccountId),
          LIVE_CONTACT,
          inArray(contacts.id, [...contactIds]),
        ),
      )
      .orderBy(asc(contacts.id))
      .for('update');
  }

  /**
   * A tag or pause piece's pick (WC-36, feat-audience CT13): the ids of up to `limit` live contacts
   * of the account after the cursor's id, in id order, by the named ids or the filter and `q` —
   * joined to her activity row. A subquery: the caller locks `app.contacts` alone.
   */
  private pickBulkPieceIds({
    organizationId,
    channelAccountId,
    contactPublicIds,
    filter,
    afterContactId,
    limit,
  }: ContactBulkPieceSelection) {
    return this.db()
      .select({ id: contacts.id })
      .from(contacts)
      .innerJoin(contact_activities, CONTACT_ACTIVITY_JOIN)
      .where(
        and(
          eq(contacts.organization_id, organizationId),
          eq(contacts.channel_account_id, channelAccountId),
          LIVE_CONTACT,
          gt(contacts.id, afterContactId),
          contactPublicIds === null
            ? undefined
            : inArray(contacts.public_id, [...contactPublicIds]),
          filter?.where,
          this.searchCondition(filter?.q),
        ),
      )
      .orderBy(asc(contacts.id))
      .limit(limit);
  }

  /**
   * One page of the CSV export (feat-audience CE4, CTC18): up to `limit` live contacts of the account
   * after the cursor's id, in internal-key order, selected by the named ids or the filter and `q` as
   * a bulk piece picks them (the list's set — her activity row joined, which a condition may read),
   * with the columns the export writes. A read, no lock.
   */
  async listExportPage({
    organizationId,
    channelAccountId,
    contactPublicIds,
    filter,
    afterContactId,
    limit,
  }: ContactBulkPieceSelection): Promise<ContactExportRecord[]> {
    return this.db()
      .select({
        id: contacts.id,
        username: contacts.username,
        full_name: contacts.full_name,
        email: contacts.email,
        phone: contacts.phone,
        followers_count: contacts.followers_count,
        is_following_account: contacts.is_following_account,
        is_followed_by_account: contacts.is_followed_by_account,
        tags: contacts.tags,
        came_in_via: contacts.came_in_via,
        first_seen_at: contacts.first_seen_at,
        last_message_received_at: contact_activities.last_message_received_at,
        comment_count: contact_activities.comment_count,
      })
      .from(contacts)
      .innerJoin(contact_activities, CONTACT_ACTIVITY_JOIN)
      .where(
        and(
          eq(contacts.organization_id, organizationId),
          eq(contacts.channel_account_id, channelAccountId),
          LIVE_CONTACT,
          gt(contacts.id, afterContactId),
          contactPublicIds === null
            ? undefined
            : inArray(contacts.public_id, [...contactPublicIds]),
          filter?.where,
          this.searchCondition(filter?.q),
        ),
      )
      .orderBy(asc(contacts.id))
      .limit(limit);
  }

  /**
   * The database's clock (`now()` — the unit's start time) as ISO 8601 UTC with its microseconds: a
   * bulk delete's click time (feat-audience CB5), kept on its row and job as when its snapshot was
   * taken (AU-D34) — on one clock and at full precision, never a drifting server's.
   */
  async readDatabaseNow(): Promise<string> {
    const result = await this.db().execute(
      sql`SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS now`,
    );
    const [row] = (
      Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])
    ) as { now: string }[];
    if (row === undefined) throw new Error('now() answered no row');
    return row.now;
  }

  /** The internal id of the organization's contact by public id (a bulk job's cursor), or `null`. */
  async findIdByPublicId({
    organizationId,
    contactPublicId,
  }: {
    organizationId: number;
    contactPublicId: string;
  }): Promise<number | null> {
    const [row] = await this.db()
      .select({ id: contacts.id })
      .from(contacts)
      .where(
        and(eq(contacts.organization_id, organizationId), eq(contacts.public_id, contactPublicId)),
      )
      .limit(1);
    return row?.id ?? null;
  }

  /**
   * The organization's live contact's internal id and channel by public id (routes 24–26), or `null`
   * when absent, another organization's or erased.
   */
  async findLiveKeyByPublicId({
    organizationId,
    contactPublicId,
  }: {
    organizationId: number;
    contactPublicId: string;
  }): Promise<{
    id: number;
    channel: string;
    channelAccountId: number;
    instagramUserId: string | null;
  } | null> {
    const [row] = await this.db()
      .select({
        id: contacts.id,
        channel: contacts.channel,
        channelAccountId: contacts.channel_account_id,
        instagramUserId: contacts.instagram_user_id,
      })
      .from(contacts)
      .where(
        and(
          eq(contacts.organization_id, organizationId),
          eq(contacts.public_id, contactPublicId),
          LIVE_CONTACT,
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /**
   * The organization's live contact's limits as an automation test reads them (feat-never-silent
   * AT3): her id, whether the owner paused automations for her and whether she opted out — or `null`.
   */
  async findAutomationTestFlagsByPublicId({
    organizationId,
    contactPublicId,
  }: {
    organizationId: number;
    contactPublicId: string;
  }): Promise<{ id: number; isPaused: boolean; isOptedOut: boolean } | null> {
    const [row] = await this.db()
      .select({
        id: contacts.id,
        automationsOffAt: contacts.automations_off_at,
        optedOutAt: contacts.opted_out_at,
      })
      .from(contacts)
      .where(
        and(
          eq(contacts.organization_id, organizationId),
          eq(contacts.public_id, contactPublicId),
          LIVE_CONTACT,
        ),
      )
      .limit(1);
    if (row === undefined) return null;
    return {
      id: row.id,
      isPaused: row.automationsOffAt !== null,
      isOptedOut: row.optedOutAt !== null,
    };
  }

  /**
   * The organization's live contact with this public id as the routes show it (route 19, CT13): the
   * view row — the automation of her newest open run included (feat-audience CT8) — her first
   * automation's name and how many of her runs are open. `null` when absent, another
   * organization's or erased.
   */
  async findDetailByPublicId({
    organizationId,
    contactPublicId,
  }: {
    organizationId: number;
    contactPublicId: string;
  }): Promise<ContactDetailRow | null> {
    const openRunCount = this.db()
      .select({ value: count() })
      .from(automation_runs)
      .where(
        and(
          eq(automation_runs.organization_id, contacts.organization_id),
          eq(automation_runs.contact_id, contacts.id),
          inArray(automation_runs.status, ['running', 'waiting']),
        ),
      );
    const rows = await this.db()
      .select({
        ...CONTACT_ROW_COLUMNS,
        channel_account_public_id: channel_accounts.public_id,
        first_automation_public_id: automations.public_id,
        first_automation_name: automations.name,
        open_run_count: sql<number>`(${openRunCount})::integer`,
        ...CURRENT_AUTOMATION_COLUMNS,
      })
      .from(contacts)
      .innerJoin(contact_activities, CONTACT_ACTIVITY_JOIN)
      .innerJoin(channel_accounts, CONTACT_CHANNEL_ACCOUNT_JOIN)
      .leftJoin(automations, FIRST_AUTOMATION_JOIN)
      .leftJoinLateral(newestOpenRunAutomationJoin, sql`true`)
      .where(
        and(
          eq(contacts.organization_id, organizationId),
          eq(contacts.public_id, contactPublicId),
          LIVE_CONTACT,
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /**
   * How many runs each contact has stored, whatever their status (feat-audience CT10, CTC12 — the
   * detail's and the export's `automations_triggered`): contact id → count; a contact with none is
   * absent.
   *
   * @remarks
   * One grouped `count(*)` over `app.automation_runs` by `(organization_id, contact_id)` — the
   * leading columns of `idx_automation_runs_contact`, the index the detail's `open_run_count` reads
   * too; no split key, so every month part is probed through its copy of the index. Read at
   * request time from the stored rows, so the count shrinks as run parts are dropped (about 3–6
   * months, AU-D13).
   */
  async countAutomationRunsByContact({
    organizationId,
    contactIds,
  }: {
    organizationId: number;
    contactIds: readonly number[];
  }): Promise<ReadonlyMap<number, number>> {
    if (contactIds.length === 0) return new Map();
    const rows = await this.db()
      .select({ contactId: automation_runs.contact_id, runCount: count() })
      .from(automation_runs)
      .where(
        and(
          eq(automation_runs.organization_id, organizationId),
          inArray(automation_runs.contact_id, [...contactIds]),
        ),
      )
      .groupBy(automation_runs.contact_id);
    return new Map(rows.map((row) => [row.contactId, row.runCount]));
  }

  /**
   * The organization's live contact with this public id, locked for a change: `FOR UPDATE` for the
   * erase (route 23, so a racing write waits and then finds it erased), `FOR NO KEY UPDATE` for the
   * owner's change (route 20 — it waits for an erase but never for the run engine's `KEY SHARE`).
   * `null` when absent, another organization's or already erased.
   */
  async lockLiveByPublicId({
    organizationId,
    contactPublicId,
    strength = 'update',
  }: {
    organizationId: number;
    contactPublicId: string;
    strength?: 'update' | 'no key update';
  }): Promise<ContactRow | null> {
    // The lock names `app.contacts` alone (Postgres refuses a schema-qualified `FOR … OF`), then the
    // locked row is read with its activity row.
    const locked = await this.db()
      .select({ id: contacts.id })
      .from(contacts)
      .where(
        and(
          eq(contacts.organization_id, organizationId),
          eq(contacts.public_id, contactPublicId),
          LIVE_CONTACT,
        ),
      )
      .limit(1)
      .for(strength);
    const contactId = locked[0]?.id;
    return contactId === undefined ? null : this.findLiveById({ organizationId, contactId });
  }

  /**
   * Locks the account's live contact with this provider person id `FOR UPDATE` (intake's first
   * lock, WH26) and answers its id, or `null` when she has none (new, or erased meanwhile — the lock
   * waits for an erase that holds her, then finds nothing).
   */
  async lockLiveIdByInstagramUserId({
    organizationId,
    channelAccountId,
    instagramUserId,
  }: {
    organizationId: number;
    channelAccountId: number;
    instagramUserId: string;
  }): Promise<number | null> {
    const locked = await this.db()
      .select({ id: contacts.id })
      .from(contacts)
      .where(
        and(
          eq(contacts.organization_id, organizationId),
          eq(contacts.channel_account_id, channelAccountId),
          eq(contacts.instagram_user_id, instagramUserId),
          LIVE_CONTACT,
        ),
      )
      .limit(1)
      .for('update');
    return locked[0]?.id ?? null;
  }

  /**
   * Erases the contact in place (route 23, CT11): `deleted_at` set and every personal column cleared
   * — the provider id, username, full name, picture, followers, the follow status, whether the
   * account follows her (feat-audience CT12), email and phone with their times, tags, the note, the
   * opt-out, the pause and the came-in ref — and her activity
   * row and her custom property values deleted (her activity and her values are personal data too;
   * the contact row stays, so the values' foreign-key cascade never fires — feat-audience CT12,
   * CP12). `first_automation_id`, `came_in_via` and `channel` stay. Returns the erased row, or
   * `null` when it was already erased.
   */
  async erase({ organizationId, contactId }: ContactKey): Promise<ContactRecord | null> {
    const rows = await this.db()
      .update(contacts)
      .set({
        instagram_user_id: null,
        username: null,
        full_name: null,
        profile_picture_url: null,
        followers_count: null,
        is_following_account: null,
        follow_checked_at: null,
        is_followed_by_account: null,
        email: null,
        email_collected_at: null,
        phone: null,
        phone_collected_at: null,
        tags: [],
        note: null,
        opted_out_at: null,
        automations_off_at: null,
        automations_off_by_user_id: null,
        came_in_ref: null,
        deleted_at: databaseNowTimestamp,
        updated_at: contactUpdatedAtTimestamp,
      })
      .where(
        and(eq(contacts.organization_id, organizationId), eq(contacts.id, contactId), LIVE_CONTACT),
      )
      .returning();
    const erased = rows[0] ?? null;
    if (erased !== null) {
      await this.db()
        .delete(contact_activities)
        .where(
          and(
            eq(contact_activities.organization_id, organizationId),
            eq(contact_activities.contact_id, contactId),
          ),
        );
      await this.db()
        .delete(contact_property_values)
        .where(
          and(
            eq(contact_property_values.organization_id, organizationId),
            eq(contact_property_values.contact_id, contactId),
          ),
        );
    }
    return erased;
  }

  /**
   * How many live contacts of the account saved an email or a phone in `[since, until]` — the
   * grouped "new contact details" note's count (feat-instagram-dm-sending UN13, WC-63).
   */
  async countWithDetailsLeftBetween({
    organizationId,
    channelAccountId,
    since,
    until,
  }: {
    organizationId: number;
    channelAccountId: number;
    since: Date;
    until: Date;
  }): Promise<number> {
    const [row] = await this.db()
      .select({ count: sql<number>`count(*)::int` })
      .from(contacts)
      .where(
        and(
          eq(contacts.organization_id, organizationId),
          eq(contacts.channel_account_id, channelAccountId),
          isNull(contacts.deleted_at),
          or(
            and(gte(contacts.email_collected_at, since), lte(contacts.email_collected_at, until)),
            and(gte(contacts.phone_collected_at, since), lte(contacts.phone_collected_at, until)),
          ),
        ),
      );
    return row?.count ?? 0;
  }

  /**
   * The account's live contact with this Instagram username (feat-instagram-engage IM1 — a mention
   * names its writer by username only), the oldest when two share it; `null` when none.
   */
  async findLiveByUsername({
    organizationId,
    channelAccountId,
    username,
  }: {
    organizationId: number;
    channelAccountId: number;
    username: string;
  }): Promise<ContactRow | null> {
    const rows = await this.db()
      .select(CONTACT_ROW_COLUMNS)
      .from(contacts)
      .innerJoin(contact_activities, CONTACT_ACTIVITY_JOIN)
      .where(
        and(
          eq(contacts.organization_id, organizationId),
          eq(contacts.channel_account_id, channelAccountId),
          eq(contacts.username, username),
          LIVE_CONTACT,
        ),
      )
      .orderBy(contacts.id)
      .limit(1);
    return rows[0] ?? null;
  }

  /** The organization's live contact with this internal id, or `null` once erased (`findLiveContact`). */
  async findLiveById({ organizationId, contactId }: ContactKey): Promise<ContactRow | null> {
    const rows = await this.db()
      .select(CONTACT_ROW_COLUMNS)
      .from(contacts)
      .innerJoin(contact_activities, CONTACT_ACTIVITY_JOIN)
      .where(
        and(eq(contacts.organization_id, organizationId), eq(contacts.id, contactId), LIVE_CONTACT),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /**
   * The organization's live contact with this internal id, its contact row locked until the unit
   * ends. `FOR KEY SHARE` by default (`lockLiveContact`): the erase's `FOR UPDATE` waits for it and
   * then clears what the unit wrote; a unit that meets an erase waits and gets `null`. Two units of
   * one contact never block each other, nor does the owner's `NO KEY UPDATE`. `FOR NO KEY UPDATE`
   * for a read-modify-write of her row (the run's tag step, B-03): it queues behind the owner's
   * change (route 20) and a bulk piece, so the row it reads is the row it writes over.
   */
  async lockLiveById({
    organizationId,
    contactId,
    strength = 'key share',
  }: ContactKey & { strength?: 'key share' | 'no key update' }): Promise<ContactRow | null> {
    const locked = await this.db()
      .select({ id: contacts.id })
      .from(contacts)
      .where(
        and(eq(contacts.organization_id, organizationId), eq(contacts.id, contactId), LIVE_CONTACT),
      )
      .limit(1)
      .for(strength);
    return locked.length === 0 ? null : this.findLiveById({ organizationId, contactId });
  }

  /**
   * Takes her contact row `FOR NO KEY UPDATE SKIP LOCKED` until the unit ends (the fast claim, plan
   * §30.2 step 2): two fast claims of one person never run side by side, while the event units'
   * `FOR KEY SHARE` is never blocked. Answers `false` when another unit holds it (or she is gone).
   */
  async lockForFastSend({ organizationId, contactId }: ContactKey): Promise<boolean> {
    const locked = await this.db()
      .select({ id: contacts.id })
      .from(contacts)
      .where(
        and(eq(contacts.organization_id, organizationId), eq(contacts.id, contactId), LIVE_CONTACT),
      )
      .limit(1)
      .for('no key update', { skipLocked: true });
    return locked.length > 0;
  }

  /**
   * Creates the contact of one processed event, or touches the live one (`recordContactInteraction`,
   * CT18, S5): the contact row is inserted, or updated only when the event carries a new username;
   * then its activity row is inserted (a new contact: first-seen = last-message = the event's time)
   * or its times moved forward (`greatest`). A DM, story reply or button click also moves
   * `last_direct_message_received_at`. An erased row holds a `NULL` provider id, so it never matches
   * — the same person's next event creates a fresh contact (CT9).
   */
  async upsertInteraction(
    values: ContactInteractionValues,
  ): Promise<{ contact: ContactRow; isInserted: boolean }> {
    const directMessageAt = values.isDirectMessage ? values.occurredAt : null;
    const rows = await runInsertWithPublicIdentifierRetry({
      insert: () =>
        this.db()
          .insert(contacts)
          .values({
            public_id: generatePublicId('contact'),
            organization_id: values.organizationId,
            channel_account_id: values.channelAccountId,
            instagram_user_id: values.instagramUserId,
            username: values.username,
            first_seen_at: values.occurredAt,
          })
          .onConflictDoUpdate({
            target: [
              contacts.organization_id,
              contacts.channel_account_id,
              contacts.instagram_user_id,
            ],
            set: {
              username: sql`coalesce(excluded.username, ${contacts.username})`,
              updated_at: sql`CASE WHEN excluded.username IS NOT NULL AND excluded.username IS DISTINCT FROM ${contacts.username} THEN ${contactUpdatedAtTimestamp} ELSE ${contacts.updated_at} END`,
            },
          })
          .returning({
            ...getTableColumns(contacts),
            // A row the statement inserted has no deleting transaction yet.
            is_inserted: sql<boolean>`(xmax = 0)`,
          }),
    });
    const row = rows[0];
    if (row === undefined) {
      throw new Error('contact upsert returned no row');
    }
    const { is_inserted: isInserted, ...contact } = row;
    const activities = await this.db()
      .insert(contact_activities)
      .values({
        contact_id: contact.id,
        organization_id: values.organizationId,
        channel_account_id: values.channelAccountId,
        last_message_received_at: values.occurredAt,
        last_direct_message_received_at: directMessageAt,
      })
      .onConflictDoUpdate({
        target: [contact_activities.organization_id, contact_activities.contact_id],
        set: {
          // greatest() skips a NULL, so a comment (no DM time) keeps the stored one.
          last_message_received_at: sql`greatest(${contact_activities.last_message_received_at}, excluded.last_message_received_at)`,
          last_direct_message_received_at: sql`greatest(${contact_activities.last_direct_message_received_at}, excluded.last_direct_message_received_at)`,
        },
      })
      .returning();
    const activity = activities[0];
    if (activity === undefined) {
      throw new Error('contact activity upsert returned no row');
    }
    return { contact: mergeContactRow({ contact, activity }), isInserted };
  }

  /** Sets the given profile columns on a live contact (`recordContactProfile`); `null` once erased. */
  async updateProfile({
    organizationId,
    contactId,
    values,
  }: ContactKey & { values: ContactProfileValues }): Promise<ContactRow | null> {
    return this.updateLive({ organizationId, contactId, values });
  }

  /** Saves a collected email and its time on a live contact (`recordContactEmail`); `null` once erased. */
  async recordEmail({
    organizationId,
    contactId,
    email,
    collectedAt,
  }: ContactKey & { email: string; collectedAt: Date }): Promise<ContactRow | null> {
    return this.updateLive({
      organizationId,
      contactId,
      values: { email, email_collected_at: collectedAt },
    });
  }

  /** Saves a collected phone and its time on a live contact (`recordContactPhone`); `null` once erased. */
  async recordPhone({
    organizationId,
    contactId,
    phone,
    collectedAt,
  }: ContactKey & { phone: string; collectedAt: Date }): Promise<ContactRow | null> {
    return this.updateLive({
      organizationId,
      contactId,
      values: { phone, phone_collected_at: collectedAt },
    });
  }

  /** Replaces a live contact's tags (the service merged them); `null` once erased. */
  async replaceTags({
    organizationId,
    contactId,
    tags,
  }: ContactKey & { tags: readonly string[] }): Promise<ContactRow | null> {
    return this.updateLive({ organizationId, contactId, values: { tags: [...tags] } });
  }

  /**
   * The owner's change of one live contact (route 20, the bulk job, CT5): the note, the tags and the
   * pause columns given; `null` once erased.
   */
  async updateOwnerFields({
    organizationId,
    contactId,
    values,
  }: ContactKey & {
    values: Pick<
      PgUpdateSetSource<typeof contacts>,
      'note' | 'tags' | 'automations_off_at' | 'automations_off_by_user_id'
    >;
  }): Promise<ContactRow | null> {
    return this.updateLive({ organizationId, contactId, values });
  }

  /**
   * Sets (`at`) or clears (`null`) her opt-out on a live contact (CT6); `null` once erased. Setting
   * keeps an earlier opt-out time (`coalesce`).
   */
  async setOptedOut({
    organizationId,
    contactId,
    at,
  }: ContactKey & { at: Date | null }): Promise<ContactRow | null> {
    return this.updateLive({
      organizationId,
      contactId,
      values: {
        opted_out_at:
          at === null
            ? null
            : sql`coalesce(${contacts.opted_out_at}, ${at.toISOString()}::timestamptz)`,
      },
    });
  }

  /**
   * Sets the "via" columns of her first run once (`recordContactFirstRun`, CT3): a contact that has
   * one keeps it; `null` once erased.
   */
  async recordFirstRun({
    organizationId,
    contactId,
    automationId,
    cameInVia,
    cameInRef,
  }: ContactKey & {
    automationId: number;
    cameInVia: string;
    cameInRef: string | null;
  }): Promise<ContactRow | null> {
    await this.db()
      .update(contacts)
      .set({
        first_automation_id: automationId,
        came_in_via: cameInVia,
        came_in_ref: cameInRef,
        updated_at: contactUpdatedAtTimestamp,
      })
      .where(
        and(
          eq(contacts.organization_id, organizationId),
          eq(contacts.id, contactId),
          LIVE_CONTACT,
          isNull(contacts.came_in_via),
        ),
      );
    return this.findLiveById({ organizationId, contactId });
  }

  /**
   * One activity of a live contact on its activity row (S5, 3.A.10): each time moves forward only
   * (`greatest`), `first_message_at` is set once, a comment also adds one to `comment_count`.
   * `null` once erased (an erased contact has no activity row).
   */
  async recordActivity({
    organizationId,
    contactId,
    change,
  }: ContactKey & { change: ContactActivityChange }): Promise<ContactRow | null> {
    const rows = await this.db()
      .update(contact_activities)
      .set(activityChangeValues(change))
      .where(
        and(
          eq(contact_activities.organization_id, organizationId),
          eq(contact_activities.contact_id, contactId),
        ),
      )
      .returning({ contact_id: contact_activities.contact_id });
    if (rows.length === 0) return null;
    return this.findLiveById({ organizationId, contactId });
  }

  /**
   * Moves `last_message_sent_at` forward to `sentAt` (`recordContactMessageSent`, `greatest`);
   * `null` once erased.
   */
  async recordMessageSent({
    organizationId,
    contactId,
    sentAt,
  }: ContactKey & { sentAt: Date }): Promise<ContactRow | null> {
    return this.recordActivity({
      organizationId,
      contactId,
      change: { kind: 'message_sent', at: sentAt },
    });
  }

  /**
   * Moves the account's tag counts by the given deltas in the caller's unit (S7): increments upsert,
   * decrements stop at 0, and rows left at 0 are deleted. Tags are applied in A→Z order, so two
   * commits that touch the same tags lock their rows in the same order.
   */
  async applyTagCountDeltas({
    organizationId,
    channelAccountId,
    deltas,
  }: {
    organizationId: number;
    channelAccountId: number;
    deltas: readonly ContactTagCountDelta[];
  }): Promise<void> {
    if (env.BILLING_PERIOD_COUNTERS_ENABLED) {
      // fix-dm-engine-hardening R5 (F14): append, never lock a count row; the fold applies it.
      const changes = deltas.filter((entry) => entry.delta !== 0);
      if (changes.length === 0) return;
      await this.db()
        .insert(contact_tag_count_deltas)
        .values(
          changes.map((entry) => ({
            organization_id: organizationId,
            channel_account_id: channelAccountId,
            tag: entry.tag,
            change: entry.delta,
          })),
        );
      return;
    }
    const sorted = deltas.filter((entry) => entry.delta !== 0).sort(compareTagDeltas);
    const increments = sorted.filter((entry) => entry.delta > 0);
    const decrements = sorted.filter((entry) => entry.delta < 0);
    if (increments.length > 0) {
      await this.db()
        .insert(contact_tag_counts)
        .values(
          increments.map((entry) => ({
            organization_id: organizationId,
            channel_account_id: channelAccountId,
            tag: entry.tag,
            contact_count: entry.delta,
          })),
        )
        .onConflictDoUpdate({
          target: [
            contact_tag_counts.organization_id,
            contact_tag_counts.channel_account_id,
            contact_tag_counts.tag,
          ],
          set: {
            contact_count: sql`${contact_tag_counts.contact_count} + excluded.contact_count`,
          },
        });
    }
    for (const entry of decrements) {
      await this.db()
        .update(contact_tag_counts)
        .set({
          contact_count: sql`greatest(${contact_tag_counts.contact_count} + ${entry.delta}, 0)`,
        })
        .where(
          and(
            eq(contact_tag_counts.organization_id, organizationId),
            eq(contact_tag_counts.channel_account_id, channelAccountId),
            eq(contact_tag_counts.tag, entry.tag),
          ),
        );
    }
    if (decrements.length > 0) {
      await this.db()
        .delete(contact_tag_counts)
        .where(
          and(
            eq(contact_tag_counts.organization_id, organizationId),
            eq(contact_tag_counts.channel_account_id, channelAccountId),
            inArray(
              contact_tag_counts.tag,
              decrements.map((entry) => entry.tag),
            ),
            eq(contact_tag_counts.contact_count, 0),
          ),
        );
    }
  }

  /**
   * One account's tags with their live-contact counts, most first then A→Z (route 22, S7): each
   * tag's folded count plus its pending deltas (fix-instagram-automation-test-run CT3) — a tag with
   * only deltas is listed, a tag whose total is 0 or less is left out. One statement, so one
   * snapshot: the fold moves a delta into its count in one transaction (`DELETE … RETURNING`), and
   * this read sees each change exactly once, before or after the fold. With
   * `BILLING_PERIOD_COUNTERS_ENABLED` off no delta is written and the answer is the counts alone.
   */
  async listTagCounts({
    organizationId,
    channelAccountId,
    limit,
  }: {
    organizationId: number;
    channelAccountId: number;
    limit: number;
  }): Promise<{ tag: string; contact_count: number }[]> {
    const folded = this.db()
      .select({ tag: contact_tag_counts.tag, contact_count: contact_tag_counts.contact_count })
      .from(contact_tag_counts)
      .where(
        and(
          eq(contact_tag_counts.organization_id, organizationId),
          eq(contact_tag_counts.channel_account_id, channelAccountId),
        ),
      )
      .as('folded');
    const pending = this.db()
      .select({
        tag: contact_tag_count_deltas.tag,
        change: sql<number>`sum(${contact_tag_count_deltas.change})::integer`.as('change'),
      })
      .from(contact_tag_count_deltas)
      .where(
        and(
          eq(contact_tag_count_deltas.organization_id, organizationId),
          eq(contact_tag_count_deltas.channel_account_id, channelAccountId),
        ),
      )
      .groupBy(contact_tag_count_deltas.tag)
      .as('pending');
    const tag = sql<string>`coalesce(${folded.tag}, ${pending.tag})`;
    const contactCount = sql<number>`(coalesce(${folded.contact_count}, 0) + coalesce(${pending.change}, 0))::integer`;
    return this.db()
      .select({ tag: tag.as('tag'), contact_count: contactCount.as('contact_count') })
      .from(folded)
      .fullJoin(pending, eq(folded.tag, pending.tag))
      .where(sql`${contactCount} > 0`)
      .orderBy(desc(contactCount), asc(tag))
      .limit(limit);
  }

  /** One guarded update of a live contact, stamping `updated_at`; `null` when it is erased or absent. */
  private async updateLive({
    organizationId,
    contactId,
    values,
  }: ContactKey & { values: PgUpdateSetSource<typeof contacts> }): Promise<ContactRow | null> {
    const rows = await this.db()
      .update(contacts)
      .set({ ...values, updated_at: contactUpdatedAtTimestamp })
      .where(
        and(eq(contacts.organization_id, organizationId), eq(contacts.id, contactId), LIVE_CONTACT),
      )
      .returning({ id: contacts.id });
    if (rows.length === 0) return null;
    return this.findLiveById({ organizationId, contactId });
  }
  /**
   * Folds every pending tag-count delta of the organization into `app.contact_tag_counts`, exactly
   * once (fix-dm-engine-hardening R5): one statement deletes the deltas (`DELETE … RETURNING`), sums
   * them per account and tag, updates the existing counts (never below zero) and inserts the new
   * positive ones; a second statement removes counts that reached zero. Answers the deltas folded.
   */
  async foldTagCountDeltas(organizationId: number): Promise<number> {
    const result = await this.db().execute(sql`
      WITH moved AS (
        DELETE FROM ${contact_tag_count_deltas}
        WHERE ${contact_tag_count_deltas.organization_id} = ${organizationId}
        RETURNING channel_account_id, tag, change
      ),
      summed AS (
        SELECT channel_account_id, tag, sum(change)::int AS change, count(*)::int AS rows_folded
        FROM moved GROUP BY channel_account_id, tag
      ),
      updated AS (
        UPDATE ${contact_tag_counts} AS counts
        SET contact_count = greatest(counts.contact_count + summed.change, 0)
        FROM summed
        WHERE counts.organization_id = ${organizationId}
          AND counts.channel_account_id = summed.channel_account_id
          AND counts.tag = summed.tag
        RETURNING counts.channel_account_id, counts.tag
      ),
      inserted AS (
        INSERT INTO ${contact_tag_counts} (organization_id, channel_account_id, tag, contact_count)
        SELECT ${organizationId}, summed.channel_account_id, summed.tag, summed.change
        FROM summed
        WHERE summed.change > 0
          AND NOT EXISTS (
            SELECT 1 FROM updated
            WHERE updated.channel_account_id = summed.channel_account_id AND updated.tag = summed.tag)
        ON CONFLICT (organization_id, channel_account_id, tag)
        DO UPDATE SET contact_count = ${contact_tag_counts}.contact_count + excluded.contact_count
        RETURNING 1
      )
      SELECT coalesce((SELECT sum(rows_folded) FROM summed), 0)::int AS folded`);
    await this.db()
      .delete(contact_tag_counts)
      .where(
        and(
          eq(contact_tag_counts.organization_id, organizationId),
          eq(contact_tag_counts.contact_count, 0),
        ),
      );
    const [row] = (
      Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])
    ) as { folded: number }[];
    return Number(row?.folded ?? 0);
  }

  /**
   * Recounts one random tag of the organization from its live contacts (the drift repair, CT5):
   * the true count is the live contacts holding the tag minus the deltas still pending for it, so
   * a tag change between the fold and this read is never counted twice. Answers whether it was wrong.
   */
  async recountOneTagCount(organizationId: number): Promise<boolean> {
    const result = await this.db().execute(sql`
      WITH picked AS (
        SELECT id, channel_account_id, tag, contact_count FROM ${contact_tag_counts}
        WHERE organization_id = ${organizationId}
        ORDER BY random() LIMIT 1
      ),
      truth AS (
        SELECT picked.id, picked.contact_count,
          (SELECT count(*)::int FROM ${contacts}
            WHERE ${contacts.organization_id} = ${organizationId}
              AND ${contacts.channel_account_id} = picked.channel_account_id
              AND ${contacts.deleted_at} IS NULL
              AND picked.tag = ANY(${contacts.tags}))
          - (SELECT coalesce(sum(change), 0)::int FROM ${contact_tag_count_deltas}
            WHERE organization_id = ${organizationId}
              AND channel_account_id = picked.channel_account_id
              AND tag = picked.tag) AS true_count
        FROM picked
      )
      UPDATE ${contact_tag_counts} AS counts
      SET contact_count = greatest(truth.true_count, 0)
      FROM truth
      WHERE counts.id = truth.id AND counts.contact_count <> greatest(truth.true_count, 0)
      RETURNING counts.id`);
    const rows = Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? []);
    return rows.length > 0;
  }

  /**
   * The organizations with pending tag-count deltas, after a cursor (the fold's cross-tenant read).
   *
   * @remarks
   * Notes: a soft-deleted organization's deltas are left out — its own scope can no longer see
   * them (the fold would fail every round), and they go with its hard delete (`CASCADE`).
   */
  async listOrganizationsWithTagCountDeltas({
    afterOrganizationId,
    limit,
  }: {
    afterOrganizationId: number;
    limit: number;
  }): Promise<{ organizationId: number; organizationPublicId: string }[]> {
    return this.db()
      .selectDistinct({
        organizationId: contact_tag_count_deltas.organization_id,
        organizationPublicId: organizations.public_id,
      })
      .from(contact_tag_count_deltas)
      .innerJoin(organizations, eq(organizations.id, contact_tag_count_deltas.organization_id))
      .where(
        and(
          sql`${contact_tag_count_deltas.organization_id} > ${afterOrganizationId}`,
          isNull(organizations.deleted_at),
        ),
      )
      .orderBy(asc(contact_tag_count_deltas.organization_id))
      .limit(limit);
  }
}

/** One activity of a contact (3.A.10): what happened and Instagram's (or our send's) time. */
export interface ContactActivityChange {
  kind:
    | 'comment'
    | 'story'
    | 'first_message'
    | 'opening_message'
    | 'broadcast'
    | 'message_sent'
    | 'ad_conversation';
  at: Date;
}

/** Orders two tag deltas by tag, in code-unit order. */
function compareTagDeltas(left: ContactTagCountDelta, right: ContactTagCountDelta): number {
  if (left.tag < right.tag) return -1;
  if (left.tag > right.tag) return 1;
  return 0;
}

/** The activity-row values one {@link ContactActivityChange} sets. */
function activityChangeValues(
  change: ContactActivityChange,
): PgUpdateSetSource<typeof contact_activities> {
  const at = sql`${change.at.toISOString()}::timestamptz`;
  switch (change.kind) {
    case 'comment':
      return {
        last_comment_at: sql`greatest(${contact_activities.last_comment_at}, ${at})`,
        comment_count: sql`${contact_activities.comment_count} + 1`,
      };
    case 'story':
      return {
        last_story_activity_at: sql`greatest(${contact_activities.last_story_activity_at}, ${at})`,
      };
    case 'first_message':
      return { first_message_at: sql`coalesce(${contact_activities.first_message_at}, ${at})` };
    case 'opening_message':
      return {
        last_opening_message_at: sql`greatest(${contact_activities.last_opening_message_at}, ${at})`,
      };
    case 'broadcast':
      return { last_broadcast_at: sql`greatest(${contact_activities.last_broadcast_at}, ${at})` };
    case 'message_sent':
      return {
        last_message_sent_at: sql`greatest(${contact_activities.last_message_sent_at}, ${at})`,
      };
    // feat-automation-health AW2: a later ad-started first message replaces the earlier one.
    case 'ad_conversation':
      return {
        ad_conversation_started_at: sql`greatest(${contact_activities.ad_conversation_started_at}, ${at})`,
      };
  }
}

/** A contact row and its activity row as one {@link ContactRow}. */
function mergeContactRow({
  contact,
  activity,
}: {
  contact: ContactRecord;
  activity: ContactActivityRecord;
}): ContactRow {
  const {
    id: _activityId,
    contact_id: _contactId,
    organization_id: _organizationId,
    channel_account_id: _channelAccountId,
    ...times
  } = activity;
  return { ...contact, ...times };
}

/**
 * {@link ContactRepository} bound to a job's organization handle (`runOrganizationScopedWorkerJob`)
 * — event processing and the run engine through the contact service's operations (CT1).
 */
export function createWorkerContactRepository(
  databaseHandle: WorkerDatabaseHandle,
): ContactRepository {
  assertWorkerDatabaseContext(['organization']);
  return new ContactRepository(databaseHandle);
}

/**
 * {@link ContactRepository} on the retention handle (`runGlobalRetentionWorkerJob`) — only for the
 * tag-count fold's cross-tenant list of organizations with pending deltas (fix-dm-engine-hardening R5).
 */
export function createRetentionContactRepository(
  databaseHandle: WorkerDatabaseHandle,
): ContactRepository {
  assertWorkerDatabaseContext(['global_retention_cleanup']);
  return new ContactRepository(databaseHandle);
}

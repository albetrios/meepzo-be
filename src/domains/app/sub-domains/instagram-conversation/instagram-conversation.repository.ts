import { contactChatWindowClosingSql } from '@/domains/app/sub-domains/contact/contact-chat-window.repository.js';
import {
  and,
  arrayContains,
  asc,
  eq,
  getTableColumns,
  gt,
  ilike,
  isNull,
  ne,
  notInArray,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import {
  type RequestScopedPostgresDatabase,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import {
  type CursorTimestampRow,
  cursorTimestampSelection,
} from '@/shared/utils/http/pagination.util.js';
import {
  buildContainsLikePattern,
  finishKeysetPage,
  resolveKeysetSort,
} from '@/shared/utils/http/list-query.util.js';
import { memberships } from '@/domains/tenancy/sub-domains/membership/membership.schema.js';
import { MEMBERSHIP_STATUS } from '@/domains/tenancy/sub-domains/membership/membership.constants.js';
import { users } from '@/domains/user/user.schema.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import { contact_activities } from '@/domains/app/sub-domains/contact/contact-activity.schema.js';
import { instagram_conversation_messages } from './instagram-conversation-message/instagram-conversation-message.schema.js';
import { INSTAGRAM_CONVERSATION_UNCOUNTED_MESSAGE_KINDS } from './instagram-conversation-message/instagram-conversation-message.constants.js';
import { instagram_conversations } from './instagram-conversation.schema.js';
import { INSTAGRAM_CONVERSATION_WINDOW_CLOSING_LEAD_MILLISECONDS } from './instagram-conversation-notice.constants.js';
import type { InstagramConversationRepositoryListQuery } from './instagram-conversation.types.js';

/**
 * `updated_at` for every change of a conversation: `clock_timestamp()` — the moment of the write,
 * not the unit's start, so route 157's poll never sees a stamp older than a change it already
 * passed — and never before the row's `created_at`.
 */
export const conversationChangeTimestamp = sql`greatest(${instagram_conversations.created_at}, clock_timestamp())`;

/** One `app.instagram_conversations` row as Drizzle reads it. */
export type InstagramConversationRow = typeof instagram_conversations.$inferSelect;

/** A conversation with what the inbox shows beside it (2.A.6), as every read returns it. */
export type InstagramConversationViewRow = InstagramConversationRow & {
  contact_public_id: string;
  contact_username: string | null;
  contact_full_name: string | null;
  contact_profile_picture_url: string | null;
  channel_account_public_id: string;
  /** `mem_…` of the holder, or `null`. */
  taken_by_membership_public_id: string | null;
  /** Her last DM, story reply or tap — the window's start (I-D12). */
  last_direct_message_received_at: Date | null;
  /** Her ad-started first message (feat-automation-health AW2) — the longer window's start. */
  ad_conversation_started_at: Date | null;
  /** The newest message's kind, or `null` before the message store has it. */
  last_message_kind: string | null;
  /** Her Instagram-scoped id — the recipient of a direct call (ROUTE row R8). */
  contact_instagram_user_id: string | null;
};

/** A list row: the view row and the cursor timestamp. */
export type InstagramConversationListRow = InstagramConversationViewRow & CursorTimestampRow;

/** One page of route 155 as the repository returns it. */
export interface InstagramConversationListPage {
  items: InstagramConversationListRow[];
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
}

/** Route 156's four counts as the repository returns them. */
export interface InstagramConversationCounts {
  unread: number;
  mine: number;
  unassigned: number;
  waiting_on_us: number;
}

/** The columns route 159 and take / release / read change. */
export interface InstagramConversationChange {
  state?: string;
  taken_by?: string | null;
  taken_by_membership_id?: number | null;
  taken_at?: Date | null;
  snoozed_until?: Date | null;
  unread_count?: number;
  last_read_at?: Date;
  /** A message's write (ROUTE row R8): the newest message, her window's replies, the response times. */
  last_message_at?: Date;
  last_message_sender_type?: string;
  last_message_preview?: string | null;
  last_team_message_at?: Date;
  first_response_at?: Date;
  last_response_at?: Date;
}

/** The conversation's live contact (an erased contact's conversation is gone from every read). */
const CONTACT_JOIN = and(
  eq(contacts.organization_id, instagram_conversations.organization_id),
  eq(contacts.id, instagram_conversations.contact_id),
  isNull(contacts.deleted_at),
);

/** The contact's activity row (1:1) — the window's start. */
const CONTACT_ACTIVITY_JOIN = and(
  eq(contact_activities.organization_id, instagram_conversations.organization_id),
  eq(contact_activities.contact_id, instagram_conversations.contact_id),
);

/** The conversation's account. */
const CHANNEL_ACCOUNT_JOIN = and(
  eq(channel_accounts.organization_id, instagram_conversations.organization_id),
  eq(channel_accounts.id, instagram_conversations.channel_account_id),
);

/** The holder's membership. */
const HOLDER_JOIN = and(
  eq(memberships.organization_id, instagram_conversations.organization_id),
  eq(memberships.id, instagram_conversations.taken_by_membership_id),
);

/**
 * The newest message's kind — one probe of the thread index, pinned to the newest message's own
 * month part by `sent_at = last_message_at`.
 */
const LAST_MESSAGE_KIND = sql<string | null>`(
  SELECT ${instagram_conversation_messages.kind} FROM ${instagram_conversation_messages}
  WHERE ${instagram_conversation_messages.instagram_conversation_id} = ${instagram_conversations.id}
    AND ${instagram_conversation_messages.sent_at} = ${instagram_conversations.last_message_at}
  ORDER BY ${instagram_conversation_messages.id} DESC
  LIMIT 1
)`;

/** The view columns every read selects (2.A.6). */
const VIEW_COLUMNS = {
  ...getTableColumns(instagram_conversations),
  contact_public_id: contacts.public_id,
  contact_username: contacts.username,
  contact_full_name: contacts.full_name,
  contact_profile_picture_url: contacts.profile_picture_url,
  channel_account_public_id: channel_accounts.public_id,
  taken_by_membership_public_id: memberships.public_id,
  last_direct_message_received_at: contact_activities.last_direct_message_received_at,
  ad_conversation_started_at: contact_activities.ad_conversation_started_at,
  last_message_kind: LAST_MESSAGE_KIND,
  contact_instagram_user_id: contacts.instagram_user_id,
};

/** Route 155's filters (2.A.8) as one condition. */
function listFilters(query: InstagramConversationRepositoryListQuery): SQL | undefined {
  const conditions: Array<SQL | undefined> = [];
  if (query.state !== undefined) conditions.push(eq(instagram_conversations.state, query.state));
  if (query.takenByMembershipId === 'none') {
    conditions.push(isNull(instagram_conversations.taken_by));
  } else if (query.takenByMembershipId !== undefined) {
    conditions.push(eq(instagram_conversations.taken_by_membership_id, query.takenByMembershipId));
  }
  if (query.isUnread !== undefined) {
    conditions.push(
      query.isUnread
        ? gt(instagram_conversations.unread_count, 0)
        : eq(instagram_conversations.unread_count, 0),
    );
  }
  if (query.windowClosing !== undefined) {
    // The same closing condition as the window-closing notice (fix-automation-leftovers L-D5).
    conditions.push(
      contactChatWindowClosingSql({
        lastDirectMessageReceivedAt: sql`${contact_activities.last_direct_message_received_at}`,
        adConversationStartedAt: sql`${contact_activities.ad_conversation_started_at}`,
        at: sql`${query.windowClosing.at.toISOString()}::timestamptz`,
        leadMilliseconds: INSTAGRAM_CONVERSATION_WINDOW_CLOSING_LEAD_MILLISECONDS,
      }),
    );
  }
  if (query.channelAccountId !== undefined) {
    conditions.push(eq(instagram_conversations.channel_account_id, query.channelAccountId));
  }
  if (query.tag !== undefined) conditions.push(arrayContains(contacts.tags, [query.tag]));
  if (query.q !== undefined) {
    conditions.push(ilike(contacts.username, buildContainsLikePattern(query.q)));
  }
  return and(...conditions);
}

/**
 * Reads and writes `app.instagram_conversations` for the team inbox routes (feat-instagram-inbox
 * routes-final § 2.A, routes 155–162).
 *
 * @remarks
 * - **Algorithm:** every read joins the live contact (an erased contact's conversation reads as
 *   absent), her activity row (the window), the account and the holder's membership; the list is
 *   the `(last_message_at DESC, id DESC)` keyset over `idx_instagram_conversations_list`; the poll
 *   the `(updated_at, id)` keyset over `idx_instagram_conversations_changes`.
 * - **Failure modes:** database errors propagate.
 * - **Side effects:** the writes change one conversation row and bump its `updated_at`.
 * - **Notes:** HTTP paths run inside the caller's `withAppDatabaseContext`.
 */
export class InstagramConversationRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /** The organization's channel account id with this public id, or `null`. */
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

  /** The organization's active membership with this `mem_…` id, or `null`. */
  async findActiveMembershipId({
    organizationId,
    membershipPublicId,
  }: {
    organizationId: number;
    membershipPublicId: string;
  }): Promise<number | null> {
    const rows = await this.db()
      .select({ id: memberships.id })
      .from(memberships)
      .where(
        and(
          eq(memberships.organization_id, organizationId),
          eq(memberships.public_id, membershipPublicId),
          eq(memberships.status, MEMBERSHIP_STATUS.ACTIVE),
          isNull(memberships.deleted_at),
        ),
      )
      .limit(1);
    return rows[0]?.id ?? null;
  }

  /** The caller's active membership of the organization (by `usr_…`), or `null`. */
  async findActiveMembershipIdOfUser({
    organizationId,
    userPublicId,
  }: {
    organizationId: number;
    userPublicId: string;
  }): Promise<number | null> {
    const rows = await this.db()
      .select({ id: memberships.id })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.user_id))
      .where(
        and(
          eq(memberships.organization_id, organizationId),
          eq(users.public_id, userPublicId),
          eq(memberships.status, MEMBERSHIP_STATUS.ACTIVE),
          isNull(memberships.deleted_at),
        ),
      )
      .limit(1);
    return rows[0]?.id ?? null;
  }

  /** One page of the organization's conversations (route 155), newest message first. */
  async list({
    organizationId,
    query,
  }: {
    organizationId: number;
    query: InstagramConversationRepositoryListQuery;
  }): Promise<InstagramConversationListPage> {
    const { orderBy, cursorCondition, sortValueFor, filterFingerprint } =
      resolveKeysetSort<InstagramConversationListRow>({
        columns: {
          last_message_at: { column: instagram_conversations.last_message_at, kind: 'created_at' },
        },
        idColumn: instagram_conversations.id,
        defaultSort: 'last_message_at',
        sort: undefined,
        order: 'desc',
        q: query.q,
        filters: {
          state: query.state,
          taken_by_membership_id: query.takenByMembershipId,
          is_unread: query.isUnread,
          is_window_closing: query.windowClosing !== undefined,
          channel_account_id: query.channelAccountId,
          tag: query.tag,
        },
        after: query.after,
      });
    const rows = (await this.db()
      .select({
        ...VIEW_COLUMNS,
        cursor_created_at: cursorTimestampSelection(instagram_conversations.last_message_at),
      })
      .from(instagram_conversations)
      .innerJoin(contacts, CONTACT_JOIN)
      .innerJoin(channel_accounts, CHANNEL_ACCOUNT_JOIN)
      .leftJoin(contact_activities, CONTACT_ACTIVITY_JOIN)
      .leftJoin(memberships, HOLDER_JOIN)
      .where(
        and(
          eq(instagram_conversations.organization_id, organizationId),
          listFilters(query),
          cursorCondition,
        ),
      )
      .orderBy(...orderBy)
      .limit(query.limit + 1)) as InstagramConversationListRow[];
    const page = finishKeysetPage({
      rows,
      args: { limit: query.limit, sortValueFor, filterFingerprint },
    });
    return {
      items: page.items,
      limit: page.limit,
      has_more: page.has_more,
      next_cursor: page.next_cursor,
    };
  }

  /** Route 156's badge counts in one statement; `mine` counts nothing without a membership. */
  async counts({
    organizationId,
    callerMembershipId,
  }: {
    organizationId: number;
    callerMembershipId: number | null;
  }): Promise<InstagramConversationCounts> {
    const mine =
      callerMembershipId === null
        ? sql<number>`0`
        : sql<number>`count(*) FILTER (WHERE ${instagram_conversations.taken_by_membership_id} = ${callerMembershipId})::integer`;
    const rows = await this.db()
      .select({
        unread: sql<number>`count(*) FILTER (WHERE ${instagram_conversations.unread_count} > 0)::integer`,
        mine,
        unassigned: sql<number>`count(*) FILTER (WHERE ${instagram_conversations.taken_by} IS NULL AND ${instagram_conversations.state} <> 'closed')::integer`,
        waiting_on_us: sql<number>`count(*) FILTER (WHERE ${instagram_conversations.state} = 'waiting_on_us')::integer`,
      })
      .from(instagram_conversations)
      .innerJoin(contacts, CONTACT_JOIN)
      .where(eq(instagram_conversations.organization_id, organizationId));
    const row = rows[0];
    return {
      unread: Number(row?.unread ?? 0),
      mine: Number(row?.mine ?? 0),
      unassigned: Number(row?.unassigned ?? 0),
      waiting_on_us: Number(row?.waiting_on_us ?? 0),
    };
  }

  /**
   * Route 157: the organization's conversations changed after `(changedAfter, afterId)`, oldest
   * change first, at most `limit`; each row carries its `updated_at` as cursor text (microseconds).
   */
  async listChangedAfter({
    organizationId,
    changedAfter,
    afterId,
    limit,
  }: {
    organizationId: number;
    changedAfter: string;
    afterId: number;
    limit: number;
  }): Promise<Array<InstagramConversationViewRow & { cursor_updated_at: string }>> {
    const changedAfterTime = sql`${changedAfter}::timestamptz`;
    return (await this.db()
      .select({
        ...VIEW_COLUMNS,
        cursor_updated_at: cursorTimestampSelection(instagram_conversations.updated_at),
      })
      .from(instagram_conversations)
      .innerJoin(contacts, CONTACT_JOIN)
      .innerJoin(channel_accounts, CHANNEL_ACCOUNT_JOIN)
      .leftJoin(contact_activities, CONTACT_ACTIVITY_JOIN)
      .leftJoin(memberships, HOLDER_JOIN)
      .where(
        and(
          eq(instagram_conversations.organization_id, organizationId),
          or(
            gt(instagram_conversations.updated_at, changedAfterTime),
            and(
              eq(instagram_conversations.updated_at, changedAfterTime),
              gt(instagram_conversations.id, afterId),
            ),
          ),
        ),
      )
      .orderBy(asc(instagram_conversations.updated_at), asc(instagram_conversations.id))
      .limit(limit)) as Array<InstagramConversationViewRow & { cursor_updated_at: string }>;
  }

  /**
   * Her conversation's summary for the contact detail (route 19) — `null` when she has none yet.
   * Read inside the caller's unit.
   */
  async findSummaryByContactId({
    organizationId,
    contactId,
  }: {
    organizationId: number;
    contactId: number;
  }): Promise<{
    public_id: string;
    state: string;
    taken_by: string | null;
    unread_count: number;
    last_message_at: Date;
  } | null> {
    const rows = await this.db()
      .select({
        public_id: instagram_conversations.public_id,
        state: instagram_conversations.state,
        taken_by: instagram_conversations.taken_by,
        unread_count: instagram_conversations.unread_count,
        last_message_at: instagram_conversations.last_message_at,
      })
      .from(instagram_conversations)
      .where(
        and(
          eq(instagram_conversations.organization_id, organizationId),
          eq(instagram_conversations.contact_id, contactId),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /**
   * The organization's conversation with this public id as the routes show it (routes 158–162);
   * `null` when absent, another organization's, or its contact erased. `lock` takes `FOR UPDATE` of
   * the conversation row only (the joins are read without a lock).
   */
  async findViewByPublicId({
    organizationId,
    conversationPublicId,
    lock = false,
  }: {
    organizationId: number;
    conversationPublicId: string;
    lock?: boolean;
  }): Promise<InstagramConversationViewRow | null> {
    const query = this.db()
      .select(VIEW_COLUMNS)
      .from(instagram_conversations)
      .innerJoin(contacts, CONTACT_JOIN)
      .innerJoin(channel_accounts, CHANNEL_ACCOUNT_JOIN)
      .leftJoin(contact_activities, CONTACT_ACTIVITY_JOIN)
      .leftJoin(memberships, HOLDER_JOIN)
      .where(
        and(
          eq(instagram_conversations.organization_id, organizationId),
          eq(instagram_conversations.public_id, conversationPublicId),
        ),
      )
      .limit(1);
    if (lock) {
      // The lock names `app.instagram_conversations` alone — Postgres refuses a schema-qualified
      // `FOR UPDATE OF` — then the locked row is read with its joins (contact's pattern).
      const locked = await this.db()
        .select({ id: instagram_conversations.id })
        .from(instagram_conversations)
        .where(
          and(
            eq(instagram_conversations.organization_id, organizationId),
            eq(instagram_conversations.public_id, conversationPublicId),
          ),
        )
        .limit(1)
        .for('update');
      if (locked.length === 0) return null;
    }
    const rows = await query;
    return (rows[0] as InstagramConversationViewRow | undefined) ?? null;
  }

  /** Her live contact's id on this account by her Instagram-scoped id, or `null` (an echo's look-up). */
  async findLiveContactId({
    organizationId,
    channelAccountId,
    contactInstagramUserId,
  }: {
    organizationId: number;
    channelAccountId: number;
    contactInstagramUserId: string;
  }): Promise<number | null> {
    const rows = await this.db()
      .select({ id: contacts.id })
      .from(contacts)
      .where(
        and(
          eq(contacts.organization_id, organizationId),
          eq(contacts.channel_account_id, channelAccountId),
          eq(contacts.instagram_user_id, contactInstagramUserId),
          isNull(contacts.deleted_at),
        ),
      )
      .limit(1);
    return rows[0]?.id ?? null;
  }

  /**
   * Her conversation locked for a message's write, created first when she has none (CV2 — the lazy
   * upsert on `(organization_id, contact_id)`): a new one starts `open`, unread 0, with this message
   * as its newest. Run inside the writer's unit (the intake's event transaction, the result save,
   * route 165).
   */
  async lockOrCreateForContact({
    organizationId,
    channelAccountId,
    contactId,
    publicId,
    firstMessageAt,
    firstSenderType,
  }: {
    organizationId: number;
    channelAccountId: number;
    contactId: number;
    /** The `igcv_…` id a new conversation takes. */
    publicId: string;
    firstMessageAt: Date;
    firstSenderType: string;
  }): Promise<InstagramConversationRow> {
    await this.db()
      .insert(instagram_conversations)
      .values({
        public_id: publicId,
        organization_id: organizationId,
        channel_account_id: channelAccountId,
        contact_id: contactId,
        last_message_at: firstMessageAt,
        last_message_sender_type: firstSenderType,
        // The moment of the write, as every change (route 157's poll, `conversationChangeTimestamp`).
        updated_at: sql`clock_timestamp()`,
      })
      .onConflictDoNothing({
        target: [instagram_conversations.organization_id, instagram_conversations.contact_id],
      });
    const rows = await this.db()
      .select()
      .from(instagram_conversations)
      .where(
        and(
          eq(instagram_conversations.organization_id, organizationId),
          eq(instagram_conversations.contact_id, contactId),
        ),
      )
      .limit(1)
      .for('update');
    const row = rows[0];
    if (row === undefined) throw new Error('instagram_conversation_upsert_lost');
    return row;
  }

  /** Writes one conversation's change and bumps `updated_at`; `false` when the row is gone. */
  async update({
    organizationId,
    conversationId,
    change,
  }: {
    organizationId: number;
    conversationId: number;
    change: InstagramConversationChange;
  }): Promise<boolean> {
    const rows = await this.db()
      .update(instagram_conversations)
      .set({ ...change, updated_at: conversationChangeTimestamp })
      .where(
        and(
          eq(instagram_conversations.organization_id, organizationId),
          eq(instagram_conversations.id, conversationId),
        ),
      )
      .returning({ id: instagram_conversations.id });
    return rows.length > 0;
  }

  /**
   * The `sent_at` of this conversation's message `igcm_…` (route 162's `up_to_message_id`), or
   * `null` when it is not this conversation's.
   */
  async findMessageSentAt({
    organizationId,
    conversationId,
    messagePublicId,
  }: {
    organizationId: number;
    conversationId: number;
    messagePublicId: string;
  }): Promise<Date | null> {
    const rows = await this.db()
      .select({ sent_at: instagram_conversation_messages.sent_at })
      .from(instagram_conversation_messages)
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.instagram_conversation_id, conversationId),
          eq(instagram_conversation_messages.public_id, messagePublicId),
        ),
      )
      .limit(1);
    return rows[0]?.sent_at ?? null;
  }

  /**
   * How many of the contact's messages to this conversation stay unread after `upTo` (route 162
   * with `up_to_message_id`): the contact's messages sent after it, not unsent, and of a kind the
   * intake counts — `INSTAGRAM_CONVERSATION_UNCOUNTED_MESSAGE_KINDS` (a reaction) never counts
   * (fix-mark-read-reactions).
   */
  async countContactMessagesAfter({
    organizationId,
    conversationId,
    upTo,
  }: {
    organizationId: number;
    conversationId: number;
    upTo: Date;
  }): Promise<number> {
    const rows = await this.db()
      .select({ value: sql<number>`count(*)::integer` })
      .from(instagram_conversation_messages)
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.instagram_conversation_id, conversationId),
          eq(instagram_conversation_messages.sender_type, 'contact'),
          gt(instagram_conversation_messages.sent_at, upTo),
          ne(instagram_conversation_messages.is_unsent, true),
          notInArray(instagram_conversation_messages.kind, [
            ...INSTAGRAM_CONVERSATION_UNCOUNTED_MESSAGE_KINDS,
          ]),
        ),
      );
    return Number(rows[0]?.value ?? 0);
  }
}

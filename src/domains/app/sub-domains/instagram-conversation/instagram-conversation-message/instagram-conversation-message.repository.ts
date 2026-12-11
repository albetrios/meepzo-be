import { and, eq, getTableColumns, inArray, type SQL, sql } from 'drizzle-orm';
import {
  type RequestScopedPostgresDatabase,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import {
  type CursorTimestampRow,
  cursorTimestampSelection,
} from '@/shared/utils/http/pagination.util.js';
import { finishKeysetPage, resolveKeysetSort } from '@/shared/utils/http/list-query.util.js';
import { memberships } from '@/domains/tenancy/sub-domains/membership/membership.schema.js';
import { automations } from '@/domains/app/sub-domains/automation/automation.schema.js';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import { instagram_conversation_messages } from './instagram-conversation-message.schema.js';
import { INSTAGRAM_CONVERSATION_UNCOUNTED_MESSAGE_KINDS } from './instagram-conversation-message.constants.js';

/**
 * The month split key `sent_at` matched within its millisecond: a key read back into a JS `Date`
 * keeps milliseconds while Postgres stores microseconds, so an exact `=` would miss a row written
 * with `now()`. A half-open range keeps partition pruning.
 */
function sentAtKeyMatches(sentAt: Date): SQL {
  return sql`${instagram_conversation_messages.sent_at} >= ${sentAt.toISOString()}::timestamptz
    AND ${instagram_conversation_messages.sent_at} < ${sentAt.toISOString()}::timestamptz + interval '1 millisecond'`;
}

/** One `app.instagram_conversation_messages` row as Drizzle reads it. */
export type InstagramConversationMessageRow = typeof instagram_conversation_messages.$inferSelect;

/** The rows of a raw `execute` answer (an array, or `{ rows }`). */
function rowsOf(result: unknown): unknown[] {
  return Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? []);
}

/** A new message row (the public id and every copy already resolved). */
export type NewInstagramConversationMessage = typeof instagram_conversation_messages.$inferInsert;

/** A message with what route 164 shows beside it: its automation, broadcast or member. */
export type InstagramConversationMessageViewRow = InstagramConversationMessageRow & {
  automation_public_id: string | null;
  automation_name: string | null;
  broadcast_public_id: string | null;
  broadcast_name: string | null;
  sent_by_membership_public_id: string | null;
  /** The sending member's user id — the service resolves the name (`auth.users` is FORCE RLS). */
  sent_by_user_id: number | null;
  /** `igcm_…` of the message this one answers, when the account holds it. */
  reply_to_public_id: string | null;
};

/** A view row with the sending member's name the service resolved — what the serializer reads. */
export type InstagramConversationMessageNamedRow = InstagramConversationMessageViewRow & {
  sent_by_first_name: string | null;
  sent_by_last_name: string | null;
};

/** A list row: the view row and the cursor timestamp. */
export type InstagramConversationMessageListRow = InstagramConversationMessageViewRow &
  CursorTimestampRow;

/** One page of route 164 as the repository returns it. */
export interface InstagramConversationMessagePage {
  items: InstagramConversationMessageListRow[];
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
}

/** Route 164's filters as the repository reads them. */
export interface InstagramConversationMessageListQuery {
  kind: string | undefined;
  senderType: string | undefined;
  limit: number;
  after: string | undefined;
}

/** The columns every view read selects. */
const VIEW_COLUMNS = {
  ...getTableColumns(instagram_conversation_messages),
  automation_public_id: automations.public_id,
  automation_name: automations.name,
  broadcast_public_id: broadcasts.public_id,
  broadcast_name: broadcasts.name,
  sent_by_membership_public_id: memberships.public_id,
  sent_by_user_id: memberships.user_id,
  reply_to_public_id: sql<string | null>`(
    SELECT replied.public_id FROM app.instagram_conversation_messages AS replied
    WHERE replied.organization_id = ${instagram_conversation_messages.organization_id}
      AND replied.channel_account_id = ${instagram_conversation_messages.channel_account_id}
      AND replied.meta_message_id = ${instagram_conversation_messages.reply_to_meta_message_id}
    LIMIT 1
  )`,
};

/** The automation a message was sent by (a copy — the automation may be deleted). */
const AUTOMATION_JOIN = and(
  eq(automations.organization_id, instagram_conversation_messages.organization_id),
  eq(automations.id, instagram_conversation_messages.automation_id),
);

/** The broadcast a message was sent by (a copy). */
const BROADCAST_JOIN = and(
  eq(broadcasts.organization_id, instagram_conversation_messages.organization_id),
  eq(broadcasts.id, instagram_conversation_messages.broadcast_id),
);

/** The member who sent a team reply. */
const MEMBER_JOIN = and(
  eq(memberships.organization_id, instagram_conversation_messages.organization_id),
  eq(memberships.id, instagram_conversation_messages.sent_by_membership_id),
);

/**
 * The uncounted message kinds (`INSTAGRAM_CONVERSATION_UNCOUNTED_MESSAGE_KINDS`, a reaction) as a
 * SQL parameter list, for a raw `m.kind NOT IN (…)` (fix-mark-read-reactions M-D12).
 *
 * @remarks
 * The one list the intake, route 162's recount and the analytics and automation-outcome reply
 * fills share, so a reaction never counts as unread or as a reply anywhere.
 */
export function uncountedMessageKindsSql(): SQL {
  return sql.join(
    INSTAGRAM_CONVERSATION_UNCOUNTED_MESSAGE_KINDS.map((kind) => sql`${kind}`),
    sql`, `,
  );
}

/**
 * `app.instagram_conversation_messages` reads and writes (feat-instagram-inbox routes-final § 2.B,
 * ROUTE row R8): route 164's page, one message by public id, the once-per-Meta-id insert and a team
 * reply's send result.
 *
 * @remarks
 * - **Algorithm:** every read is scoped by `organization_id` and the conversation; the insert is
 *   guarded by a look-up of Meta's id on the account (the split table's unique index carries
 *   `sent_at`, so the look-up is the dedupe across a re-delivered message's other time).
 * - **Failure modes:** database errors propagate.
 * - **Side effects:** the writes change message rows only.
 * - **Notes:** HTTP paths run inside the caller's `withAppDatabaseContext`; intake passes its worker
 *   handle.
 */
export class InstagramConversationMessageRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /** Whether the account already holds a message with this Meta id (the intake's and echo's dedupe). */
  async findIdByMetaMessageId({
    organizationId,
    channelAccountId,
    metaMessageId,
  }: {
    organizationId: number;
    channelAccountId: number;
    metaMessageId: string;
  }): Promise<{ id: number; sent_at: Date } | null> {
    const rows = await this.db()
      .select({
        id: instagram_conversation_messages.id,
        sent_at: instagram_conversation_messages.sent_at,
      })
      .from(instagram_conversation_messages)
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.channel_account_id, channelAccountId),
          eq(instagram_conversation_messages.meta_message_id, metaMessageId),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /**
   * The automation of the conversation's newest automation message at or before `lastMessageAt`
   * (feat-automation-health AO2 `replied`) — read from an hour before it, so only the parts that can
   * hold it are scanned; `null` when there is none.
   */
  async findNewestAutomationId({
    organizationId,
    conversationId,
    lastMessageAt,
  }: {
    organizationId: number;
    conversationId: number;
    lastMessageAt: Date;
  }): Promise<number | null> {
    const rows = await this.db()
      .select({ automation_id: instagram_conversation_messages.automation_id })
      .from(instagram_conversation_messages)
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.instagram_conversation_id, conversationId),
          eq(instagram_conversation_messages.sender_type, 'automation'),
          sql`${instagram_conversation_messages.sent_at} <= ${lastMessageAt.toISOString()}::timestamptz`,
          sql`${instagram_conversation_messages.sent_at} >= ${lastMessageAt.toISOString()}::timestamptz - interval '1 hour'`,
        ),
      )
      .orderBy(
        sql`${instagram_conversation_messages.sent_at} DESC`,
        sql`${instagram_conversation_messages.id} DESC`,
      )
      .limit(1);
    return rows[0]?.automation_id ?? null;
  }

  /** Inserts one message; `null` when the unique Meta id (with its `sent_at`) is already there. */
  async insert(
    values: NewInstagramConversationMessage,
  ): Promise<InstagramConversationMessageRow | null> {
    const rows = await this.db()
      .insert(instagram_conversation_messages)
      .values(values)
      .onConflictDoNothing()
      .returning();
    return rows[0] ?? null;
  }

  /** Route 164's page: newest first, then id, with the optional kind and sender filters. */
  async list({
    organizationId,
    conversationId,
    query,
  }: {
    organizationId: number;
    conversationId: number;
    query: InstagramConversationMessageListQuery;
  }): Promise<InstagramConversationMessagePage> {
    const { orderBy, cursorCondition, sortValueFor, filterFingerprint } =
      resolveKeysetSort<InstagramConversationMessageListRow>({
        columns: {
          sent_at: { column: instagram_conversation_messages.sent_at, kind: 'created_at' },
        },
        idColumn: instagram_conversation_messages.id,
        defaultSort: 'sent_at',
        sort: undefined,
        order: 'desc',
        filters: { kind: query.kind, sender_type: query.senderType },
        after: query.after,
      });
    const filters: Array<SQL | undefined> = [];
    if (query.kind !== undefined) {
      filters.push(eq(instagram_conversation_messages.kind, query.kind));
    }
    if (query.senderType !== undefined) {
      filters.push(eq(instagram_conversation_messages.sender_type, query.senderType));
    }
    const rows = (await this.db()
      .select({
        ...VIEW_COLUMNS,
        cursor_created_at: cursorTimestampSelection(instagram_conversation_messages.sent_at),
      })
      .from(instagram_conversation_messages)
      .leftJoin(automations, AUTOMATION_JOIN)
      .leftJoin(broadcasts, BROADCAST_JOIN)
      .leftJoin(memberships, MEMBER_JOIN)
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.instagram_conversation_id, conversationId),
          ...filters,
          cursorCondition,
        ),
      )
      .orderBy(...orderBy)
      .limit(query.limit + 1)) as InstagramConversationMessageListRow[];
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

  /**
   * The names of the automations and broadcasts a page's taps name (A4 IX5), by public id — this
   * organization's only; a deleted automation's or broadcast's row is still named, as the view's
   * joins name it.
   */
  async findTapNames({
    organizationId,
    automationPublicIds,
    broadcastPublicIds,
  }: {
    organizationId: number;
    automationPublicIds: readonly string[];
    broadcastPublicIds: readonly string[];
  }): Promise<{ automations: Map<string, string>; broadcasts: Map<string, string> }> {
    const automationRows =
      automationPublicIds.length === 0
        ? []
        : await this.db()
            .select({ public_id: automations.public_id, name: automations.name })
            .from(automations)
            .where(
              and(
                eq(automations.organization_id, organizationId),
                inArray(automations.public_id, [...automationPublicIds]),
              ),
            );
    const broadcastRows =
      broadcastPublicIds.length === 0
        ? []
        : await this.db()
            .select({ public_id: broadcasts.public_id, name: broadcasts.name })
            .from(broadcasts)
            .where(
              and(
                eq(broadcasts.organization_id, organizationId),
                inArray(broadcasts.public_id, [...broadcastPublicIds]),
              ),
            );
    return {
      automations: new Map(automationRows.map((row) => [row.public_id, row.name])),
      broadcasts: new Map(broadcastRows.map((row) => [row.public_id, row.name])),
    };
  }

  /** One message of this conversation by its `igcm_…` id, with its view columns, or `null`. */
  async findViewByPublicId({
    organizationId,
    conversationId,
    messagePublicId,
  }: {
    organizationId: number;
    conversationId: number;
    messagePublicId: string;
  }): Promise<InstagramConversationMessageViewRow | null> {
    const rows = await this.db()
      .select(VIEW_COLUMNS)
      .from(instagram_conversation_messages)
      .leftJoin(automations, AUTOMATION_JOIN)
      .leftJoin(broadcasts, BROADCAST_JOIN)
      .leftJoin(memberships, MEMBER_JOIN)
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.instagram_conversation_id, conversationId),
          eq(instagram_conversation_messages.public_id, messagePublicId),
        ),
      )
      .limit(1);
    return (rows[0] as InstagramConversationMessageViewRow | undefined) ?? null;
  }

  /**
   * Our team reply's echo (CV5): the oldest reply of this conversation still `sending` since `since`
   * takes the echo's Meta id and becomes `sent` — so the inbox upkeep never settles a delivered reply
   * `failed` (WC-12). A file reply already `sent` since `since` with another Meta id also matches: a
   * file + text reply echoes twice. `true` when the echo is ours.
   */
  async matchTeamReplyEcho({
    organizationId,
    conversationId,
    since,
    metaMessageId,
  }: {
    organizationId: number;
    conversationId: number;
    since: Date;
    metaMessageId: string;
  }): Promise<boolean> {
    const settled = await this.db().execute(sql`
      UPDATE app.instagram_conversation_messages AS message
      SET send_status = 'sent', meta_message_id = COALESCE(message.meta_message_id, ${metaMessageId})
      WHERE (message.id, message.sent_at) IN (
        SELECT candidate.id, candidate.sent_at FROM app.instagram_conversation_messages AS candidate
        WHERE candidate.organization_id = ${organizationId}
          AND candidate.instagram_conversation_id = ${conversationId}
          AND candidate.sender_type = 'team_member'
          AND candidate.send_status = 'sending'
          AND candidate.sent_at >= ${since.toISOString()}::timestamptz
        ORDER BY candidate.sent_at, candidate.id
        LIMIT 1)
      RETURNING message.id`);
    if (rowsOf(settled).length > 0) return true;
    const fileReplies = await this.db().execute(sql`
      SELECT 1 FROM app.instagram_conversation_messages AS reply
      WHERE reply.organization_id = ${organizationId}
        AND reply.instagram_conversation_id = ${conversationId}
        AND reply.sender_type = 'team_member'
        AND reply.send_status = 'sent'
        AND reply.kind <> 'text'
        AND reply.meta_message_id IS DISTINCT FROM ${metaMessageId}
        AND reply.sent_at >= ${since.toISOString()}::timestamptz
      LIMIT 1`);
    return rowsOf(fileReplies).length > 0;
  }

  /**
   * A failed team reply taken for its retry (A4 IX3): `sending` again, its reason cleared, `sent_at`
   * moved to `retryAt` — in one guarded update, so of two retries at once only one takes it. Answers
   * the row as taken, or `null` when it is no longer a failed team reply with that reason.
   *
   * @remarks
   * The update locks the row; moving `sent_at` (the month split key) moves the row to the retry's
   * month part when the month changed. A row taken here is settled by {@link finishTeamReply} on its
   * new `sent_at`; the echo of the retry and the stuck-`sending` upkeep read that time.
   */
  async claimFailedTeamReply({
    organizationId,
    conversationId,
    messageId,
    sentAt,
    failureReason,
    retryAt,
  }: {
    organizationId: number;
    conversationId: number;
    messageId: number;
    sentAt: Date;
    /** The reason the caller checked — a changed reason refuses the take. */
    failureReason: string | null;
    retryAt: Date;
  }): Promise<InstagramConversationMessageRow | null> {
    const rows = await this.db()
      .update(instagram_conversation_messages)
      .set({ send_status: 'sending', failure_reason: null, sent_at: retryAt })
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.instagram_conversation_id, conversationId),
          eq(instagram_conversation_messages.id, messageId),
          sentAtKeyMatches(sentAt),
          eq(instagram_conversation_messages.sender_type, 'team_member'),
          sql`${instagram_conversation_messages.send_status} = 'failed'`,
          sql`${instagram_conversation_messages.failure_reason} IS NOT DISTINCT FROM ${failureReason}`,
        ),
      )
      .returning();
    return rows[0] ?? null;
  }

  /**
   * A team reply's send result (CV5): `sent` with Meta's id, or `failed` with the reason; `true` when
   * it settled a reply still `sending` (one already settled, or gone, changes nothing). A failed
   * retry puts its `sent_at` back (`restoreSentAt`, A4 IX3 — only a retry that went through moves).
   */
  async finishTeamReply({
    organizationId,
    messageId,
    sentAt,
    sendStatus,
    metaMessageId,
    failureReason,
    restoreSentAt,
  }: {
    organizationId: number;
    messageId: number;
    sentAt: Date;
    sendStatus: 'sent' | 'failed';
    metaMessageId: string | null;
    failureReason: string | null;
    restoreSentAt?: Date | undefined;
  }): Promise<boolean> {
    const rows = await this.db()
      .update(instagram_conversation_messages)
      .set({
        send_status: sendStatus,
        meta_message_id: metaMessageId,
        failure_reason: failureReason,
        ...(restoreSentAt === undefined ? {} : { sent_at: restoreSentAt }),
      })
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.id, messageId),
          sentAtKeyMatches(sentAt),
          sql`${instagram_conversation_messages.send_status} = 'sending'`,
        ),
      )
      .returning({ id: instagram_conversation_messages.id });
    return rows.length > 0;
  }

  /** One message by its key — the copy job's and a change's read (ROUTE row R11). */
  async findById({
    organizationId,
    messageId,
    sentAt,
  }: {
    organizationId: number;
    messageId: number;
    sentAt: Date;
  }): Promise<InstagramConversationMessageRow | null> {
    const rows = await this.db()
      .select()
      .from(instagram_conversation_messages)
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.id, messageId),
          sentAtKeyMatches(sentAt),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /** One message by its public id and `sent_at` (the copy job's key). */
  async findByPublicId({
    organizationId,
    publicId,
    sentAt,
  }: {
    organizationId: number;
    publicId: string;
    sentAt: Date;
  }): Promise<InstagramConversationMessageRow | null> {
    const rows = await this.db()
      .select()
      .from(instagram_conversation_messages)
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.public_id, publicId),
          sentAtKeyMatches(sentAt),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /** Her edit (WC-2): the new text, `is_edited`, `edited_at`; an unsent message stays unsent. */
  async applyEdit({
    organizationId,
    messageId,
    sentAt,
    text,
    editedAt,
  }: {
    organizationId: number;
    messageId: number;
    sentAt: Date;
    text: string | null;
    editedAt: Date;
  }): Promise<boolean> {
    const rows = await this.db()
      .update(instagram_conversation_messages)
      .set({ text, is_edited: true, edited_at: editedAt })
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.id, messageId),
          sentAtKeyMatches(sentAt),
          eq(instagram_conversation_messages.is_unsent, false),
        ),
      )
      .returning({ id: instagram_conversation_messages.id });
    return rows.length > 0;
  }

  /** Her unsend (WC-2): the text and the files erased, `is_unsent`; answers the files it held. */
  async applyUnsent({
    organizationId,
    messageId,
    sentAt,
  }: {
    organizationId: number;
    messageId: number;
    sentAt: Date;
  }): Promise<InstagramConversationMessageRow['attachments'] | null> {
    const before = await this.findById({ organizationId, messageId, sentAt });
    if (before === null || before.is_unsent) return null;
    await this.db()
      .update(instagram_conversation_messages)
      .set({ text: null, attachments: [], is_unsent: true })
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.id, messageId),
          sentAtKeyMatches(sentAt),
        ),
      );
    return before.attachments;
  }

  /**
   * Her read receipt (CV9): `seen_at` on every outbound message of the conversation sent up to
   * `upToSentAt` that has none yet; answers how many.
   */
  async markSeenUpTo({
    organizationId,
    conversationId,
    upToSentAt,
    seenAt,
  }: {
    organizationId: number;
    conversationId: number;
    upToSentAt: Date;
    seenAt: Date;
  }): Promise<number> {
    const rows = await this.db()
      .update(instagram_conversation_messages)
      .set({ seen_at: seenAt })
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.instagram_conversation_id, conversationId),
          sql`${instagram_conversation_messages.sender_type} <> 'contact'`,
          sql`${instagram_conversation_messages.seen_at} IS NULL`,
          // Up to and including the read message's own millisecond (the key's precision, see above).
          sql`${instagram_conversation_messages.sent_at} < ${upToSentAt.toISOString()}::timestamptz + interval '1 millisecond'`,
        ),
      )
      .returning({ id: instagram_conversation_messages.id });
    return rows.length;
  }

  /** The copy job's write (WC-6): the message's files with our copies' upload ids. */
  async setAttachments({
    organizationId,
    messageId,
    sentAt,
    attachments,
  }: {
    organizationId: number;
    messageId: number;
    sentAt: Date;
    attachments: InstagramConversationMessageRow['attachments'];
  }): Promise<boolean> {
    const rows = await this.db()
      .update(instagram_conversation_messages)
      .set({ attachments })
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.id, messageId),
          sentAtKeyMatches(sentAt),
          eq(instagram_conversation_messages.is_unsent, false),
        ),
      )
      .returning({ id: instagram_conversation_messages.id });
    return rows.length > 0;
  }
}

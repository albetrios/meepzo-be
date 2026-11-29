import { and, eq, getTableColumns, isNull, ne, type SQL, sql } from 'drizzle-orm';
import {
  assertWorkerDatabaseContext,
  type RequestScopedPostgresDatabase,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { databaseUpdatedAtTimestamp } from '@/shared/utils/infrastructure/database-timestamp.util.js';
import {
  type CursorTimestampRow,
  cursorTimestampSelection,
} from '@/shared/utils/http/pagination.util.js';
import { finishKeysetPage, resolveKeysetSort } from '@/shared/utils/http/list-query.util.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import { instagram_media } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.schema.js';
import type { InstagramCommentAnsweredFilter } from './instagram-comment.constants.js';
import { instagram_comments } from './instagram-comment.schema.js';

/** One `app.instagram_comments` row as Drizzle reads it. */
export type InstagramCommentRow = typeof instagram_comments.$inferSelect;

/** A new comment row (the public id already minted). */
export type NewInstagramComment = typeof instagram_comments.$inferInsert;

/** The automation's latest public reply to a comment, read from its comment log (IC2). */
export interface InstagramCommentAutomationReply {
  text: string | null;
  at: string | null;
}

/** A comment with what route 175 shows beside it: its account, post, contact and the automation's answer. */
export type InstagramCommentViewRow = InstagramCommentRow & {
  channel_account_public_id: string;
  media_permalink: string | null;
  media_thumbnail_url: string | null;
  contact_public_id: string | null;
  automation_reply: InstagramCommentAutomationReply | null;
};

/** A list row: the view row and the cursor timestamp. */
export type InstagramCommentListRow = InstagramCommentViewRow & CursorTimestampRow;

/** One page of route 175 as the repository returns it. */
export interface InstagramCommentPage {
  items: InstagramCommentListRow[];
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
}

/**
 * The automation's latest sent public reply to the comment (IC2) — the comment log's own, never
 * copied onto the row (K1); one row per comment and automation, the newest reply wins.
 */
const AUTOMATION_REPLY = sql<InstagramCommentAutomationReply | null>`(
  SELECT json_build_object('text', log.public_reply_text, 'at', log.public_reply_at)
  FROM app.automation_comment_logs AS log
  WHERE log.organization_id = ${instagram_comments.organization_id}
    AND log.instagram_comment_id = ${instagram_comments.instagram_comment_id}
    AND log.public_reply_status = 'sent'
  ORDER BY log.public_reply_at DESC NULLS LAST
  LIMIT 1
)`;

/** Whether an automation sent a public reply to the comment (route 175's `answered` filter). */
const HAS_AUTOMATION_REPLY = sql`EXISTS (
  SELECT 1 FROM app.automation_comment_logs AS log
  WHERE log.organization_id = ${instagram_comments.organization_id}
    AND log.instagram_comment_id = ${instagram_comments.instagram_comment_id}
    AND log.public_reply_status = 'sent'
)`;

/** The columns every view read selects. */
const VIEW_COLUMNS = {
  ...getTableColumns(instagram_comments),
  channel_account_public_id: channel_accounts.public_id,
  media_permalink: instagram_media.permalink,
  media_thumbnail_url: instagram_media.thumbnail_url,
  contact_public_id: contacts.public_id,
  automation_reply: AUTOMATION_REPLY,
};

/** The post the comment is on, when it is stored (a left join — the post may not be stored yet). */
const MEDIA_JOIN = and(
  eq(instagram_media.organization_id, instagram_comments.organization_id),
  eq(instagram_media.instagram_media_id, instagram_comments.instagram_media_id),
);

/** The commenter's contact, when she is one. */
const CONTACT_JOIN = and(
  eq(contacts.organization_id, instagram_comments.organization_id),
  eq(contacts.id, instagram_comments.contact_id),
);

/** The account the comment belongs to. */
const CHANNEL_ACCOUNT_JOIN = and(
  eq(channel_accounts.organization_id, instagram_comments.organization_id),
  eq(channel_accounts.id, instagram_comments.channel_account_id),
);

/**
 * The month split key `commented_at` matched within its millisecond: a key read back into a JS `Date`
 * keeps milliseconds while Postgres stores microseconds — a half-open range keeps partition pruning.
 */
function commentedAtKeyMatches(commentedAt: Date): SQL {
  return sql`${instagram_comments.commented_at} >= ${commentedAt.toISOString()}::timestamptz
    AND ${instagram_comments.commented_at} < ${commentedAt.toISOString()}::timestamptz + interval '1 millisecond'`;
}

/** A live comment — not deleted (IC4). */
const LIVE_COMMENT = isNull(instagram_comments.deleted_at);

/** Route 175's `answered` filter as a condition (IC2: the team wins over an automation). */
function answeredCondition(answered: InstagramCommentAnsweredFilter): SQL | undefined {
  if (answered === 'team') return eq(instagram_comments.reply_state, 'team');
  if (answered === 'automation') {
    return and(eq(instagram_comments.reply_state, 'none'), HAS_AUTOMATION_REPLY);
  }
  if (answered === 'none') {
    return and(eq(instagram_comments.reply_state, 'none'), sql`NOT ${HAS_AUTOMATION_REPLY}`);
  }
  return undefined;
}

/**
 * `app.instagram_comments` reads and writes (feat-instagram-engage routes-final § 1, ROUTE rows R1,
 * R3, R5): route 175's page, one live comment by public id, the webhook intake's once-per-comment
 * insert, the team's reply, hide and delete writes, the automation's hide by Meta's comment id
 * (fix-instagram-automation-test-run IA1), and the contact erase.
 *
 * @remarks
 * - **Algorithm:** every read and write is scoped by `organization_id`; the list reads the account's
 *   live comments newest first on the partial list index, the automation's answer from the comment
 *   log's `(organization_id, instagram_comment_id)` index.
 * - **Failure modes:** database errors propagate.
 * - **Side effects:** the writes change comment rows only.
 * - **Notes:** runs inside the caller's `withAppDatabaseContext` (or the intake's event handle).
 */
export class InstagramCommentRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /** The organization's live Instagram account with this `cha_…` id, or `null` (another's, revoked). */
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
          eq(channel_accounts.channel, 'instagram'),
          ne(channel_accounts.connection_status, 'revoked'),
        ),
      )
      .limit(1);
    return rows[0]?.id ?? null;
  }

  /** Route 175's page: the account's live comments, newest first, then id. */
  async list({
    organizationId,
    channelAccountId,
    instagramMediaId,
    answered,
    limit,
    after,
  }: {
    organizationId: number;
    channelAccountId: number;
    instagramMediaId: string | undefined;
    answered: InstagramCommentAnsweredFilter;
    limit: number;
    after: string | undefined;
  }): Promise<InstagramCommentPage> {
    const { orderBy, cursorCondition, sortValueFor, filterFingerprint } =
      resolveKeysetSort<InstagramCommentListRow>({
        columns: {
          created_at: { column: instagram_comments.commented_at, kind: 'created_at' },
        },
        idColumn: instagram_comments.id,
        defaultSort: 'created_at',
        sort: undefined,
        order: 'desc',
        filters: { media_id: instagramMediaId, answered },
        after,
      });
    const rows = (await this.db()
      .select({
        ...VIEW_COLUMNS,
        cursor_created_at: cursorTimestampSelection(instagram_comments.commented_at),
      })
      .from(instagram_comments)
      .innerJoin(channel_accounts, CHANNEL_ACCOUNT_JOIN)
      .leftJoin(instagram_media, MEDIA_JOIN)
      .leftJoin(contacts, CONTACT_JOIN)
      .where(
        and(
          eq(instagram_comments.organization_id, organizationId),
          eq(instagram_comments.channel_account_id, channelAccountId),
          LIVE_COMMENT,
          instagramMediaId === undefined
            ? undefined
            : eq(instagram_comments.instagram_media_id, instagramMediaId),
          answeredCondition(answered),
          cursorCondition,
        ),
      )
      .orderBy(...orderBy)
      .limit(limit + 1)) as InstagramCommentListRow[];
    const page = finishKeysetPage({ rows, args: { limit, sortValueFor, filterFingerprint } });
    return {
      items: page.items,
      limit: page.limit,
      has_more: page.has_more,
      next_cursor: page.next_cursor,
    };
  }

  /** One live comment of this account by its `igco_…` id, with what the list shows, or `null`. */
  async findLiveViewByPublicId({
    organizationId,
    channelAccountId,
    commentPublicId,
  }: {
    organizationId: number;
    channelAccountId: number;
    commentPublicId: string;
  }): Promise<InstagramCommentViewRow | null> {
    const rows = await this.db()
      .select(VIEW_COLUMNS)
      .from(instagram_comments)
      .innerJoin(channel_accounts, CHANNEL_ACCOUNT_JOIN)
      .leftJoin(instagram_media, MEDIA_JOIN)
      .leftJoin(contacts, CONTACT_JOIN)
      .where(
        and(
          eq(instagram_comments.organization_id, organizationId),
          eq(instagram_comments.channel_account_id, channelAccountId),
          eq(instagram_comments.public_id, commentPublicId),
          LIVE_COMMENT,
        ),
      )
      .limit(1);
    return (rows[0] as InstagramCommentViewRow | undefined) ?? null;
  }

  /**
   * The intake's write (IC1, WC-1): the comment once per Meta comment id per account — a repeat
   * delivery changes nothing. `true` when this call stored it.
   */
  async insertOnce(values: NewInstagramComment): Promise<boolean> {
    const existing = await this.db()
      .select({ id: instagram_comments.id })
      .from(instagram_comments)
      .where(
        and(
          eq(instagram_comments.organization_id, values.organization_id),
          eq(instagram_comments.channel_account_id, values.channel_account_id),
          eq(instagram_comments.instagram_comment_id, values.instagram_comment_id),
        ),
      )
      .limit(1);
    if (existing.length > 0) return false;
    const inserted = await this.db()
      .insert(instagram_comments)
      .values(values)
      .onConflictDoNothing()
      .returning({ id: instagram_comments.id });
    return inserted.length > 0;
  }

  /** Writes one comment's change after Meta answered (routes 176–179) and bumps `updated_at`. */
  async update({
    organizationId,
    comment,
    change,
  }: {
    organizationId: number;
    comment: Pick<InstagramCommentRow, 'id' | 'commented_at'>;
    change: Partial<
      Pick<
        InstagramCommentRow,
        | 'is_hidden'
        | 'hidden_at'
        | 'reply_state'
        | 'replied_at'
        | 'replied_by_user_id'
        | 'deleted_at'
      >
    >;
  }): Promise<void> {
    await this.db()
      .update(instagram_comments)
      .set({ ...change, updated_at: databaseUpdatedAtTimestamp(instagram_comments.created_at) })
      .where(
        and(
          eq(instagram_comments.organization_id, organizationId),
          eq(instagram_comments.id, comment.id),
          commentedAtKeyMatches(comment.commented_at),
        ),
      );
  }

  /**
   * The automation hid this comment (fix-instagram-automation-test-run IA1): the account's live
   * comment with Meta's id, still shown, takes `is_hidden` and `hidden_at`. `false` when no row
   * changed — a comment not in the inbox (gone after 90 days, never stored) or already hidden.
   */
  async markHiddenByInstagramCommentId({
    organizationId,
    channelAccountId,
    instagramCommentId,
    hiddenAt,
  }: {
    organizationId: number;
    channelAccountId: number;
    instagramCommentId: string;
    hiddenAt: Date;
  }): Promise<boolean> {
    const rows = await this.db()
      .update(instagram_comments)
      .set({
        is_hidden: true,
        hidden_at: hiddenAt,
        updated_at: databaseUpdatedAtTimestamp(instagram_comments.created_at),
      })
      .where(
        and(
          eq(instagram_comments.organization_id, organizationId),
          eq(instagram_comments.channel_account_id, channelAccountId),
          eq(instagram_comments.instagram_comment_id, instagramCommentId),
          eq(instagram_comments.is_hidden, false),
          LIVE_COMMENT,
        ),
      )
      .returning({ id: instagram_comments.id });
    return rows.length > 0;
  }

  /**
   * The contact erase's step (IC5): her comments keep their place but lose her text and name.
   * Answers how many were emptied.
   */
  async eraseContactComments({
    organizationId,
    contactId,
  }: {
    organizationId: number;
    contactId: number;
  }): Promise<number> {
    const rows = await this.db()
      .update(instagram_comments)
      .set({
        text: null,
        commenter_username: null,
        commenter_instagram_user_id: null,
        updated_at: databaseUpdatedAtTimestamp(instagram_comments.created_at),
      })
      .where(
        and(
          eq(instagram_comments.organization_id, organizationId),
          eq(instagram_comments.contact_id, contactId),
        ),
      )
      .returning({ id: instagram_comments.id });
    return rows.length;
  }
}

/**
 * {@link InstagramCommentRepository} bound to a job's organization handle — the webhook comment
 * intake stores the comment in the event's transaction (WC-1). Fails fast outside an organization
 * context instead of at the policy's `WITH CHECK`.
 */
export function createWorkerInstagramCommentRepository(
  databaseHandle: WorkerDatabaseHandle,
): InstagramCommentRepository {
  assertWorkerDatabaseContext(['organization']);
  return new InstagramCommentRepository(databaseHandle);
}

import {
  and,
  asc,
  eq,
  getTableColumns,
  isNotNull,
  isNull,
  lte,
  ne,
  type SQL,
  sql,
} from 'drizzle-orm';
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
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import { instagram_media } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.schema.js';
import {
  INSTAGRAM_COMMENT_REPLY_CHECK_CAP_MINUTES,
  type InstagramCommentAnsweredFilter,
} from './instagram-comment.constants.js';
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
 * One comment whose reply settle read is due (change-instagram-ux-polish CM3, WC-5) — a due-date row
 * of the settle duty's listing, with what its task carries.
 */
export interface InstagramCommentReplyCheckDueRow {
  id: number;
  /** `reply_check_at` — the listing's order and cursor. */
  dueAt: Date;
  organizationId: number;
  organizationPublicId: string;
  /** `igco_…`. */
  commentPublicId: string;
  /** `cha_…` of the comment's account. */
  channelAccountPublicId: string;
  /** The settle's answered reads so far — the try the task is handed. */
  replyCheckCount: number;
}

/** One comment as the settle task reads it back in its organization (CM3). */
export type InstagramCommentReplyCheckRow = Pick<
  InstagramCommentRow,
  | 'id'
  | 'commented_at'
  | 'channel_account_id'
  | 'instagram_comment_id'
  | 'unconfirmed_reply_text'
  | 'unconfirmed_reply_at'
  | 'reply_check_count'
  | 'reply_check_at'
  | 'deleted_at'
>;

/** The comment row the settle task works on, as it was handed: its keys and its try. */
export interface InstagramCommentReplyCheckTarget {
  organizationId: number;
  commentId: number;
  commentedAt: Date;
  /** The answered reads when the task was handed — a write applies only while it is still so. */
  replyCheckCount: number;
  /** The unconfirmed reply's send time — a later reply after a settle is another try. */
  unconfirmedReplyAt: Date;
  /** `reply_check_at` as the handing claim set it (its hold end) — a later claim is another task. */
  heldUntil: Date;
}

/** What a settle write did: the row moved on, cleared (settled), or no longer as handed. */
export type InstagramCommentReplyCheckWrite = 'moved' | 'cleared' | 'stale';

/** The unconfirmed reply's columns once it settled (CM3), was erased (CM6) or its comment deleted (CM4). */
export const UNCONFIRMED_REPLY_CLEARED = {
  unconfirmed_reply_text: null,
  unconfirmed_reply_at: null,
  unconfirmed_reply_by_user_id: null,
  reply_check_count: 0,
  reply_check_at: null,
} as const;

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

/** No unconfirmed reply is kept on the row (the storage guard of a new one, CM1, CM4). */
const NO_KEPT_UNCONFIRMED_REPLY = isNull(instagram_comments.unconfirmed_reply_at);

/** When a reply sent now would pass the 1-hour cap: the database's now less the cap (U-D25). */
const CAP_START = sql`now() - make_interval(mins => ${INSTAGRAM_COMMENT_REPLY_CHECK_CAP_MINUTES})`;

/**
 * A team reply waits to be confirmed (change-instagram-ux-polish CM2): kept unconfirmed and sent less
 * than {@link INSTAGRAM_COMMENT_REPLY_CHECK_CAP_MINUTES} ago — past the cap it counts as settled,
 * whatever the settle duty did (U-D25: the cap is enforced where read).
 */
const IS_UNCONFIRMED = sql`${instagram_comments.unconfirmed_reply_at} > ${CAP_START}`;

/** No team reply waits to be confirmed: none kept, or the one kept is past the 1-hour cap (U-D25). */
const NOT_UNCONFIRMED = sql`(${instagram_comments.unconfirmed_reply_at} IS NULL OR ${instagram_comments.unconfirmed_reply_at} <= ${CAP_START})`;

/**
 * Route 175's `answered` filter as a condition (IC2: the team wins over an automation; CM2, CM5: an
 * unconfirmed reply wins over both — within its 1-hour cap, U-D25; past it the comment lists as its
 * earlier state).
 */
function answeredCondition(answered: InstagramCommentAnsweredFilter): SQL | undefined {
  if (answered === 'unconfirmed') return IS_UNCONFIRMED;
  if (answered === 'team') return and(eq(instagram_comments.reply_state, 'team'), NOT_UNCONFIRMED);
  if (answered === 'automation') {
    return and(eq(instagram_comments.reply_state, 'none'), NOT_UNCONFIRMED, HAS_AUTOMATION_REPLY);
  }
  if (answered === 'none') {
    return and(
      eq(instagram_comments.reply_state, 'none'),
      NOT_UNCONFIRMED,
      sql`NOT ${HAS_AUTOMATION_REPLY}`,
    );
  }
  return undefined;
}

/**
 * The guard every settle write carries (CM3): the row as it was handed — its try, its reply's send
 * time and the claim's hold end (`reply_check_at` as that claim set it, so only the latest claim's
 * task writes) — an erase, a delete, a later claim or another task's write in between makes the
 * write a no-op. The send time is matched within its millisecond (a JS `Date` read back); the hold
 * end is stored at millisecond precision by the claim, so it matches exactly.
 */
function replyCheckGuard(target: InstagramCommentReplyCheckTarget): SQL | undefined {
  return and(
    eq(instagram_comments.organization_id, target.organizationId),
    eq(instagram_comments.id, target.commentId),
    commentedAtKeyMatches(target.commentedAt),
    eq(instagram_comments.reply_check_count, target.replyCheckCount),
    unconfirmedReplyAtMatches(target.unconfirmedReplyAt),
    eq(instagram_comments.reply_check_at, target.heldUntil),
  );
}

/** The unconfirmed reply's send time matched within its millisecond (a JS `Date` read back). */
function unconfirmedReplyAtMatches(unconfirmedReplyAt: Date): SQL {
  return sql`${instagram_comments.unconfirmed_reply_at} >= ${unconfirmedReplyAt.toISOString()}::timestamptz
    AND ${instagram_comments.unconfirmed_reply_at} < ${unconfirmedReplyAt.toISOString()}::timestamptz + interval '1 millisecond'`;
}

/**
 * A settle write's columns: the next read at `candidate` (counted to `count`) while it falls within
 * {@link INSTAGRAM_COMMENT_REPLY_CHECK_CAP_MINUTES} of the reply, else the unconfirmed reply cleared —
 * settled as not found (CM3's 1-hour cap).
 */
function nextReadOrCleared({ candidate, count }: { candidate: SQL; count: SQL }) {
  const isWithinCap = sql`(${candidate}) <= ${instagram_comments.unconfirmed_reply_at} + make_interval(mins => ${INSTAGRAM_COMMENT_REPLY_CHECK_CAP_MINUTES})`;
  return {
    reply_check_at: sql`CASE WHEN ${isWithinCap} THEN ${candidate} END`,
    reply_check_count: sql`CASE WHEN ${isWithinCap} THEN ${count} ELSE 0 END`,
    unconfirmed_reply_text: sql`CASE WHEN ${isWithinCap} THEN ${instagram_comments.unconfirmed_reply_text} END`,
    unconfirmed_reply_at: sql`CASE WHEN ${isWithinCap} THEN ${instagram_comments.unconfirmed_reply_at} END`,
    unconfirmed_reply_by_user_id: sql`CASE WHEN ${isWithinCap} THEN ${instagram_comments.unconfirmed_reply_by_user_id} END`,
  };
}

/**
 * `app.instagram_comments` reads and writes (feat-instagram-engage routes-final § 1, ROUTE rows R1,
 * R3, R5): route 175's page, one live comment by public id, the webhook intake's once-per-comment
 * insert, the team's reply, hide and delete writes, the automation's hide by Meta's comment id
 * (fix-instagram-automation-test-run IA1), and the contact erase; the unconfirmed reply and its
 * settle (change-instagram-ux-polish § 4, CM1–CM6).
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
   * One live comment of this account by its `igco_…` id as an automation test reads it
   * (feat-never-silent AT3): Meta's ids, the text, whether it is a thread reply, the post's publish
   * time (when the post is stored) and the commenter's contact — or `null`.
   */
  async findAutomationTestFactsByPublicId({
    organizationId,
    channelAccountId,
    commentPublicId,
  }: {
    organizationId: number;
    channelAccountId: number;
    commentPublicId: string;
  }): Promise<{
    instagramCommentId: string;
    mediaId: string;
    mediaPublishedAt: Date | null;
    text: string | null;
    isThreadReply: boolean;
    contactPublicId: string | null;
  } | null> {
    const rows = await this.db()
      .select({
        instagramCommentId: instagram_comments.instagram_comment_id,
        mediaId: instagram_comments.instagram_media_id,
        mediaPublishedAt: instagram_media.published_at,
        text: instagram_comments.text,
        parentInstagramCommentId: instagram_comments.parent_instagram_comment_id,
        contactPublicId: contacts.public_id,
      })
      .from(instagram_comments)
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
    const row = rows[0];
    if (row === undefined) return null;
    return {
      instagramCommentId: row.instagramCommentId,
      mediaId: row.mediaId,
      mediaPublishedAt: row.mediaPublishedAt,
      text: row.text,
      isThreadReply: row.parentInstagramCommentId !== null,
      contactPublicId: row.contactPublicId,
    };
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
        | keyof typeof UNCONFIRMED_REPLY_CLEARED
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
   * The contact erase's step (IC5): her comments keep their place but lose her text and name, and
   * a team reply still unconfirmed on them (change-instagram-ux-polish CM6) — its settle read with
   * it. Answers how many were emptied.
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
        // The team's unconfirmed reply may quote her (change-instagram-ux-polish CM6).
        ...UNCONFIRMED_REPLY_CLEARED,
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

  /**
   * Route 176's reply Meta may have taken (change-instagram-ux-polish CM1): kept as unconfirmed —
   * its text, the database's now, the user, no read counted, the first settle read due
   * `firstCheckMinutes` on. Only on a live comment with no unconfirmed reply yet (a second one is
   * refused before Meta, CM4). `false` when nothing was written.
   */
  async saveUnconfirmedReply({
    organizationId,
    comment,
    text,
    userId,
    firstCheckMinutes,
  }: {
    organizationId: number;
    comment: Pick<InstagramCommentRow, 'id' | 'commented_at'>;
    text: string;
    userId: number | null;
    firstCheckMinutes: number;
  }): Promise<boolean> {
    const updated = await this.db()
      .update(instagram_comments)
      .set({
        unconfirmed_reply_text: text,
        unconfirmed_reply_at: sql`now()`,
        unconfirmed_reply_by_user_id: userId,
        reply_check_count: 0,
        reply_check_at: sql`now() + make_interval(mins => ${firstCheckMinutes})`,
        updated_at: databaseUpdatedAtTimestamp(instagram_comments.created_at),
      })
      .where(
        and(
          eq(instagram_comments.organization_id, organizationId),
          eq(instagram_comments.id, comment.id),
          commentedAtKeyMatches(comment.commented_at),
          LIVE_COMMENT,
          NO_KEPT_UNCONFIRMED_REPLY,
        ),
      )
      .returning({ id: instagram_comments.id });
    return updated.length > 0;
  }

  /**
   * Route 176's settle of an unconfirmed reply past its 1-hour cap (change-instagram-ux-polish U-D25):
   * the reply sent at `unconfirmedReplyAt` (matched within its millisecond) and at least
   * {@link INSTAGRAM_COMMENT_REPLY_CHECK_CAP_MINUTES} old by the database's clock is cleared — settled
   * as not found, as the claim's cap does — so a new reply can be kept. `false` when nothing was
   * written (already settled, or not yet past the cap).
   */
  async clearExpiredUnconfirmedReply({
    organizationId,
    comment,
    unconfirmedReplyAt,
  }: {
    organizationId: number;
    comment: Pick<InstagramCommentRow, 'id' | 'commented_at'>;
    unconfirmedReplyAt: Date;
  }): Promise<boolean> {
    const updated = await this.db()
      .update(instagram_comments)
      .set({
        ...UNCONFIRMED_REPLY_CLEARED,
        updated_at: databaseUpdatedAtTimestamp(instagram_comments.created_at),
      })
      .where(
        and(
          eq(instagram_comments.organization_id, organizationId),
          eq(instagram_comments.id, comment.id),
          commentedAtKeyMatches(comment.commented_at),
          unconfirmedReplyAtMatches(unconfirmedReplyAt),
          sql`${instagram_comments.unconfirmed_reply_at} <= ${CAP_START}`,
        ),
      )
      .returning({ id: instagram_comments.id });
    return updated.length > 0;
  }

  /**
   * The reply settle's due listing across organizations (change-instagram-ux-polish CM3, WC-5): the
   * comments whose `reply_check_at` has passed by the database's clock, oldest due first after the
   * `(dueAt, id)` cursor, at most `limit` (`idx_instagram_comments_reply_check_due`, local to each
   * month part). Runs only on a retention handle (the policy's `USING` sweep arm).
   */
  async listReplyChecksDue({
    after,
    limit,
  }: {
    after: { dueAt: Date; id: number } | null;
    limit: number;
  }): Promise<InstagramCommentReplyCheckDueRow[]> {
    const rows = await this.db()
      .select({
        id: instagram_comments.id,
        dueAt: instagram_comments.reply_check_at,
        organizationId: instagram_comments.organization_id,
        organizationPublicId: organizations.public_id,
        commentPublicId: instagram_comments.public_id,
        channelAccountPublicId: channel_accounts.public_id,
        replyCheckCount: instagram_comments.reply_check_count,
      })
      .from(instagram_comments)
      .innerJoin(channel_accounts, CHANNEL_ACCOUNT_JOIN)
      .innerJoin(organizations, eq(organizations.id, instagram_comments.organization_id))
      .where(
        and(
          isNotNull(instagram_comments.reply_check_at),
          lte(instagram_comments.reply_check_at, sql`now()`),
          after === null
            ? undefined
            : sql`(${instagram_comments.reply_check_at}, ${instagram_comments.id}) > (${after.dueAt.toISOString()}::timestamptz, ${after.id})`,
        ),
      )
      .orderBy(asc(instagram_comments.reply_check_at), asc(instagram_comments.id))
      .limit(limit);
    return rows.flatMap((row) => (row.dueAt === null ? [] : [{ ...row, dueAt: row.dueAt }]));
  }

  /**
   * Claims the organization's listed comments still due (CM3, the mention text repair's claim): each
   * taken `FOR UPDATE SKIP LOCKED` (one another round holds is left); a reply sent
   * {@link INSTAGRAM_COMMENT_REPLY_CHECK_CAP_MINUTES} or more ago is cleared — settled as not found,
   * no read — and every other one moved `holdMinutes` on by the database's clock (a lost task finds it
   * due again then), the hold's end kept at millisecond precision so a task can carry it exactly.
   * Returns the comments it claimed for a read, each with its hold's end (the task's
   * {@link InstagramCommentReplyCheckTarget.heldUntil}). The locking pick is a
   * `WITH … AS MATERIALIZED` CTE joined in the `UPDATE`, never a locking `IN (…)` subquery.
   */
  async claimReplyChecks({
    organizationId,
    commentIds,
    holdMinutes,
  }: {
    organizationId: number;
    commentIds: readonly number[];
    holdMinutes: number;
  }): Promise<{ id: number; heldUntil: Date }[]> {
    if (commentIds.length === 0) return [];
    const commentIdList = sql.join(
      commentIds.map((commentId) => sql`${commentId}`),
      sql`, `,
    );
    const isWithinCap = sql`now() < ${instagram_comments.unconfirmed_reply_at} + make_interval(mins => ${INSTAGRAM_COMMENT_REPLY_CHECK_CAP_MINUTES})`;
    const result = await this.db().execute(sql`
      WITH due AS MATERIALIZED (
        SELECT ${instagram_comments.id} AS id, ${instagram_comments.commented_at} AS commented_at
        FROM ${instagram_comments}
        WHERE ${instagram_comments.organization_id} = ${organizationId}
          AND ${instagram_comments.id} IN (${commentIdList})
          AND ${instagram_comments.reply_check_at} <= now()
        FOR UPDATE SKIP LOCKED
      )
      UPDATE ${instagram_comments}
      SET reply_check_at = CASE WHEN ${isWithinCap} THEN date_trunc('milliseconds', now() + make_interval(mins => ${holdMinutes})) END,
          reply_check_count = CASE WHEN ${isWithinCap} THEN ${instagram_comments.reply_check_count} ELSE 0 END,
          unconfirmed_reply_text = CASE WHEN ${isWithinCap} THEN ${instagram_comments.unconfirmed_reply_text} END,
          unconfirmed_reply_by_user_id = CASE WHEN ${isWithinCap} THEN ${instagram_comments.unconfirmed_reply_by_user_id} END,
          unconfirmed_reply_at = CASE WHEN ${isWithinCap} THEN ${instagram_comments.unconfirmed_reply_at} END,
          updated_at = greatest(now(), ${instagram_comments.created_at})
      FROM due
      WHERE ${instagram_comments.organization_id} = ${organizationId}
        AND ${instagram_comments.id} = due.id
        AND ${instagram_comments.commented_at} = due.commented_at
      RETURNING ${instagram_comments.id} AS id, ${instagram_comments.reply_check_at} AS held_until`);
    const rows = Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? []);
    return (rows as { id: number | string; held_until: Date | string | null }[]).flatMap((row) =>
      row.held_until === null ? [] : [{ id: Number(row.id), heldUntil: new Date(row.held_until) }],
    );
  }

  /** The comment the settle task works on, by its public id — `null` when gone (CM3). */
  async findReplyCheck({
    organizationId,
    commentPublicId,
  }: {
    organizationId: number;
    commentPublicId: string;
  }): Promise<InstagramCommentReplyCheckRow | null> {
    const rows = await this.db()
      .select({
        id: instagram_comments.id,
        commented_at: instagram_comments.commented_at,
        channel_account_id: instagram_comments.channel_account_id,
        instagram_comment_id: instagram_comments.instagram_comment_id,
        unconfirmed_reply_text: instagram_comments.unconfirmed_reply_text,
        unconfirmed_reply_at: instagram_comments.unconfirmed_reply_at,
        reply_check_count: instagram_comments.reply_check_count,
        reply_check_at: instagram_comments.reply_check_at,
        deleted_at: instagram_comments.deleted_at,
      })
      .from(instagram_comments)
      .where(
        and(
          eq(instagram_comments.organization_id, organizationId),
          eq(instagram_comments.public_id, commentPublicId),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /**
   * The reply was found on Instagram (CM3): answered by the team — `reply_state` `team`, Meta's time,
   * the unconfirmed reply's user — and the unconfirmed reply cleared. `false` when the row is no
   * longer as handed.
   */
  async settleReplyFound({
    target,
    repliedAt,
  }: {
    target: InstagramCommentReplyCheckTarget;
    repliedAt: Date;
  }): Promise<boolean> {
    const updated = await this.db()
      .update(instagram_comments)
      .set({
        reply_state: 'team',
        replied_at: repliedAt,
        replied_by_user_id: sql`${instagram_comments.unconfirmed_reply_by_user_id}`,
        ...UNCONFIRMED_REPLY_CLEARED,
        updated_at: databaseUpdatedAtTimestamp(instagram_comments.created_at),
      })
      .where(replyCheckGuard(target))
      .returning({ id: instagram_comments.id });
    return updated.length > 0;
  }

  /**
   * The unconfirmed reply cleared without an answer (CM3): settled as not found — the comment shows
   * its stored state again — or, with `isDeleted`, the comment gone on Instagram and marked deleted.
   * `false` when the row is no longer as handed.
   */
  async clearReplyCheck({
    target,
    isDeleted,
  }: {
    target: InstagramCommentReplyCheckTarget;
    isDeleted: boolean;
  }): Promise<boolean> {
    const updated = await this.db()
      .update(instagram_comments)
      .set({
        ...UNCONFIRMED_REPLY_CLEARED,
        ...(isDeleted ? { deleted_at: sql`now()` } : {}),
        updated_at: databaseUpdatedAtTimestamp(instagram_comments.created_at),
      })
      .where(replyCheckGuard(target))
      .returning({ id: instagram_comments.id });
    return updated.length > 0;
  }

  /**
   * A settle read answered "not found" (CM3): counted, the next one due `afterReplyMinutes` after the
   * reply (yet not before now), or cleared for `null` minutes or past the 1-hour cap.
   */
  async countReplyCheckMiss({
    target,
    afterReplyMinutes,
  }: {
    target: InstagramCommentReplyCheckTarget;
    afterReplyMinutes: number | null;
  }): Promise<InstagramCommentReplyCheckWrite> {
    if (afterReplyMinutes === null) {
      return (await this.clearReplyCheck({ target, isDeleted: false })) ? 'cleared' : 'stale';
    }
    return this.writeNextRead({
      target,
      columns: nextReadOrCleared({
        candidate: sql`greatest(${instagram_comments.unconfirmed_reply_at} + make_interval(mins => ${afterReplyMinutes}), now())`,
        count: sql`${instagram_comments.reply_check_count} + 1`,
      }),
    });
  }

  /**
   * A settle read not answered (CM3): Meta down, busy or the pace at `wait` — read again
   * `retryMinutes` from now without counting, or cleared past the 1-hour cap.
   */
  async moveReplyCheck({
    target,
    retryMinutes,
  }: {
    target: InstagramCommentReplyCheckTarget;
    retryMinutes: number;
  }): Promise<InstagramCommentReplyCheckWrite> {
    return this.writeNextRead({
      target,
      columns: nextReadOrCleared({
        candidate: sql`now() + make_interval(mins => ${retryMinutes})`,
        count: sql`${instagram_comments.reply_check_count}`,
      }),
    });
  }

  /** One guarded settle write of {@link nextReadOrCleared}'s columns. */
  private async writeNextRead({
    target,
    columns,
  }: {
    target: InstagramCommentReplyCheckTarget;
    columns: ReturnType<typeof nextReadOrCleared>;
  }): Promise<InstagramCommentReplyCheckWrite> {
    const updated = await this.db()
      .update(instagram_comments)
      .set({
        ...columns,
        updated_at: databaseUpdatedAtTimestamp(instagram_comments.created_at),
      })
      .where(replyCheckGuard(target))
      .returning({ replyCheckAt: instagram_comments.reply_check_at });
    const [row] = updated;
    if (row === undefined) return 'stale';
    return row.replyCheckAt === null ? 'cleared' : 'moved';
  }
}

/**
 * {@link InstagramCommentRepository} bound to a job's organization handle — the webhook comment
 * intake stores the comment in the event's transaction (WC-1); the reply settle claims and writes in
 * the organization's own context (change-instagram-ux-polish CM3). Fails fast outside an organization
 * context instead of at the policy's `WITH CHECK`.
 */
export function createWorkerInstagramCommentRepository(
  databaseHandle: WorkerDatabaseHandle,
): InstagramCommentRepository {
  assertWorkerDatabaseContext(['organization']);
  return new InstagramCommentRepository(databaseHandle);
}

/**
 * {@link InstagramCommentRepository} bound to a retention maintenance handle
 * (`runGlobalRetentionWorkerJob`) — the reply settle's due listing across organizations through the
 * sweep arm the policy carries in `USING` only (change-instagram-ux-polish CM3, K3).
 */
export function createRetentionInstagramCommentRepository(
  databaseHandle: WorkerDatabaseHandle,
): InstagramCommentRepository {
  assertWorkerDatabaseContext(['global_retention_cleanup']);
  return new InstagramCommentRepository(databaseHandle);
}

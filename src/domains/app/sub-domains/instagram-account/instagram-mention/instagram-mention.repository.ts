import { and, asc, eq, getTableColumns, isNotNull, isNull, lte, type SQL, sql } from 'drizzle-orm';
import {
  assertWorkerDatabaseContext,
  type RequestScopedPostgresDatabase,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  type CursorTimestampRow,
  cursorTimestampSelection,
} from '@/shared/utils/http/pagination.util.js';
import { finishKeysetPage, resolveKeysetSort } from '@/shared/utils/http/list-query.util.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import { INSTAGRAM_MENTION_KEEP_DAYS } from './instagram-mention.constants.js';
import type { InstagramMentionSourceFilter } from './instagram-mention.types.js';
import { instagram_mentions } from './instagram-mention.schema.js';

/** One `app.instagram_mentions` row as stored. */
export type InstagramMentionRow = typeof instagram_mentions.$inferSelect;

/** A new mention row (the public id already minted). */
export type NewInstagramMention = typeof instagram_mentions.$inferInsert;

/** A mention with what route 180 shows beside it: the account's and the contact's public ids, its run. */
export type InstagramMentionViewRow = InstagramMentionRow & {
  channel_account_public_id: string;
  contact_public_id: string | null;
  automation_run_public_id: string | null;
  automation_run_status: string | null;
};

/** A list row: the view row and the cursor timestamp. */
export type InstagramMentionListRow = InstagramMentionViewRow & CursorTimestampRow;

/**
 * One mention whose text read is due (change-instagram-ux-polish MN4, WC-4) — a due-date row of the
 * text repair's listing, with what its task carries.
 */
export interface InstagramMentionTextRereadDueRow {
  id: number;
  /** `next_text_read_at` — the listing's order and cursor. */
  dueAt: Date;
  organizationId: number;
  organizationPublicId: string;
  /** `igmn_…`. */
  mentionPublicId: string;
  /** `cha_…` of the mentioned account. */
  channelAccountPublicId: string;
  /** The repair's reads done so far — the try the task is handed. */
  textRereadCount: number;
}

/**
 * One mention as the text repair's task reads it back in its organization (MN4), with whether its
 * linked contact is erased (U-D26 — such a row is given up, never filled).
 */
export type InstagramMentionTextRereadRow = Pick<
  InstagramMentionRow,
  | 'id'
  | 'mentioned_at'
  | 'channel_account_id'
  | 'source'
  | 'instagram_media_id'
  | 'instagram_comment_id'
  | 'contact_id'
  | 'is_text_read'
  | 'text_reread_count'
  | 'next_text_read_at'
> & { is_contact_erased: boolean };

/** What one text read found, as the repair stores it (the values already fitted to their columns). */
export interface InstagramMentionTextReadValues {
  text: string | null;
  permalink: string | null;
  mediaType: string | null;
  mentionedByUsername: string | null;
  mentionedByInstagramUserId: string | null;
  /** Her live contact by then, when one exists (MN5) — `null` keeps the row's own. */
  contactId: number | null;
}

/** The mention row the repair task works on, as it was handed: its keys and its try. */
export interface InstagramMentionTextRereadTarget {
  organizationId: number;
  mentionId: number;
  mentionedAt: Date;
  /** The reads done when the task was handed — the write applies only while it is still so. */
  textRereadCount: number;
  /** `next_text_read_at` as the handing claim set it (its hold end) — a later claim is another task. */
  heldUntil: Date;
}

/**
 * The mention is linked to an erased contact (U-D26): her erase cleared the text, so the row is
 * given up and never filled again.
 */
const IS_CONTACT_ERASED = sql<boolean>`EXISTS (
  SELECT 1 FROM ${contacts} AS contact
  WHERE contact.organization_id = ${instagram_mentions.organization_id}
    AND contact.id = ${instagram_mentions.contact_id}
    AND contact.deleted_at IS NOT NULL
)`;

/**
 * The guard every repair write carries: the row as it was handed (its try and the claim's hold end,
 * so only the latest claim's task writes), its text still unread and that read still due — an erase
 * (MN7), a later claim or another task's write in between makes the write a no-op. A write that
 * fills or keeps the row due (`isGivingUp` false) also needs its linked contact not erased (U-D26);
 * a give-up does not.
 */
function textRereadGuard({
  target,
  isGivingUp,
}: {
  target: InstagramMentionTextRereadTarget;
  isGivingUp: boolean;
}) {
  return and(
    eq(instagram_mentions.organization_id, target.organizationId),
    eq(instagram_mentions.id, target.mentionId),
    eq(instagram_mentions.mentioned_at, target.mentionedAt),
    eq(instagram_mentions.text_reread_count, target.textRereadCount),
    eq(instagram_mentions.is_text_read, false),
    eq(instagram_mentions.next_text_read_at, target.heldUntil),
    isGivingUp ? undefined : sql`NOT ${IS_CONTACT_ERASED}`,
  );
}

/**
 * `candidate` when it falls inside the mention's 90-day keep, else `NULL` (given up — the month part
 * is dropped by then, MN4).
 */
function withinKeep(candidate: SQL): SQL {
  return sql`CASE WHEN ${candidate} < ${instagram_mentions.mentioned_at} + make_interval(days => ${INSTAGRAM_MENTION_KEEP_DAYS}) THEN ${candidate} END`;
}

/** One page of route 180 as the repository returns it. */
export interface InstagramMentionRowPage {
  items: InstagramMentionListRow[];
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
}

/**
 * The run a mention started: the newest `mention` run of her contact carrying its once key —
 * `mention:<igmn_…>`, as the run engine's `buildOnceKey` writes it (feat-instagram-engage IM3).
 * A run starts only for a contact (E-D12) and never before the mention was stored, so the contact
 * and `started_at` bounds let `idx_automation_runs_contact` serve it and prune the runs' month parts.
 */
const MENTION_RUN = sql`(
  SELECT json_build_object('public_id', run.public_id, 'status', run.status)
  FROM app.automation_runs AS run
  WHERE run.organization_id = ${instagram_mentions.organization_id}
    AND run.contact_id = ${instagram_mentions.contact_id}
    AND run.started_at >= ${instagram_mentions.created_at} - interval '1 day'
    AND run.trigger_type = 'mention'
    AND run.once_key = 'mention:' || ${instagram_mentions.public_id}
  ORDER BY run.started_at DESC
  LIMIT 1
)`;

/** The columns every view read selects. */
const VIEW_COLUMNS = {
  ...getTableColumns(instagram_mentions),
  channel_account_public_id: channel_accounts.public_id,
  contact_public_id: contacts.public_id,
  automation_run: sql<{ public_id: string; status: string } | null>`${MENTION_RUN}`,
};

/** A row as read with {@link VIEW_COLUMNS}, before the run is split into its two fields. */
type MentionSelectRow = Omit<
  InstagramMentionListRow,
  'automation_run_public_id' | 'automation_run_status'
> & { automation_run: { public_id: string; status: string } | null };

/** The run object as its two flat fields. */
function withRunFields(row: MentionSelectRow): InstagramMentionListRow {
  const { automation_run: run, ...rest } = row;
  return {
    ...rest,
    automation_run_public_id: run?.public_id ?? null,
    automation_run_status: run?.status ?? null,
  };
}

/**
 * Reads and writes `app.instagram_mentions` (feat-instagram-engage routes-final § 2): the list of
 * route 180 and the intake's once-only insert (WC-3). Organization-scoped through the caller's unit
 * of work.
 */
export class InstagramMentionRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /** Route 180's page: the account's mentions, newest first, then id — optionally of one source. */
  async list({
    organizationId,
    channelAccountId,
    source,
    limit,
    after,
  }: {
    organizationId: number;
    channelAccountId: number;
    source: InstagramMentionSourceFilter;
    limit: number;
    after: string | undefined;
  }): Promise<InstagramMentionRowPage> {
    const { orderBy, cursorCondition, sortValueFor, filterFingerprint } =
      resolveKeysetSort<InstagramMentionListRow>({
        columns: {
          created_at: { column: instagram_mentions.mentioned_at, kind: 'created_at' },
        },
        idColumn: instagram_mentions.id,
        defaultSort: 'created_at',
        sort: undefined,
        order: 'desc',
        filters: { channel_account_id: channelAccountId, source },
        after,
      });
    const rows = (await this.db()
      .select({
        ...VIEW_COLUMNS,
        cursor_created_at: cursorTimestampSelection(instagram_mentions.mentioned_at),
      })
      .from(instagram_mentions)
      .innerJoin(
        channel_accounts,
        and(
          eq(channel_accounts.organization_id, instagram_mentions.organization_id),
          eq(channel_accounts.id, instagram_mentions.channel_account_id),
        ),
      )
      .leftJoin(
        contacts,
        and(
          eq(contacts.organization_id, instagram_mentions.organization_id),
          eq(contacts.id, instagram_mentions.contact_id),
        ),
      )
      .where(
        and(
          eq(instagram_mentions.organization_id, organizationId),
          eq(instagram_mentions.channel_account_id, channelAccountId),
          source === 'any' ? undefined : eq(instagram_mentions.source, source),
          cursorCondition,
        ),
      )
      .orderBy(...orderBy)
      .limit(limit + 1)) as MentionSelectRow[];
    const page = finishKeysetPage({
      rows: rows.map(withRunFields),
      args: { limit, sortValueFor, filterFingerprint },
    });
    return {
      items: page.items,
      limit: page.limit,
      has_more: page.has_more,
      next_cursor: page.next_cursor,
    };
  }

  /**
   * Stores a mention once (WC-3): `null` when the account already has this media's mention (and the
   * same comment, or none) — whenever it was stored, so a repeat delivery with another event time
   * stores nothing new and starts no second run.
   */
  async insertOnce(values: NewInstagramMention): Promise<InstagramMentionRow | null> {
    const existing = await this.db()
      .select({ id: instagram_mentions.id })
      .from(instagram_mentions)
      .where(
        and(
          eq(instagram_mentions.organization_id, values.organization_id),
          eq(instagram_mentions.channel_account_id, values.channel_account_id),
          eq(instagram_mentions.instagram_media_id, values.instagram_media_id),
          sql`coalesce(${instagram_mentions.instagram_comment_id}, '') = ${values.instagram_comment_id ?? ''}`,
        ),
      )
      .limit(1);
    if (existing.length > 0) return null;
    const rows = await this.db()
      .insert(instagram_mentions)
      .values(values)
      .onConflictDoNothing()
      .returning();
    return rows[0] ?? null;
  }

  /**
   * The contact erase's step (IM5): her mentions keep their place but lose her text, name and the
   * link to her post — those linked to her, and those she wrote before she was a contact (no
   * contact, the same account, her username). Answers how many were emptied.
   */
  async eraseContactMentions({
    organizationId,
    contactId,
  }: {
    organizationId: number;
    contactId: number;
  }): Promise<number> {
    // No re-read refills an erased person's mention (change-instagram-ux-polish MN7).
    const erased = {
      text: null,
      mentioned_by_username: null,
      mentioned_by_instagram_user_id: null,
      permalink: null,
      next_text_read_at: null,
    };
    const linked = await this.db()
      .update(instagram_mentions)
      .set(erased)
      .where(
        and(
          eq(instagram_mentions.organization_id, organizationId),
          eq(instagram_mentions.contact_id, contactId),
        ),
      )
      .returning({ id: instagram_mentions.id });
    // Before she was a contact: the intake links a mention only to a contact that already exists.
    const unlinked = await this.db()
      .update(instagram_mentions)
      .set(erased)
      .where(
        and(
          eq(instagram_mentions.organization_id, organizationId),
          isNull(instagram_mentions.contact_id),
          sql`(${instagram_mentions.channel_account_id}, ${instagram_mentions.mentioned_by_username}) = (
            SELECT contact.channel_account_id, contact.username
            FROM ${contacts} AS contact
            WHERE contact.organization_id = ${organizationId}
              AND contact.id = ${contactId}
              AND contact.username IS NOT NULL
          )`,
        ),
      )
      .returning({ id: instagram_mentions.id });
    return linked.length + unlinked.length;
  }

  /**
   * The text repair's due listing across organizations (change-instagram-ux-polish MN4, WC-4): the
   * mentions whose `next_text_read_at` has passed by the database's clock, oldest due first after the
   * `(dueAt, id)` cursor, at most `limit` (`idx_instagram_mentions_text_reread_due`, local to each
   * month part). Runs only on a retention handle (the policy's `USING` sweep arm).
   */
  async listTextRereadsDue({
    after,
    limit,
  }: {
    after: { dueAt: Date; id: number } | null;
    limit: number;
  }): Promise<InstagramMentionTextRereadDueRow[]> {
    const rows = await this.db()
      .select({
        id: instagram_mentions.id,
        dueAt: instagram_mentions.next_text_read_at,
        organizationId: instagram_mentions.organization_id,
        organizationPublicId: organizations.public_id,
        mentionPublicId: instagram_mentions.public_id,
        channelAccountPublicId: channel_accounts.public_id,
        textRereadCount: instagram_mentions.text_reread_count,
      })
      .from(instagram_mentions)
      .innerJoin(
        channel_accounts,
        and(
          eq(channel_accounts.organization_id, instagram_mentions.organization_id),
          eq(channel_accounts.id, instagram_mentions.channel_account_id),
        ),
      )
      .innerJoin(organizations, eq(organizations.id, instagram_mentions.organization_id))
      .where(
        and(
          isNotNull(instagram_mentions.next_text_read_at),
          lte(instagram_mentions.next_text_read_at, sql`now()`),
          after === null
            ? undefined
            : sql`(${instagram_mentions.next_text_read_at}, ${instagram_mentions.id}) > (${after.dueAt.toISOString()}::timestamptz, ${after.id})`,
        ),
      )
      .orderBy(asc(instagram_mentions.next_text_read_at), asc(instagram_mentions.id))
      .limit(limit);
    return rows.flatMap((row) => (row.dueAt === null ? [] : [{ ...row, dueAt: row.dueAt }]));
  }

  /**
   * Claims the organization's listed mentions still due (MN4, the missed-comment sweep's claim): each
   * taken `FOR UPDATE SKIP LOCKED` (one another round holds is left) and moved `holdMinutes` on by the
   * database's clock — a lost task finds it due again then — the hold's end kept at millisecond
   * precision so a task can carry it exactly. Returns the mentions it claimed, each with its hold's
   * end (the task's {@link InstagramMentionTextRereadTarget.heldUntil}). The locking pick is a
   * `WITH … AS MATERIALIZED` CTE joined in the `UPDATE`, never a locking `IN (…)` subquery.
   */
  async claimTextRereads({
    organizationId,
    mentionIds,
    holdMinutes,
  }: {
    organizationId: number;
    mentionIds: readonly number[];
    holdMinutes: number;
  }): Promise<{ id: number; heldUntil: Date }[]> {
    if (mentionIds.length === 0) return [];
    const mentionIdList = sql.join(
      mentionIds.map((mentionId) => sql`${mentionId}`),
      sql`, `,
    );
    const result = await this.db().execute(sql`
      WITH due AS MATERIALIZED (
        SELECT ${instagram_mentions.id} AS id, ${instagram_mentions.mentioned_at} AS mentioned_at
        FROM ${instagram_mentions}
        WHERE ${instagram_mentions.organization_id} = ${organizationId}
          AND ${instagram_mentions.id} IN (${mentionIdList})
          AND ${instagram_mentions.next_text_read_at} <= now()
          AND NOT ${instagram_mentions.is_text_read}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE ${instagram_mentions}
      SET next_text_read_at = date_trunc('milliseconds', now() + make_interval(mins => ${holdMinutes}))
      FROM due
      WHERE ${instagram_mentions.organization_id} = ${organizationId}
        AND ${instagram_mentions.id} = due.id
        AND ${instagram_mentions.mentioned_at} = due.mentioned_at
      RETURNING ${instagram_mentions.id} AS id, ${instagram_mentions.next_text_read_at} AS held_until`);
    const rows = Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? []);
    return (rows as { id: number | string; held_until: Date | string }[]).map((row) => ({
      id: Number(row.id),
      heldUntil: new Date(row.held_until),
    }));
  }

  /**
   * The mention the text repair's task works on, by its public id, with whether its linked contact is
   * erased (U-D26) — `null` when gone (MN4).
   */
  async findTextReread({
    organizationId,
    mentionPublicId,
  }: {
    organizationId: number;
    mentionPublicId: string;
  }): Promise<InstagramMentionTextRereadRow | null> {
    const rows = await this.db()
      .select({
        id: instagram_mentions.id,
        mentioned_at: instagram_mentions.mentioned_at,
        channel_account_id: instagram_mentions.channel_account_id,
        source: instagram_mentions.source,
        instagram_media_id: instagram_mentions.instagram_media_id,
        instagram_comment_id: instagram_mentions.instagram_comment_id,
        contact_id: instagram_mentions.contact_id,
        is_text_read: instagram_mentions.is_text_read,
        text_reread_count: instagram_mentions.text_reread_count,
        next_text_read_at: instagram_mentions.next_text_read_at,
        is_contact_erased: IS_CONTACT_ERASED,
      })
      .from(instagram_mentions)
      .where(
        and(
          eq(instagram_mentions.organization_id, organizationId),
          eq(instagram_mentions.public_id, mentionPublicId),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /**
   * A repair read answered (MN4): the text and what came with it stored, `is_text_read` set, the
   * read counted and no further read due. `false` when the row is no longer as handed (the guard).
   */
  async saveTextReread({
    target,
    read,
  }: {
    target: InstagramMentionTextRereadTarget;
    read: InstagramMentionTextReadValues;
  }): Promise<boolean> {
    const updated = await this.db()
      .update(instagram_mentions)
      .set({
        text: read.text,
        permalink: read.permalink,
        media_type: read.mediaType,
        mentioned_by_username: read.mentionedByUsername,
        mentioned_by_instagram_user_id: read.mentionedByInstagramUserId,
        contact_id: sql`coalesce(${read.contactId}::bigint, ${instagram_mentions.contact_id})`,
        is_text_read: true,
        text_reread_count: sql`${instagram_mentions.text_reread_count} + 1`,
        next_text_read_at: null,
      })
      .where(textRereadGuard({ target, isGivingUp: false }))
      .returning({ id: instagram_mentions.id });
    return updated.length > 0;
  }

  /**
   * A repair read not answered (MN4): counted, the next one due `afterIntakeMinutes` after the
   * mention — yet at least `gapMinutes` from now, so a late read (a back-filled row) keeps the spacing
   * — or `NULL` (given up) for `null` minutes or past the 90-day keep. `false` when the row is no
   * longer as handed.
   */
  async countTextRereadMiss({
    target,
    afterIntakeMinutes,
    gapMinutes,
  }: {
    target: InstagramMentionTextRereadTarget;
    afterIntakeMinutes: number | null;
    gapMinutes: number;
  }): Promise<boolean> {
    const next =
      afterIntakeMinutes === null
        ? sql`NULL::timestamptz`
        : withinKeep(
            sql`greatest(${instagram_mentions.mentioned_at} + make_interval(mins => ${afterIntakeMinutes}), now() + make_interval(mins => ${gapMinutes}))`,
          );
    const updated = await this.db()
      .update(instagram_mentions)
      .set({
        text_reread_count: sql`${instagram_mentions.text_reread_count} + 1`,
        next_text_read_at: next,
      })
      .where(textRereadGuard({ target, isGivingUp: false }))
      .returning({ id: instagram_mentions.id });
    return updated.length > 0;
  }

  /**
   * A repair read given up because the mention's account or organization is no longer live
   * (change-instagram-ux-polish U-D23): its next read cleared, by public id within the job's
   * organization — the organization's internal id read by its public id (the policy's own lookup), as
   * no live account names it any more. Guarded by the try and the claim's hold end as handed; `false`
   * when nothing was written.
   */
  async giveUpTextRereadByPublicId({
    organizationPublicId,
    mentionPublicId,
    textRereadCount,
    heldUntil,
  }: {
    organizationPublicId: string;
    mentionPublicId: string;
    textRereadCount: number;
    heldUntil: Date;
  }): Promise<boolean> {
    const updated = await this.db()
      .update(instagram_mentions)
      .set({ next_text_read_at: null })
      .where(
        and(
          eq(
            instagram_mentions.organization_id,
            sql`(SELECT ${organizations.id} FROM ${organizations} WHERE ${organizations.public_id} = ${organizationPublicId})`,
          ),
          eq(instagram_mentions.public_id, mentionPublicId),
          eq(instagram_mentions.text_reread_count, textRereadCount),
          eq(instagram_mentions.is_text_read, false),
          eq(instagram_mentions.next_text_read_at, heldUntil),
        ),
      )
      .returning({ id: instagram_mentions.id });
    return updated.length > 0;
  }

  /**
   * A repair read not made (MN4): moved `holdMinutes` on without counting (Meta's usage at the
   * background line), or given up (`null` — the account gone, its token refused), the 90-day keep the
   * bound either way. `false` when the row is no longer as handed.
   */
  async moveTextReread({
    target,
    holdMinutes,
  }: {
    target: InstagramMentionTextRereadTarget;
    holdMinutes: number | null;
  }): Promise<boolean> {
    const next =
      holdMinutes === null
        ? sql`NULL::timestamptz`
        : withinKeep(sql`now() + make_interval(mins => ${holdMinutes})`);
    const updated = await this.db()
      .update(instagram_mentions)
      .set({ next_text_read_at: next })
      .where(textRereadGuard({ target, isGivingUp: holdMinutes === null }))
      .returning({ id: instagram_mentions.id });
    return updated.length > 0;
  }
}

/**
 * {@link InstagramMentionRepository} bound to a job's organization handle — the webhook mention
 * intake stores the mention in the event's unit (WC-3); the text repair claims and writes in the
 * organization's own context (MN4).
 */
export function createWorkerInstagramMentionRepository(
  databaseHandle: WorkerDatabaseHandle,
): InstagramMentionRepository {
  assertWorkerDatabaseContext(['organization']);
  return new InstagramMentionRepository(databaseHandle);
}

/**
 * {@link InstagramMentionRepository} bound to a retention maintenance handle
 * (`runGlobalRetentionWorkerJob`) — the text repair's due listing across organizations through the
 * sweep arm the policy carries in `USING` only (change-instagram-ux-polish MN4, K3).
 */
export function createRetentionInstagramMentionRepository(
  databaseHandle: WorkerDatabaseHandle,
): InstagramMentionRepository {
  assertWorkerDatabaseContext(['global_retention_cleanup']);
  return new InstagramMentionRepository(databaseHandle);
}

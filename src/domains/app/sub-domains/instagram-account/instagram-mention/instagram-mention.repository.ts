import { and, eq, getTableColumns, isNull, sql } from 'drizzle-orm';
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
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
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
    const erased = {
      text: null,
      mentioned_by_username: null,
      mentioned_by_instagram_user_id: null,
      permalink: null,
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
}

/**
 * {@link InstagramMentionRepository} bound to a job's organization handle — the webhook mention
 * intake stores the mention in the event's unit (WC-3).
 */
export function createWorkerInstagramMentionRepository(
  databaseHandle: WorkerDatabaseHandle,
): InstagramMentionRepository {
  assertWorkerDatabaseContext(['organization']);
  return new InstagramMentionRepository(databaseHandle);
}

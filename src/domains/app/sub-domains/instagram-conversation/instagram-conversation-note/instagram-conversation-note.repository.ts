import { and, eq, getTableColumns, isNull, sql } from 'drizzle-orm';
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
import { instagram_conversation_notes } from './instagram-conversation-note.schema.js';

/** One `app.instagram_conversation_notes` row as Drizzle reads it. */
export type InstagramConversationNoteRow = typeof instagram_conversation_notes.$inferSelect;

/** A note with its author as route 167 shows it. */
export type InstagramConversationNoteViewRow = InstagramConversationNoteRow & {
  /** `mem_…` of the author; `null` once the author's user was purged (`ON DELETE SET NULL`). */
  author_membership_public_id: string | null;
  /** The author's user id — the service resolves the name (`auth.users` is FORCE RLS). */
  author_user_id: number | null;
};

/** A view row with the author's name the service resolved — what the serializer reads. */
export type InstagramConversationNoteNamedRow = InstagramConversationNoteViewRow & {
  author_first_name: string | null;
  author_last_name: string | null;
};

/** A list row: the view row and the cursor timestamp. */
export type InstagramConversationNoteListRow = InstagramConversationNoteViewRow &
  CursorTimestampRow;

/** One page of route 167 as the repository returns it. */
export interface InstagramConversationNotePage {
  items: InstagramConversationNoteListRow[];
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
}

/** The columns every view read selects. */
const VIEW_COLUMNS = {
  ...getTableColumns(instagram_conversation_notes),
  author_membership_public_id: memberships.public_id,
  author_user_id: memberships.user_id,
};

/**
 * The member who wrote the note (kept as history when the member leaves; a left join — the author
 * is empty once the user was purged).
 */
const AUTHOR_JOIN = and(
  eq(memberships.organization_id, instagram_conversation_notes.organization_id),
  eq(memberships.id, instagram_conversation_notes.author_membership_id),
);

/** A live note — not soft-deleted. */
const LIVE_NOTE = isNull(instagram_conversation_notes.deleted_at);

/**
 * `app.instagram_conversation_notes` reads and writes (feat-instagram-inbox routes-final § 2.C,
 * ROUTE row R9): route 167's page, one live note by public id, the insert and the soft delete.
 *
 * @remarks
 * - **Algorithm:** every read and write is scoped by `organization_id` and the conversation; the list
 *   reads live notes only, newest first, on the partial list index.
 * - **Failure modes:** database errors propagate.
 * - **Side effects:** the writes change note rows only.
 * - **Notes:** runs inside the caller's `withAppDatabaseContext`.
 */
export class InstagramConversationNoteRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /** Route 167's page: the conversation's live notes, newest first, then id. */
  async list({
    organizationId,
    conversationId,
    limit,
    after,
  }: {
    organizationId: number;
    conversationId: number;
    limit: number;
    after: string | undefined;
  }): Promise<InstagramConversationNotePage> {
    const { orderBy, cursorCondition, sortValueFor, filterFingerprint } =
      resolveKeysetSort<InstagramConversationNoteListRow>({
        columns: {
          created_at: { column: instagram_conversation_notes.created_at, kind: 'created_at' },
        },
        idColumn: instagram_conversation_notes.id,
        defaultSort: 'created_at',
        sort: undefined,
        order: 'desc',
        filters: {},
        after,
      });
    const rows = (await this.db()
      .select({
        ...VIEW_COLUMNS,
        cursor_created_at: cursorTimestampSelection(instagram_conversation_notes.created_at),
      })
      .from(instagram_conversation_notes)
      .leftJoin(memberships, AUTHOR_JOIN)
      .where(
        and(
          eq(instagram_conversation_notes.organization_id, organizationId),
          eq(instagram_conversation_notes.instagram_conversation_id, conversationId),
          LIVE_NOTE,
          cursorCondition,
        ),
      )
      .orderBy(...orderBy)
      .limit(limit + 1)) as InstagramConversationNoteListRow[];
    const page = finishKeysetPage({ rows, args: { limit, sortValueFor, filterFingerprint } });
    return {
      items: page.items,
      limit: page.limit,
      has_more: page.has_more,
      next_cursor: page.next_cursor,
    };
  }

  /** One live note of this conversation by its `igcn_…` id, with its author, or `null`. */
  async findLiveViewByPublicId({
    organizationId,
    conversationId,
    notePublicId,
  }: {
    organizationId: number;
    conversationId: number;
    notePublicId: string;
  }): Promise<InstagramConversationNoteViewRow | null> {
    const rows = await this.db()
      .select(VIEW_COLUMNS)
      .from(instagram_conversation_notes)
      .leftJoin(memberships, AUTHOR_JOIN)
      .where(
        and(
          eq(instagram_conversation_notes.organization_id, organizationId),
          eq(instagram_conversation_notes.instagram_conversation_id, conversationId),
          eq(instagram_conversation_notes.public_id, notePublicId),
          LIVE_NOTE,
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /** Inserts one note; answers its id. */
  async insert(values: typeof instagram_conversation_notes.$inferInsert): Promise<number> {
    const [row] = await this.db()
      .insert(instagram_conversation_notes)
      .values(values)
      .returning({ id: instagram_conversation_notes.id });
    if (row === undefined) throw new Error('note insert returned no row');
    return row.id;
  }

  /** Soft-deletes one live note; `false` when it is already gone (a concurrent delete). */
  async softDelete({
    organizationId,
    noteId,
  }: {
    organizationId: number;
    noteId: number;
  }): Promise<boolean> {
    const rows = await this.db()
      .update(instagram_conversation_notes)
      .set({ deleted_at: sql`now()`, updated_at: sql`now()` })
      .where(
        and(
          eq(instagram_conversation_notes.organization_id, organizationId),
          eq(instagram_conversation_notes.id, noteId),
          LIVE_NOTE,
        ),
      )
      .returning({ id: instagram_conversation_notes.id });
    return rows.length > 0;
  }
}

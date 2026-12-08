import { and, count, eq, getTableColumns, ne, sql } from 'drizzle-orm';
import {
  type RequestScopedPostgresDatabase,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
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
import { SAVED_REPLY_CAP_ADVISORY_LOCK_NAMESPACE } from './saved-reply.constants.js';
import { saved_replies } from './saved-reply.schema.js';
import type { SavedReplySortField } from './saved-reply.constants.js';

/** `updated_at` for every change of a saved reply — never before the row's `created_at`. */
const savedReplyUpdatedAtTimestamp = databaseUpdatedAtTimestamp(saved_replies.created_at);

/** One `app.saved_replies` row as Drizzle reads it. */
export type SavedReplyRow = typeof saved_replies.$inferSelect;

/** A list row: the row and the cursor timestamp. */
export type SavedReplyListRow = SavedReplyRow & CursorTimestampRow;

/** One page of route 170 as the repository returns it. */
export interface SavedReplyListPage {
  items: SavedReplyListRow[];
  total: number | null;
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
}

/** The organization and the saved reply a write names. */
interface SavedReplyKey {
  organizationId: number;
  savedReplyId: number;
}

/**
 * Data access for `app.saved_replies` (feat-instagram-inbox routes-final § 3): the organization's
 * reusable reply texts — the list, one, add, change, delete, and the use count route 165 raises.
 *
 * @remarks
 * Every query names the organization (and FORCE RLS backs it); a title compares in lower case, the
 * unique index's own form (SR3).
 */
export class SavedReplyRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /**
   * Serializes the organization's adds until this transaction ends (the row cap's lock) — a
   * transaction-scoped advisory lock keyed on the organization.
   */
  async lockOrganizationAdds(organizationId: number): Promise<void> {
    await this.db().execute(
      sql`SELECT pg_advisory_xact_lock(${SAVED_REPLY_CAP_ADVISORY_LOCK_NAMESPACE}::integer, ${organizationId}::integer)`,
    );
  }

  /** How many saved replies the organization holds. */
  async countForOrganization(organizationId: number): Promise<number> {
    const rows = await this.db()
      .select({ value: count() })
      .from(saved_replies)
      .where(eq(saved_replies.organization_id, organizationId));
    return Number(rows[0]?.value ?? 0);
  }

  /** Whether another of the organization's saved replies has this title in any case (SR3). */
  async isTitleTaken({
    organizationId,
    title,
    exceptSavedReplyId,
  }: {
    organizationId: number;
    title: string;
    exceptSavedReplyId?: number;
  }): Promise<boolean> {
    const rows = await this.db()
      .select({ id: saved_replies.id })
      .from(saved_replies)
      .where(
        and(
          eq(saved_replies.organization_id, organizationId),
          sql`lower(${saved_replies.title}) = lower(${title})`,
          exceptSavedReplyId === undefined ? undefined : ne(saved_replies.id, exceptSavedReplyId),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  /** One page of the organization's saved replies (route 170), with the capped total on the first. */
  async list({
    organizationId,
    query,
  }: {
    organizationId: number;
    query: {
      q: string | undefined;
      sort: SavedReplySortField;
      order: 'asc' | 'desc';
      limit: number;
      after: string | undefined;
    };
  }): Promise<SavedReplyListPage> {
    const where = and(
      eq(saved_replies.organization_id, organizationId),
      buildSearchCondition({ columns: [saved_replies.title], q: query.q }),
    );
    const { orderBy, cursorCondition, sortValueFor, filterFingerprint } =
      resolveKeysetSort<SavedReplyListRow>({
        columns: {
          title: { column: saved_replies.title, kind: 'text', getSortValue: (row) => row.title },
          use_count: {
            column: saved_replies.use_count,
            kind: 'integer',
            getSortValue: (row) => String(row.use_count),
          },
        },
        idColumn: saved_replies.id,
        defaultSort: 'title',
        sort: query.sort,
        order: query.order,
        q: query.q,
        after: query.after,
      });
    const rows = (await this.db()
      .select({
        ...getTableColumns(saved_replies),
        cursor_created_at: cursorTimestampSelection(saved_replies.created_at),
      })
      .from(saved_replies)
      .where(and(where, cursorCondition))
      .orderBy(...orderBy)
      .limit(query.limit + 1)) as SavedReplyListRow[];
    const page = finishKeysetPage({
      rows,
      args: { limit: query.limit, sortValueFor, filterFingerprint },
    });
    const total =
      query.after === undefined
        ? await countWithCap({ database: this.db(), table: saved_replies, where })
        : null;
    return { ...page, total };
  }

  /**
   * The organization's saved reply with this public id (routes 172–174, 165); `null` when absent or
   * another organization's. `lock` takes `FOR UPDATE` (change, delete, a reply's use).
   */
  async findByPublicId({
    organizationId,
    savedReplyPublicId,
    lock = false,
  }: {
    organizationId: number;
    savedReplyPublicId: string;
    lock?: boolean;
  }): Promise<SavedReplyRow | null> {
    const query = this.db()
      .select()
      .from(saved_replies)
      .where(
        and(
          eq(saved_replies.organization_id, organizationId),
          eq(saved_replies.public_id, savedReplyPublicId),
        ),
      )
      .limit(1);
    const rows = lock ? await query.for('update') : await query;
    return rows[0] ?? null;
  }

  /** Adds a saved reply (route 171). */
  async insert({
    organizationId,
    title,
    text,
    createdByUserId,
  }: {
    organizationId: number;
    title: string;
    text: string;
    createdByUserId: number | null;
  }): Promise<SavedReplyRow> {
    const rows = await runInsertWithPublicIdentifierRetry({
      insert: () =>
        this.db()
          .insert(saved_replies)
          .values({
            public_id: generatePublicId('savedReply'),
            organization_id: organizationId,
            title,
            text,
            created_by_user_id: createdByUserId,
            updated_by_user_id: createdByUserId,
          })
          .returning(),
    });
    const row = rows[0];
    if (row === undefined) throw new Error('saved reply insert returned no row');
    return row;
  }

  /** Writes a saved reply's title and text (route 173); `null` when it is gone. */
  async update({
    organizationId,
    savedReplyId,
    values,
    updatedByUserId,
  }: SavedReplyKey & {
    values: { title?: string; text?: string };
    updatedByUserId: number | null;
  }): Promise<SavedReplyRow | null> {
    const rows = await this.db()
      .update(saved_replies)
      .set({
        ...values,
        updated_by_user_id: updatedByUserId,
        updated_at: savedReplyUpdatedAtTimestamp,
      })
      .where(
        and(eq(saved_replies.organization_id, organizationId), eq(saved_replies.id, savedReplyId)),
      )
      .returning();
    return rows[0] ?? null;
  }

  /** Deletes a saved reply for good (route 174, SR5); `false` when it was already gone. */
  async delete({ organizationId, savedReplyId }: SavedReplyKey): Promise<boolean> {
    const rows = await this.db()
      .delete(saved_replies)
      .where(
        and(eq(saved_replies.organization_id, organizationId), eq(saved_replies.id, savedReplyId)),
      )
      .returning({ id: saved_replies.id });
    return rows.length > 0;
  }

  /**
   * Counts one use (route 165 with `saved_reply_id`, SR4): `use_count + 1` and `last_used_at`, in
   * the reply's transaction. `updated_at` is left alone — a use is not an edit.
   */
  async recordUse({
    organizationId,
    savedReplyId,
    usedAt,
  }: SavedReplyKey & { usedAt: Date }): Promise<void> {
    await this.db()
      .update(saved_replies)
      .set({ use_count: sql`${saved_replies.use_count} + 1`, last_used_at: usedAt })
      .where(
        and(eq(saved_replies.organization_id, organizationId), eq(saved_replies.id, savedReplyId)),
      );
  }
}

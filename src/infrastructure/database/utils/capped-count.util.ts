import { count, sql, type SQL } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { LIST_TOTAL_COUNT_CAP } from '@/shared/constants/pagination.constants.js';

/** One inner join of a capped count: the joined table and its join condition. */
export interface CountWithCapJoin {
  table: PgTable;
  on: SQL | undefined;
}

/** Inputs for {@link countWithCap}. */
export interface CountWithCapOptions {
  database: RequestScopedPostgresDatabase;
  table: PgTable;
  where: SQL | undefined;
  cap?: number;
  /**
   * Inner joins the `where` reads beside `table` (feat-audience CT13 — a contact filter on her
   * activity row); absent or empty, the count reads `table` alone.
   */
  joins?: readonly CountWithCapJoin[];
}

/**
 * Counts rows matching `where` but stops scanning once `cap` rows are seen,
 * by counting over a `LIMIT cap` subquery. Used to back opt-in `include_total`
 * list responses without letting an unbounded `count(*)` scan a whole table.
 *
 * @remarks
 * - **Algorithm:** `SELECT count(*) FROM (SELECT 1 FROM table [INNER JOIN …] WHERE ... LIMIT cap)`.
 *   PostgreSQL halts the inner scan after `cap` qualifying rows, bounding work. Each of `joins` is an
 *   inner join, so a 1:1 join (a contact's activity row) keeps the count of `table`'s rows.
 * - **Notes:** A returned value equal to `cap` means "at least `cap`", not an
 *   exact total. The cap defaults to {@link LIST_TOTAL_COUNT_CAP}.
 * - **Side effects:** None beyond the read query.
 */
export async function countWithCap(options: CountWithCapOptions): Promise<number> {
  const { database, table, where, joins = [] } = options;
  const cap = options.cap ?? LIST_TOTAL_COUNT_CAP;
  let cappedQuery = database.select({ marker: sql<number>`1` }).from(table).$dynamic();
  for (const join of joins) {
    cappedQuery = cappedQuery.innerJoin(join.table, join.on);
  }
  const cappedSubquery = cappedQuery.where(where).limit(cap).as('capped_total');
  const rows = await database.select({ count: count() }).from(cappedSubquery);
  return rows[0]?.count ?? 0;
}

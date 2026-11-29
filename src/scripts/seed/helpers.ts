/**
 * Shared seed script utilities. Orchestration only — no entity insert logic.
 * Domain seeds live in src/domains/<domain>/.../*.seed.ts
 */
export { closeDatabase } from '@/infrastructure/database/connection.js';

/** Rows per insert statement of a set-based seeder (well under Postgres' 65,535 bind parameters). */
export const SEED_INSERT_BATCH_SIZE = 1000;

/**
 * Splits `rows` into consecutive batches of at most `size` rows — one insert statement each.
 *
 * @remarks
 * Algorithm: plain slicing, order kept. Failure modes: none (an empty list gives no batch).
 * Side effects: none.
 */
export function splitIntoSeedBatches<T>({
  rows,
  size = SEED_INSERT_BATCH_SIZE,
}: {
  rows: readonly T[];
  size?: number;
}): T[][] {
  const batches: T[][] = [];
  for (let start = 0; start < rows.length; start += size) {
    batches.push(rows.slice(start, start + size));
  }
  return batches;
}

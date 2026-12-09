import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { eq, sql as drizzleSql } from 'drizzle-orm';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import {
  grantMeepzoBeAppRoleForTests,
  executeAsMeepzoBeAppUser,
} from '@/tests/helpers/rls-matrix.helper.js';
import {
  runWithPinnedDatabaseHandle,
  type RequestScopedPostgresDatabase,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import { UserRepository } from '@/domains/user/user.repository.js';
import { users } from '@/domains/user/user.schema.js';
import { LAST_ACTIVE_WRITE_INTERVAL_SECONDS } from '@/domains/user/user.service.js';

/**
 * change-billing-and-team D12 — a member's "last seen" under FORCE RLS, as the non-superuser
 * `meepzo_be_app` role (the local/CI superuser would hide both failures).
 *
 * - **Read:** the member list runs under organization-only context, where `auth.users` shows no row
 *   to anyone but its owner; the SECURITY DEFINER `auth.resolve_user_summaries_by_ids` must answer
 *   `last_active_at` there (migration 20261209163445). It fails if the column is dropped from the
 *   resolver or the list reverts to a plain join.
 * - **Write:** `POST /auth/refresh` writes the time in the user's own context; the owner policy's
 *   WITH CHECK keeps any other context from touching the row.
 */
function rowsFromResult(result: unknown): Record<string, unknown>[] {
  return (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as Record<
    string,
    unknown
  >[];
}

describe("Security: a user's last activity under FORCE RLS (D12)", () => {
  const repository = new UserRepository();

  beforeAll(async () => {
    await grantMeepzoBeAppRoleForTests();
  });

  beforeEach(async () => {
    await cleanupDatabase();
  });

  it('the user-summary resolver answers last_active_at under meepzo_be_app with NO user context', async () => {
    const seen = await createTestUser();
    const never = await createTestUser();
    const lastActiveAt = new Date('2026-12-09T09:30:00.000Z');
    await getOperatorDatabase()
      .update(users)
      .set({ last_active_at: lastActiveAt })
      .where(eq(users.id, seen.id));

    const resolved = await executeAsMeepzoBeAppUser(null, async (transaction) =>
      rowsFromResult(
        await transaction.execute(
          drizzleSql`SELECT id, last_active_at FROM auth.resolve_user_summaries_by_ids(ARRAY[${seen.id}, ${never.id}]::bigint[])`,
        ),
      ),
    );

    const byUserId = new Map(resolved.map((row) => [Number(row.id), row.last_active_at]));
    expect(new Date(byUserId.get(seen.id) as string | Date).toISOString()).toBe(
      lastActiveAt.toISOString(),
    );
    expect(byUserId.get(never.id)).toBeNull();
  });

  it("writes only in the user's own context — another user's context changes no row", async () => {
    const owner = await createTestUser();
    const intruder = await createTestUser();

    const writeAs = (contextUserPublicId: string) =>
      executeAsMeepzoBeAppUser(contextUserPublicId, async (transaction) =>
        runWithPinnedDatabaseHandle({
          databaseHandle: transaction as unknown as RequestScopedPostgresDatabase,
          callback: () =>
            repository.recordLastActive(owner.public_id, LAST_ACTIVE_WRITE_INTERVAL_SECONDS),
        }),
      );

    expect(await writeAs(intruder.public_id)).toBe(false);
    const [untouched] = await getOperatorDatabase()
      .select({ last_active_at: users.last_active_at })
      .from(users)
      .where(eq(users.id, owner.id));
    expect(untouched!.last_active_at).toBeNull();

    expect(await writeAs(owner.public_id)).toBe(true);
    const [written] = await getOperatorDatabase()
      .select({ last_active_at: users.last_active_at })
      .from(users)
      .where(eq(users.id, owner.id));
    expect(written!.last_active_at).not.toBeNull();
  });
});

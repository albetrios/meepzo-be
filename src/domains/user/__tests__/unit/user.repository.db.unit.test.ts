import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { users } from '@/domains/user/user.schema.js';
import { LAST_ACTIVE_WRITE_INTERVAL_SECONDS } from '@/domains/user/user.service.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { UserRepository } from '@/domains/user/user.repository.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';

describe('UserRepository (database)', () => {
  const repository = new UserRepository();

  beforeEach(async () => {
    await cleanupDatabase();
  });

  it('finds, updates, lists, suspends, and soft-deletes users', async () => {
    const user = await createTestUser({ email: 'repo-user@example.com' });

    const byEmail = await repository.findByEmail('repo-user@example.com');
    expect(byEmail?.public_id).toBe(user.public_id);

    const byPublicId = await repository.findByPublicId(user.public_id);
    expect(byPublicId?.id).toBe(user.id);

    const byId = await repository.findById(user.id);
    expect(byId?.email).toBe('repo-user@example.com');

    const updated = await repository.update(user.public_id, { first_name: 'Updated' });
    expect(updated?.first_name).toBe('Updated');

    await repository.updateEmailVerified(user.public_id);
    const verified = await repository.findByPublicId(user.public_id);
    expect(verified?.is_email_verified).toBe(true);

    await repository.markOnboardingComplete(user.public_id);
    const onboarded = await repository.findByPublicId(user.public_id);
    expect(onboarded?.onboarding_completed_at).not.toBeNull();
    // Idempotent: a second call preserves the original timestamp.
    const firstStamp = onboarded?.onboarding_completed_at;
    await repository.markOnboardingComplete(user.public_id);
    const reonboarded = await repository.findByPublicId(user.public_id);
    expect(reonboarded?.onboarding_completed_at).toEqual(firstStamp);

    const listed = await repository.findMany({ limit: 20, search: 'repo-user' });
    expect(listed.items.some((row) => row.public_id === user.public_id)).toBe(true);
    expect(listed.total).toBeNull();

    const listedWithTotal = await repository.findMany({
      limit: 20,
      search: 'repo-user',
      include_total: true,
    });
    expect(listedWithTotal.total).toBeGreaterThanOrEqual(1);

    const suspended = await repository.suspend(user.public_id);
    expect(suspended?.status).toBe('SUSPENDED');

    const unsuspended = await repository.unsuspend(user.public_id);
    expect(unsuspended?.status).toBe('ACTIVE');

    await repository.updateMfaEnabled(user.public_id, true);
    const withMfa = await repository.findByPublicId(user.public_id);
    expect(withMfa?.is_mfa_enabled).toBe(true);

    const adminUpdated = await repository.adminUpdate(user.public_id, { status: 'SUSPENDED' });
    expect(adminUpdated?.status).toBe('SUSPENDED');

    // Soft-delete is a two-phase contract: deletion must be marked started before the row can be
    // soft-deleted (mirrors UserService.softDeleteUserWithOffboarding).
    await repository.markDeletionStarted(user.public_id);
    await repository.softDelete(user.public_id);
    const afterDelete = await repository.findByPublicId(user.public_id);
    expect(afterDelete).toBeNull();
  });

  it('softDelete is a no-op without markDeletionStarted (two-phase guard blocks the delete)', async () => {
    // The soft-delete UPDATE guards on `deletion_started_at IS NOT NULL`. Skipping the mark phase
    // must match 0 rows — returns null and leaves the row live — so a stray soft-delete can never
    // bypass the offboarding sequence that markDeletionStarted gates.
    const user = await createTestUser({ email: 'no-mark-softdelete@example.com' });

    const result = await repository.softDelete(user.public_id);
    expect(result).toBeNull();

    const stillLive = await repository.findByPublicId(user.public_id);
    expect(stillLive?.public_id).toBe(user.public_id);
    expect(stillLive?.deleted_at).toBeNull();
  });

  it('recordLastActive writes the time at most once per window and leaves updated_at alone (D12)', async () => {
    const user = await createTestUser({ email: 'last-active@example.com' });
    const readStored = async () => {
      const [row] = await getOperatorDatabase()
        .select({ last_active_at: users.last_active_at, updated_at: users.updated_at })
        .from(users)
        .where(eq(users.id, user.id));
      return row!;
    };

    // Never active → written.
    expect(
      await repository.recordLastActive(user.public_id, LAST_ACTIVE_WRITE_INTERVAL_SECONDS),
    ).toBe(true);
    const written = await readStored();
    expect(written.last_active_at).not.toBeNull();
    expect(written.updated_at).toEqual(user.updated_at);

    // Inside the window → the guarded update matches no row; the time stays.
    expect(
      await repository.recordLastActive(user.public_id, LAST_ACTIVE_WRITE_INTERVAL_SECONDS),
    ).toBe(false);
    expect((await readStored()).last_active_at).toEqual(written.last_active_at);

    // Older than the window → written again.
    const longAgo = new Date(Date.now() - (LAST_ACTIVE_WRITE_INTERVAL_SECONDS + 60) * 1_000);
    await getOperatorDatabase()
      .update(users)
      .set({ last_active_at: longAgo })
      .where(eq(users.id, user.id));
    expect(
      await repository.recordLastActive(user.public_id, LAST_ACTIVE_WRITE_INTERVAL_SECONDS),
    ).toBe(true);
    expect((await readStored()).last_active_at!.getTime()).toBeGreaterThan(longAgo.getTime());

    // A deleted user is never written.
    await getOperatorDatabase()
      .update(users)
      .set({ deleted_at: new Date(), last_active_at: longAgo })
      .where(eq(users.id, user.id));
    expect(
      await repository.recordLastActive(user.public_id, LAST_ACTIVE_WRITE_INTERVAL_SECONDS),
    ).toBe(false);
  });

  it('insertOAuthUser inserts oauth user with the supplied public_id', async () => {
    const publicId = generatePublicId('user');
    const oauthUser = await repository.insertOAuthUser(publicId, {
      email: 'oauth-user@example.com',
      first_name: 'OAuth',
      is_email_verified: true,
    });
    expect(oauthUser.public_id).toBe(publicId);
    expect(oauthUser.email).toBe('oauth-user@example.com');
    expect(oauthUser.is_email_verified).toBe(true);
  });

  // audit #13: admin search is now case-INSENSITIVE (was `like` — "john" missed "John") and
  // matches against the concatenated display name, targeting the trigram GIN indexes.
  it('admin search is case-insensitive and matches the display name (audit #13)', async () => {
    const user = await createTestUser({
      email: 'case-search-target@example.com',
      firstName: 'Johnathan',
      lastName: 'Quibblesworth',
    });

    const byFirstNameLower = await repository.findMany({ limit: 20, search: 'johnathan' });
    expect(byFirstNameLower.items.some((row) => row.public_id === user.public_id)).toBe(true);

    const byDisplayName = await repository.findMany({ limit: 20, search: 'johnathan quibbles' });
    expect(byDisplayName.items.some((row) => row.public_id === user.public_id)).toBe(true);

    const byEmailUpper = await repository.findMany({ limit: 20, search: 'CASE-SEARCH-TARGET' });
    expect(byEmailUpper.items.some((row) => row.public_id === user.public_id)).toBe(true);
  });

  // Admin list status filter — no test anywhere passed `status`; a dropped predicate would return
  // the whole table for every filtered admin query.
  it('findMany filters the admin list by status', async () => {
    const active = await createTestUser({ email: 'active-filter@example.com' });
    const toSuspend = await createTestUser({ email: 'suspended-filter@example.com' });
    await repository.suspend(toSuspend.public_id);

    const suspendedOnly = await repository.findMany({ limit: 20, status: 'SUSPENDED' });
    const ids = suspendedOnly.items.map((row) => row.public_id);
    expect(ids).toContain(toSuspend.public_id);
    expect(ids).not.toContain(active.public_id);
  });

  // Keyset pagination traversal — every prior findMany test used a single matching row, so
  // has_more was only ever false and the opaque cursor round-trip never ran. An off-by-one on the
  // limit+1 sentinel or a cursor-encoding bug would drop or duplicate users across admin pages.
  it('findMany paginates by keyset: has_more + a cursor yielding a disjoint next page', async () => {
    const created = [];
    for (let index = 0; index < 3; index += 1) {
      created.push(await createTestUser({ email: `page-user-${index}@example.com` }));
    }

    const firstPage = await repository.findMany({ limit: 2 });
    expect(firstPage.items).toHaveLength(2);
    expect(firstPage.has_more).toBe(true);
    expect(firstPage.next_cursor).toBeTruthy();

    const nextPage = await repository.findMany({ limit: 2, after: firstPage.next_cursor! });
    const firstPageIds = new Set(firstPage.items.map((row) => row.public_id));
    // Disjoint — no user appears on both pages.
    expect(nextPage.items.every((row) => !firstPageIds.has(row.public_id))).toBe(true);
    expect(nextPage.items.length).toBeGreaterThan(0);
    expect(created).toHaveLength(3);
  });
});

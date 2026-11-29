import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { env } from '@/shared/config/env.config.js';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import {
  ContactRepository,
  createRetentionContactRepository,
} from '@/domains/app/sub-domains/contact/contact.repository.js';
import { runGlobalRetentionWorkerJob } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { insertInstagramAccount } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

function inTransaction<T>(callback: (repository: ContactRepository) => Promise<T>): Promise<T> {
  return getOperatorDatabase().transaction((transaction) =>
    callback(new ContactRepository(transaction as unknown as RequestScopedPostgresDatabase)),
  );
}

async function countsOf(organizationId: number) {
  const result = await getOperatorDatabase().execute(sql`
    SELECT tag, contact_count FROM app.contact_tag_counts
    WHERE organization_id = ${organizationId} ORDER BY tag`);
  return (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as {
    tag: string;
    contact_count: number;
  }[];
}

async function pendingDeltas(organizationId: number): Promise<number> {
  const result = await getOperatorDatabase().execute(sql`
    SELECT count(*)::int AS pending FROM app.contact_tag_count_deltas
    WHERE organization_id = ${organizationId}`);
  const rows = (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as {
    pending: number;
  }[];
  return Number(rows[0]?.pending ?? 0);
}

describe('tag-count deltas and their fold (fix-dm-engine-hardening R5, F14)', () => {
  const enabled = env.BILLING_PERIOD_COUNTERS_ENABLED;
  let organizationId: number;
  let channelAccountId: number;

  beforeEach(async () => {
    env.BILLING_PERIOD_COUNTERS_ENABLED = true;
    await cleanupDatabase();
    const user = await createTestUser();
    const organization = await createTestOrganization({ ownerUserId: user.id });
    organizationId = organization.id;
    const account = await insertInstagramAccount({ organizationId: organization.id });
    channelAccountId = account.channel_account_id;
  });

  afterEach(() => {
    env.BILLING_PERIOD_COUNTERS_ENABLED = enabled;
  });

  it('appends instead of touching the count, then folds exactly once', async () => {
    await inTransaction((repository) =>
      repository.applyTagCountDeltas({
        organizationId,
        channelAccountId,
        deltas: [
          { tag: 'vip', delta: 2 },
          { tag: 'lead', delta: 1 },
        ],
      }),
    );
    expect(await countsOf(organizationId)).toEqual([]);
    expect(await pendingDeltas(organizationId)).toBe(2);
    const folded = await inTransaction((repository) =>
      repository.foldTagCountDeltas(organizationId),
    );
    expect(folded).toBe(2);
    expect(await countsOf(organizationId)).toEqual([
      { tag: 'lead', contact_count: 1 },
      { tag: 'vip', contact_count: 2 },
    ]);
    expect(await pendingDeltas(organizationId)).toBe(0);
    // A second fold finds nothing: a delta is applied once.
    expect(await inTransaction((repository) => repository.foldTagCountDeltas(organizationId))).toBe(
      0,
    );
    expect(await countsOf(organizationId)).toHaveLength(2);
  });

  it('removes a count that reaches zero and never goes below zero', async () => {
    await inTransaction(async (repository) => {
      await repository.applyTagCountDeltas({
        organizationId,
        channelAccountId,
        deltas: [{ tag: 'vip', delta: 1 }],
      });
      await repository.foldTagCountDeltas(organizationId);
      await repository.applyTagCountDeltas({
        organizationId,
        channelAccountId,
        deltas: [
          { tag: 'vip', delta: -3 },
          { tag: 'ghost', delta: -1 },
        ],
      });
      await repository.foldTagCountDeltas(organizationId);
    });
    expect(await countsOf(organizationId)).toEqual([]);
  });

  it('lets two opposite tag swaps commit at once without a deadlock', async () => {
    const swap = (from: string, to: string) =>
      inTransaction((repository) =>
        repository.applyTagCountDeltas({
          organizationId,
          channelAccountId,
          deltas: [
            { tag: from, delta: -1 },
            { tag: to, delta: 1 },
          ],
        }),
      );
    await Promise.all([swap('alpha', 'beta'), swap('beta', 'alpha')]);
    expect(await pendingDeltas(organizationId)).toBe(4);
  });

  it('recounts a drifted tag from the live contacts minus the pending deltas', async () => {
    await getOperatorDatabase().execute(sql`
      INSERT INTO app.contact_tag_counts (organization_id, channel_account_id, tag, contact_count)
      VALUES (${organizationId}, ${channelAccountId}, 'vip', 7)`);
    // No live contact holds the tag, so the true count is 0 and the row is corrected.
    const isCorrected = await inTransaction((repository) =>
      repository.recountOneTagCount(organizationId),
    );
    expect(isCorrected).toBe(true);
    expect(await countsOf(organizationId)).toEqual([{ tag: 'vip', contact_count: 0 }]);
  });
  it('lists the organizations with pending deltas for the fold, leaving a soft-deleted one out', async () => {
    const deleted = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    const deletedAccount = await insertInstagramAccount({ organizationId: deleted.id });
    for (const [owner, account] of [
      [organizationId, channelAccountId],
      [deleted.id, deletedAccount.channel_account_id],
    ] as const) {
      await inTransaction((repository) =>
        repository.applyTagCountDeltas({
          organizationId: owner,
          channelAccountId: account,
          deltas: [{ tag: 'vip', delta: 1 }],
        }),
      );
    }
    await operatorQuery`
      UPDATE tenancy.organizations SET deleted_at = now() WHERE id = ${deleted.id}`;

    const listed = await runGlobalRetentionWorkerJob((databaseHandle) =>
      createRetentionContactRepository(databaseHandle).listOrganizationsWithTagCountDeltas({
        afterOrganizationId: 0,
        limit: 100,
      }),
    );

    expect(listed.map((row) => row.organizationId)).toEqual([organizationId]);
    // Its deltas stay until the hard delete removes them with the organization.
    expect(await pendingDeltas(deleted.id)).toBe(1);
  });
});

/** The seven DM-engine hardening flags (fix-dm-engine-hardening; `src/tests/setup.ts` turns them on). */
const HARDENING_FLAGS = [
  'BACKLOG_ALERTS_ENABLED',
  'BILLING_PERIOD_COUNTERS_ENABLED',
  'SEND_FENCE_ENABLED',
  'RESUME_SWEEPS_ENABLED',
  'SCALED_SWEEPS_ENABLED',
  'FAIR_SENDING_ENABLED',
  'META_CALLBACK_VERIFY_ENABLED',
] as const;

describe.each([false, true])(
  'the tag list with the pending deltas (fix-instagram-automation-test-run CT3) — hardening flags on: %s',
  (isOn) => {
    const flagsBefore = Object.fromEntries(HARDENING_FLAGS.map((flag) => [flag, env[flag]]));
    let organizationId: number;
    let channelAccountId: number;

    beforeEach(async () => {
      for (const flag of HARDENING_FLAGS) env[flag] = isOn;
      await cleanupDatabase();
      const user = await createTestUser();
      const organization = await createTestOrganization({ ownerUserId: user.id });
      organizationId = organization.id;
      const account = await insertInstagramAccount({ organizationId: organization.id });
      channelAccountId = account.channel_account_id;
    });

    afterEach(() => {
      for (const flag of HARDENING_FLAGS) env[flag] = flagsBefore[flag] as boolean;
    });

    /** Route 22's read, outside any transaction (its own snapshot). */
    function listTags(limit = 100) {
      return new ContactRepository(
        getOperatorDatabase() as unknown as RequestScopedPostgresDatabase,
      ).listTagCounts({ organizationId, channelAccountId, limit });
    }

    /** A tag change as a tag write makes it (a delta with the flag on, the count with it off). */
    function changeTags(deltas: { tag: string; delta: number }[]) {
      return inTransaction((repository) =>
        repository.applyTagCountDeltas({ organizationId, channelAccountId, deltas }),
      );
    }

    it('lists a tag added and not yet folded with its count, and a removal not yet folded lowers it', async () => {
      await changeTags([{ tag: 'vip', delta: 2 }]);
      await foldPendingTagCountDeltasOf(organizationId);
      await changeTags([
        { tag: 'vip', delta: -1 },
        { tag: 'new', delta: 1 },
      ]);

      expect(await pendingDeltas(organizationId)).toBe(isOn ? 2 : 0);
      expect(await listTags()).toEqual([
        { tag: 'new', contact_count: 1 },
        { tag: 'vip', contact_count: 1 },
      ]);
    });

    it('leaves out a tag whose total is 0, keeps most first then A→Z, and the limit', async () => {
      await changeTags([
        { tag: 'gone', delta: 1 },
        { tag: 'beta', delta: 2 },
        { tag: 'alpha', delta: 2 },
        { tag: 'top', delta: 3 },
        { tag: 'one', delta: 1 },
      ]);
      await changeTags([{ tag: 'gone', delta: -1 }]);

      expect(await listTags()).toEqual([
        { tag: 'top', contact_count: 3 },
        { tag: 'alpha', contact_count: 2 },
        { tag: 'beta', contact_count: 2 },
        { tag: 'one', contact_count: 1 },
      ]);
      expect(await listTags(2)).toEqual([
        { tag: 'top', contact_count: 3 },
        { tag: 'alpha', contact_count: 2 },
      ]);
    });

    it("counts only this account's deltas", async () => {
      const other = await insertInstagramAccount({ organizationId });
      await inTransaction((repository) =>
        repository.applyTagCountDeltas({
          organizationId,
          channelAccountId: other.channel_account_id,
          deltas: [{ tag: 'vip', delta: 5 }],
        }),
      );
      await changeTags([{ tag: 'vip', delta: 1 }]);

      expect(await listTags()).toEqual([{ tag: 'vip', contact_count: 1 }]);
    });

    it("gives the counts alone when no delta is pending — today's answer", async () => {
      await changeTags([
        { tag: 'vip', delta: 2 },
        { tag: 'lead', delta: 1 },
      ]);
      await foldPendingTagCountDeltasOf(organizationId);

      const result = await getOperatorDatabase().execute(sql`
        SELECT tag, contact_count FROM app.contact_tag_counts
        WHERE organization_id = ${organizationId} AND channel_account_id = ${channelAccountId}
        ORDER BY contact_count DESC, tag ASC`);
      const counts = Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? []);
      expect(await listTags()).toEqual(counts);
      expect(await listTags()).toEqual([
        { tag: 'vip', contact_count: 2 },
        { tag: 'lead', contact_count: 1 },
      ]);
    });

    it('a read racing the fold counts each change once — before, during and after it', async () => {
      await getOperatorDatabase().execute(sql`
        INSERT INTO app.contact_tag_counts (organization_id, channel_account_id, tag, contact_count)
        VALUES (${organizationId}, ${channelAccountId}, 'vip', 2),
               (${organizationId}, ${channelAccountId}, 'lead', 1)`);
      // Deltas pending — written by the flag, or left from before it was turned off (the fold
      // runs whatever the flag says).
      await getOperatorDatabase().execute(sql`
        INSERT INTO app.contact_tag_count_deltas (organization_id, channel_account_id, tag, change)
        VALUES (${organizationId}, ${channelAccountId}, 'vip', 1),
               (${organizationId}, ${channelAccountId}, 'lead', -1),
               (${organizationId}, ${channelAccountId}, 'new', 1)`);
      const expected = [
        { tag: 'vip', contact_count: 3 },
        { tag: 'new', contact_count: 1 },
      ];

      expect(await listTags()).toEqual(expected);
      await inTransaction(async (repository) => {
        expect(await repository.foldTagCountDeltas(organizationId)).toBe(3);
        // The fold has moved the deltas into the counts but not committed: a read on another
        // connection sees the old counts and the deltas still pending — the same totals.
        expect(await listTags()).toEqual(expected);
      });
      expect(await pendingDeltas(organizationId)).toBe(0);
      expect(await countsOf(organizationId)).toEqual([
        { tag: 'new', contact_count: 1 },
        { tag: 'vip', contact_count: 3 },
      ]);
      expect(await listTags()).toEqual(expected);
    });
  },
);

/** Folds the organization's pending deltas (a no-op with the flag off: none are written). */
function foldPendingTagCountDeltasOf(organizationId: number): Promise<number> {
  return inTransaction((repository) => repository.foldTagCountDeltas(organizationId));
}

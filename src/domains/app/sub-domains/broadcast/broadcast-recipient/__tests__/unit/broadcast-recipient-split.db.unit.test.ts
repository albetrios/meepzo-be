import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import {
  type RequestScopedPostgresDatabase,
  setLocalApplicationRole,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import { BroadcastRecipientRepository } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.repository.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { grantMeepzoBeAppRoleForTests } from '@/tests/helpers/rls-matrix.helper.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const DAY = 24 * 60 * 60 * 1000;

/**
 * The time-split `app.broadcast_recipients` (fix-dm-engine-hardening R16 — § 7 BC3, BCC1, § 9 AW4):
 * every recipient of a broadcast lands in the week part of its broadcast's start (its creation when
 * never started), so the once-per-person key stays unique; and the split keeps tenant isolation —
 * FORCE RLS on the parent with the organization policy (USING with the retention arm, WITH CHECK the
 * organization only), the parts reachable only through the parent.
 */
describe('app.broadcast_recipients split by the broadcast’s week (database)', () => {
  type Tenant = {
    organizationId: number;
    organizationPublicId: string;
    channelAccountId: number;
    instagramAccountId: number;
  };
  let tenant: Tenant;
  let otherTenant: Tenant;

  async function createTenant(email: string): Promise<Tenant> {
    const organization = await createTestOrganization({
      ownerUserId: (await createTestUser({ email })).id,
    });
    const account = await insertInstagramAccount({ organizationId: organization.id });
    return {
      organizationId: organization.id,
      organizationPublicId: organization.public_id,
      channelAccountId: account.channel_account_id,
      instagramAccountId: account.id,
    };
  }

  async function insertBroadcast(
    owner: Tenant,
    { startedAt }: { startedAt: Date | null },
  ): Promise<number> {
    const [row] = await getOperatorDatabase()
      .insert(broadcasts)
      .values({
        public_id: generatePublicId('broadcast'),
        organization_id: owner.organizationId,
        channel_account_id: owner.channelAccountId,
        name: 'Drop',
        status: startedAt === null ? 'draft' : 'sending',
        mode: 'now',
        conditions: { op: 'and', items: [{ field: 'tags', match: 'any', values: ['lead'] }] },
        messages: [{ kind: 'text' as const, wait_minutes: 0, text: 'Hello' }],
        started_at: startedAt,
        created_at: new Date(Date.now() - 40 * DAY),
        updated_at: new Date(Date.now() - 40 * DAY),
      })
      .returning({ id: broadcasts.id });
    return row!.id;
  }

  function insertWaiting(owner: Tenant, broadcastId: number, contactIds: number[]) {
    return withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: owner.organizationPublicId }),
      callback: (handle) =>
        new BroadcastRecipientRepository(handle as RequestScopedPostgresDatabase).insertWaiting({
          organizationId: owner.organizationId,
          channelAccountId: owner.channelAccountId,
          broadcastId,
          contactIds,
        }),
    });
  }

  /** Each recipient's part and whether its split key equals the broadcast's (to the microsecond). */
  async function partsOf(broadcastId: number) {
    return operatorQuery<{ part: string; is_broadcast_key: boolean }[]>`
      SELECT r.tableoid::regclass::text AS part,
        r.broadcast_started_at = COALESCE(b.started_at, b.created_at) AS is_broadcast_key
        FROM app.broadcast_recipients r
        JOIN app.broadcasts b ON b.organization_id = r.organization_id AND b.id = r.broadcast_id
       WHERE r.broadcast_id = ${broadcastId}
       ORDER BY r.id`;
  }

  /** The week part's name of a time, as `app.fn_create_weekly_partitions` names it. */
  async function weekPartOf(at: Date): Promise<string> {
    const [row] = await operatorQuery<{ name: string }[]>`
      SELECT 'app.broadcast_recipients_p' || to_char(date_trunc('week', (${at}::timestamptz AT TIME ZONE 'UTC')), 'IYYY')
        || 'w' || to_char(date_trunc('week', (${at}::timestamptz AT TIME ZONE 'UTC')), 'IW') AS name`;
    return row!.name;
  }

  /** The database's refusal text of a failed unit (Drizzle wraps it as the error's cause). */
  async function refusalOf(unit: Promise<unknown>): Promise<string> {
    try {
      await unit;
    } catch (error) {
      const cause = (error as { cause?: unknown }).cause;
      return cause instanceof Error ? cause.message : (error as Error).message;
    }
    throw new Error('the unit was not refused');
  }

  beforeAll(async () => {
    await grantMeepzoBeAppRoleForTests();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    tenant = await createTenant('recipient-split-a@example.com');
    otherTenant = await createTenant('recipient-split-b@example.com');
  });

  it('puts every recipient of a broadcast in the week part of its start, and still leaves a second row for her out (BC3, BC16)', async () => {
    const startedAt = new Date(Date.now() - 30 * DAY);
    const broadcastId = await insertBroadcast(tenant, { startedAt });
    const first = (await insertContact({ ...tenant })).id;
    const second = (await insertContact({ ...tenant })).id;

    const made = await insertWaiting(tenant, broadcastId, [first, second]);
    const again = await insertWaiting(tenant, broadcastId, [first]);

    expect(made).toHaveLength(2);
    expect(again).toEqual([]);
    const expectedPart = await weekPartOf(startedAt);
    expect(await partsOf(broadcastId)).toEqual([
      { part: expectedPart, is_broadcast_key: true },
      { part: expectedPart, is_broadcast_key: true },
    ]);
  });

  it('keys a never-started broadcast’s recipients on its creation time', async () => {
    const broadcastId = await insertBroadcast(tenant, { startedAt: null });
    const contactId = (await insertContact({ ...tenant })).id;

    await insertWaiting(tenant, broadcastId, [contactId]);

    const [row] = await partsOf(broadcastId);
    expect(row).toEqual({
      part: await weekPartOf(new Date(Date.now() - 40 * DAY)),
      is_broadcast_key: true,
    });
  });

  it('keeps FORCE RLS and the organization policy on the split parent: a tenant reads and writes only its own rows, and no part is reachable directly', async () => {
    const broadcastId = await insertBroadcast(tenant, { startedAt: new Date() });
    const otherBroadcastId = await insertBroadcast(otherTenant, { startedAt: new Date() });
    await insertWaiting(tenant, broadcastId, [(await insertContact({ ...tenant })).id]);
    const otherContactId = (await insertContact({ ...otherTenant })).id;
    await insertWaiting(otherTenant, otherBroadcastId, [otherContactId]);

    const seen = await withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: tenant.organizationPublicId }),
      callback: async (handle) => {
        await setLocalApplicationRole(handle);
        const result = await handle.execute(
          sql`SELECT organization_id::int AS organization_id FROM app.broadcast_recipients`,
        );
        return (Array.isArray(result) ? result : (result as { rows: unknown[] }).rows) as {
          organization_id: number;
        }[];
      },
    });
    expect(seen.map((row) => row.organization_id)).toEqual([tenant.organizationId]);

    // WITH CHECK: organization A's unit cannot write organization B's row.
    expect(
      await refusalOf(
        withAppDatabaseContext({
          scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: tenant.organizationPublicId }),
          callback: async (handle) => {
            await setLocalApplicationRole(handle);
            await handle.execute(sql`
            INSERT INTO app.broadcast_recipients
              (organization_id, channel_account_id, broadcast_id, contact_id, broadcast_started_at)
            VALUES (${otherTenant.organizationId}, ${otherTenant.channelAccountId}, ${otherBroadcastId},
              ${otherContactId}, now())`);
          },
        }),
      ),
    ).toMatch(/row-level security/);

    // A part carries no grant: only the parent, whose policy applies, reaches its rows.
    const [{ part } = { part: '' }] = await partsOf(broadcastId);
    expect(
      await refusalOf(
        withAppDatabaseContext({
          scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: tenant.organizationPublicId }),
          callback: async (handle) => {
            await setLocalApplicationRole(handle);
            await handle.execute(sql.raw(`SELECT 1 FROM ${part}`));
          },
        }),
      ),
    ).toMatch(/permission denied/);

    const [parent] = await operatorQuery<
      {
        is_partitioned: boolean;
        is_forced: boolean;
        policy_using: string;
        policy_check: string;
      }[]
    >`
      SELECT c.relkind = 'p' AS is_partitioned, c.relforcerowsecurity AS is_forced,
        p.qual AS policy_using, p.with_check AS policy_check
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_policies p ON p.schemaname = n.nspname AND p.tablename = c.relname
       WHERE n.nspname = 'app' AND c.relname = 'broadcast_recipients'
         AND p.policyname = 'broadcast_recipients_tenant_isolation'`;
    expect(parent?.is_partitioned).toBe(true);
    expect(parent?.is_forced).toBe(true);
    expect(parent?.policy_using).toContain('app.current_organization_public_id');
    expect(parent?.policy_using).toContain('app.global_retention_cleanup');
    expect(parent?.policy_check).toContain('app.current_organization_public_id');
    expect(parent?.policy_check).not.toContain('app.global_retention_cleanup');
  });
});

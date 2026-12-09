/**
 * Channel account bulk seeder — gives every demo team organization in the registry one connected
 * Instagram channel account (`app.channel_accounts`) through its seeded channel connection
 * (`channel-connection/seed/`), as a pick leaves it (feat-instagram-dm-sending MC7, CAC5): status
 * `connected`, no plan stop, not paused. Its Instagram extension is the Instagram account seeder's.
 *
 * Idempotency: the provider id is derived from the organization id (digits behind a `9`, never a
 * real Instagram id), so a re-run finds the same account; the insert is `ON CONFLICT DO NOTHING`.
 * An organization without its seeded connection is left untouched.
 */
import { and, asc, eq, inArray, like } from 'drizzle-orm';
import { getRequestDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { channel_connections } from '@/domains/app/sub-domains/channel-connection/channel-connection.schema.js';
import { seededClientBusinessId } from '@/domains/app/sub-domains/channel-connection/seed/channel-connection.bulk.seed.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import type { SeedContext, SeededOrg } from '@/scripts/seed/seed-contract.js';
import { splitIntoSeedBatches } from '@/scripts/seed/helpers.js';

/**
 * A seeded account's provider id (its Instagram user id), derived from the organization id: digits
 * behind a leading `9`, 16 in all. Unique per organization, so the cross-organization live index
 * never clashes.
 */
export function seededProviderAccountId(organizationId: number): string {
  return `9${String(organizationId).padStart(15, '0')}`;
}

/** Seeds one organization's channel account; returns whether a new account was written. */
async function seedChannelAccountForOrganization(organization: SeededOrg): Promise<boolean> {
  const database = getRequestDatabase();
  const [connection] = await database
    .select({ id: channel_connections.id })
    .from(channel_connections)
    .where(
      and(
        eq(channel_connections.organization_id, organization.id),
        eq(channel_connections.client_business_id, seededClientBusinessId(organization.id)),
      ),
    )
    .limit(1);
  if (connection === undefined) return false;
  const inserted = await database
    .insert(channel_accounts)
    .values({
      public_id: generatePublicId('channelAccount'),
      organization_id: organization.id,
      channel: 'instagram',
      channel_connection_id: connection.id,
      provider_account_id: seededProviderAccountId(organization.id),
      display_name: `@demo_${organization.id}`,
      connected_by_user_id: organization.ownerUserId,
    })
    .onConflictDoNothing()
    .returning({ id: channel_accounts.id });
  return inserted.length > 0;
}

/**
 * Seeds a connected Instagram channel account through its seeded channel connection for every
 * registry organization.
 *
 * @remarks
 * Parents read: `context.registry.organizations` — the tenancy seeder's bulk team organizations;
 * `ownerUserId` is the connecting user. Algorithm: per organization, find its seeded connection,
 * then insert the account (`ON CONFLICT DO NOTHING`). Side effects: inserts into
 * `app.channel_accounts`. Failure modes: warns and returns early when the registry has no
 * organizations; otherwise propagates database errors.
 */
export async function seedChannelAccountsBulk(context: SeedContext): Promise<void> {
  const organizations = context.registry.organizations;
  if (organizations.length === 0) {
    context.logger.warn(
      'seed.bulk.channel-account: empty organization pool; run the tenancy seeder first',
    );
    return;
  }
  let created = 0;
  for (const organization of organizations) {
    if (await seedChannelAccountForOrganization(organization)) created += 1;
  }
  context.logger.info(
    { organizations: organizations.length, created },
    'seed.bulk.channel-account: connected accounts seeded',
  );
}

/** The digit every sweep load account's provider id starts with (the demo accounts take `9`). */
export const SWEEP_LOAD_PROVIDER_ACCOUNT_ID_PREFIX = '8';

/**
 * A sweep load account's provider id (its Instagram user id) from its slot: digits behind a leading
 * `8`, 16 in all — never a real Instagram id, never a demo account's.
 */
export function sweepLoadProviderAccountId(slot: number): string {
  return `${SWEEP_LOAD_PROVIDER_ACCOUNT_ID_PREFIX}${String(slot).padStart(15, '0')}`;
}

/** One sweep load account as the downstream sweep load seeders read it. */
export interface SweepLoadChannelAccount {
  organizationId: number;
  channelAccountId: number;
  /** Its place in the sweep load set, 1 to `sweepLoadAccounts` (the provider id's digits). */
  slot: number;
}

/**
 * The sweep load accounts of the registry organizations, by slot (fix-dm-engine-hardening D13).
 *
 * @remarks
 * Algorithm: the registry organizations' Instagram channel accounts whose provider id carries the
 * sweep load prefix, the slot read back from it, at most `sweepLoadAccounts` of them. Side effects:
 * none. Failure modes: propagates database errors.
 */
export async function listSweepLoadChannelAccounts(
  context: SeedContext,
): Promise<SweepLoadChannelAccount[]> {
  const organizationIds = context.registry.organizations.map((organization) => organization.id);
  if (organizationIds.length === 0 || context.counts.sweepLoadAccounts === 0) return [];
  const rows = await getRequestDatabase()
    .select({
      organizationId: channel_accounts.organization_id,
      channelAccountId: channel_accounts.id,
      providerAccountId: channel_accounts.provider_account_id,
    })
    .from(channel_accounts)
    .where(
      and(
        inArray(channel_accounts.organization_id, organizationIds),
        eq(channel_accounts.channel, 'instagram'),
        like(channel_accounts.provider_account_id, `${SWEEP_LOAD_PROVIDER_ACCOUNT_ID_PREFIX}%`),
      ),
    )
    .orderBy(asc(channel_accounts.provider_account_id));
  return rows
    .map((row) => ({
      organizationId: row.organizationId,
      channelAccountId: row.channelAccountId,
      slot: Number(row.providerAccountId.slice(SWEEP_LOAD_PROVIDER_ACCOUNT_ID_PREFIX.length)),
    }))
    .filter((account) => account.slot >= 1 && account.slot <= context.counts.sweepLoadAccounts);
}

/**
 * Seeds the sweep load proof's extra connected Instagram channel accounts
 * (fix-dm-engine-hardening D13, `BULK_SWEEP_LOAD_ACCOUNTS`): `sweepLoadAccounts` of them, slot `n`
 * in the registry organization `n mod count` (by id), each through that organization's seeded
 * connection.
 *
 * @remarks
 * Parents read: `context.registry.organizations` and their seeded connections. Algorithm: a no-op
 * at 0; else one batched insert per {@link splitIntoSeedBatches} batch, `ON CONFLICT DO NOTHING` —
 * the provider id is the slot's, and the live provider index keeps a slot in one organization, so a
 * re-run writes nothing new. Side effects: inserts into `app.channel_accounts`. Failure modes:
 * propagates database errors.
 */
export async function seedSweepLoadChannelAccounts(context: SeedContext): Promise<void> {
  const organizations = [...context.registry.organizations].sort(
    (first, second) => first.id - second.id,
  );
  if (organizations.length === 0) return;
  const target = context.counts.sweepLoadAccounts;
  if (target === 0) return;
  const database = getRequestDatabase();
  const connections = await database
    .select({
      organizationId: channel_connections.organization_id,
      id: channel_connections.id,
      clientBusinessId: channel_connections.client_business_id,
    })
    .from(channel_connections)
    .where(
      inArray(
        channel_connections.organization_id,
        organizations.map((organization) => organization.id),
      ),
    );
  const connectionByOrganization = new Map(
    connections
      .filter(
        (connection) =>
          connection.clientBusinessId === seededClientBusinessId(connection.organizationId),
      )
      .map((connection) => [connection.organizationId, connection.id]),
  );
  const rows = Array.from({ length: target }, (_unused, index) => {
    const slot = index + 1;
    const organization = organizations[index % organizations.length] as SeededOrg;
    const connectionId = connectionByOrganization.get(organization.id);
    if (connectionId === undefined) return null;
    return {
      public_id: generatePublicId('channelAccount'),
      organization_id: organization.id,
      channel: 'instagram',
      channel_connection_id: connectionId,
      provider_account_id: sweepLoadProviderAccountId(slot),
      display_name: `@sweep_load_${slot}`,
      connected_by_user_id: organization.ownerUserId,
    };
  }).filter((row) => row !== null);
  let created = 0;
  for (const batch of splitIntoSeedBatches({ rows })) {
    const inserted = await database
      .insert(channel_accounts)
      .values(batch)
      .onConflictDoNothing()
      .returning({ id: channel_accounts.id });
    created += inserted.length;
  }
  context.logger.info(
    { target, organizations: organizations.length, created },
    'seed.bulk.channel-account: sweep load accounts seeded',
  );
}

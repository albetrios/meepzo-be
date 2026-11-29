/**
 * Instagram account bulk seeder — gives every demo team organization's seeded channel account
 * (`channel-account/seed/`) its Instagram extension (`app.instagram_accounts`, 1:1), as a pick leaves
 * it (feat-instagram-dm-sending MC7, 2.A IA8): the profile and the webhook subscribed. The status,
 * the public id and the token are the channel account's and its connection's.
 *
 * Idempotency: the Instagram id is derived from the organization id (digits behind a `9`, never a
 * real Instagram id), so a re-run finds the same account; the insert is `ON CONFLICT DO NOTHING`.
 * An organization without its seeded channel account is left untouched.
 */
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import { getRequestDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import {
  listSweepLoadChannelAccounts,
  SWEEP_LOAD_PROVIDER_ACCOUNT_ID_PREFIX,
  seededProviderAccountId,
  sweepLoadProviderAccountId,
} from '@/domains/app/sub-domains/channel-account/seed/channel-account.bulk.seed.js';
import { INSTAGRAM_MISSED_COMMENT_ROUND_MINUTES } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook.constants.js';
import { splitIntoSeedBatches } from '@/scripts/seed/helpers.js';
import { instagram_accounts } from '@/domains/app/sub-domains/instagram-account/instagram-account.schema.js';
import type { SeedContext, SeededOrg } from '@/scripts/seed/seed-contract.js';
import { generateBulkInstagramAccountProfile } from './instagram-account.faker.js';

/** Seeds one organization's account; returns whether a new account was written. */
async function seedInstagramAccountForOrganization({
  context,
  organization,
}: {
  context: SeedContext;
  organization: SeededOrg;
}): Promise<boolean> {
  const database = getRequestDatabase();
  const instagramUserId = seededProviderAccountId(organization.id);
  const [account] = await database
    .select({ id: channel_accounts.id })
    .from(channel_accounts)
    .where(
      and(
        eq(channel_accounts.organization_id, organization.id),
        eq(channel_accounts.provider_account_id, instagramUserId),
      ),
    )
    .limit(1);
  if (account === undefined) return false;
  const profile = generateBulkInstagramAccountProfile(context.faker);
  const connectedAt = new Date();

  const inserted = await database
    .insert(instagram_accounts)
    .values({
      organization_id: organization.id,
      channel_account_id: account.id,
      instagram_user_id: instagramUserId,
      username: profile.username,
      biography: profile.biography,
      website: profile.website,
      account_type: 'business',
      followers_count: profile.followersCount,
      follows_count: profile.followsCount,
      media_count: profile.mediaCount,
      webhook_subscribed_at: connectedAt,
      profile_synced_at: connectedAt,
    })
    .onConflictDoNothing()
    .returning({ id: instagram_accounts.id });

  return inserted.length > 0;
}

/**
 * Seeds the Instagram extension of the seeded channel account for every registry organization.
 *
 * @remarks
 * Parents read: `context.registry.organizations` — the tenancy seeder's bulk team organizations
 * (personal organizations never enter the registry).
 * Algorithm: per organization, find its seeded channel account, then insert the extension
 * (`ON CONFLICT DO NOTHING`). Side effects: inserts into `app.instagram_accounts`. Failure modes:
 * warns and returns early when the registry has no organizations; otherwise propagates database
 * errors.
 */
export async function seedInstagramAccountsBulk(context: SeedContext): Promise<void> {
  const organizations = context.registry.organizations;
  if (organizations.length === 0) {
    context.logger.warn(
      'seed.bulk.instagram-account: empty organization pool; run the tenancy seeder first',
    );
    return;
  }

  let created = 0;
  for (const organization of organizations) {
    if (await seedInstagramAccountForOrganization({ context, organization })) created += 1;
  }
  context.logger.info(
    { organizations: organizations.length, created },
    'seed.bulk.instagram-account: connected accounts seeded',
  );
}

/**
 * How far before the seed the first sweep load account falls due, in seconds: the first round finds
 * work at once, and the rest fall due one by one over the next cadence.
 */
const SWEEP_LOAD_FIRST_DUE_SECONDS_AGO = 60;

/**
 * Seeds the Instagram extension of every sweep load account (fix-dm-engine-hardening D13) and
 * spreads their missed-comment checks over one cadence from now.
 *
 * @remarks
 * Parents read: the sweep load channel accounts ({@link listSweepLoadChannelAccounts}). Algorithm:
 * batched inserts, `ON CONFLICT DO NOTHING` (one extension per channel account); then one update
 * re-arms every sweep load account's `next_comment_check_at` to `now() - 1 min + (slot - 1) / count
 * × 30 min` — so each run of the k6 proof starts from the same steady spread (a repeat re-arms to
 * the same shape, never adds rows). Side effects: inserts and updates `app.instagram_accounts`.
 * Failure modes: propagates database errors.
 */
export async function seedSweepLoadInstagramAccounts(context: SeedContext): Promise<void> {
  const accounts = await listSweepLoadChannelAccounts(context);
  if (accounts.length === 0) return;
  const database = getRequestDatabase();
  const connectedAt = new Date();
  let created = 0;
  for (const batch of splitIntoSeedBatches({ rows: accounts })) {
    const inserted = await database
      .insert(instagram_accounts)
      .values(
        batch.map((account) => ({
          organization_id: account.organizationId,
          channel_account_id: account.channelAccountId,
          instagram_user_id: sweepLoadProviderAccountId(account.slot),
          username: `sweep_load_${account.slot}`,
          account_type: 'business',
          webhook_subscribed_at: connectedAt,
          profile_synced_at: connectedAt,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: instagram_accounts.id });
    created += inserted.length;
  }
  const count = context.counts.sweepLoadAccounts;
  const cadenceSeconds = INSTAGRAM_MISSED_COMMENT_ROUND_MINUTES * 60;
  const rearmed = await database
    .update(instagram_accounts)
    .set({
      next_comment_check_at: sql`now() - make_interval(secs => ${SWEEP_LOAD_FIRST_DUE_SECONDS_AGO})
        + make_interval(secs => (substring(${instagram_accounts.instagram_user_id} from 2)::bigint - 1)
          * ${cadenceSeconds}::double precision / ${count})`,
      updated_at: sql`now()`,
    })
    .where(
      and(
        inArray(
          instagram_accounts.organization_id,
          context.registry.organizations.map((organization) => organization.id),
        ),
        like(instagram_accounts.instagram_user_id, `${SWEEP_LOAD_PROVIDER_ACCOUNT_ID_PREFIX}%`),
        sql`length(${instagram_accounts.instagram_user_id}) = 16`,
      ),
    )
    .returning({ id: instagram_accounts.id });
  context.logger.info(
    { accounts: accounts.length, created, rearmed: rearmed.length },
    'seed.bulk.instagram-account: sweep load accounts seeded and their checks spread',
  );
}

/**
 * Stored-posts bulk seeder — gives every connected Instagram account of a registry organization a
 * few stored posts (`app.instagram_media`), as event processing leaves them when comments arrive
 * (IA17): owned by the account, types lowered, the Instagram object kept as `graph_data`.
 *
 * Idempotency: the media ids are derived from the organization id and the post's place (digits
 * behind a `7`, never a real Instagram id), and every insert is `ON CONFLICT DO NOTHING` on
 * `(organization_id, instagram_media_id)`, so a re-run writes nothing new.
 */
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import { getRequestDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { instagram_accounts } from '@/domains/app/sub-domains/instagram-account/instagram-account.schema.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { instagram_media } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.schema.js';
import { MILLISECONDS_PER_DAY } from '@/shared/constants/ttl.constants.js';
import type { SeedContext } from '@/scripts/seed/seed-contract.js';
import { splitIntoSeedBatches } from '@/scripts/seed/helpers.js';
import { listSweepLoadChannelAccounts } from '@/domains/app/sub-domains/channel-account/seed/channel-account.bulk.seed.js';
import { generateBulkInstagramMediaPost } from './instagram-media.faker.js';

/** How many posts each seeded account stores. */
const SEEDED_POSTS_PER_ACCOUNT = 3;

/** A seeded post's Instagram media id: `7`, the organization id in 15 digits, the post's place in 2. */
function seededInstagramMediaId({
  organizationId,
  position,
}: {
  organizationId: number;
  position: number;
}): string {
  return `7${String(organizationId).padStart(15, '0')}${String(position).padStart(2, '0')}`;
}

/**
 * Seeds a few stored posts for every connected Instagram account of the registry organizations.
 *
 * @remarks
 * Parents read: `context.registry.organizations`, and the connected accounts the Instagram account
 * seeder wrote for them (this contribution is composed after it). Algorithm: list those
 * organizations' connected accounts, then insert {@link SEEDED_POSTS_PER_ACCOUNT} posts per account
 * (`ON CONFLICT DO NOTHING`, in batches of {@link splitIntoSeedBatches}). Side effects: inserts into `app.instagram_media`. Failure modes: warns
 * and returns early when the registry has no organizations, or they have no connected account;
 * otherwise propagates database errors.
 */
export async function seedInstagramMediaBulk(context: SeedContext): Promise<void> {
  const organizationIds = context.registry.organizations.map((organization) => organization.id);
  if (organizationIds.length === 0) {
    context.logger.warn(
      'seed.bulk.instagram-media: empty organization pool; run the tenancy seeder first',
    );
    return;
  }

  const database = getRequestDatabase();
  const accounts = await database
    .select({
      organizationId: instagram_accounts.organization_id,
      channelAccountId: instagram_accounts.channel_account_id,
    })
    .from(instagram_accounts)
    .innerJoin(
      channel_accounts,
      and(
        eq(channel_accounts.organization_id, instagram_accounts.organization_id),
        eq(channel_accounts.id, instagram_accounts.channel_account_id),
      ),
    )
    .where(
      and(
        inArray(instagram_accounts.organization_id, organizationIds),
        eq(channel_accounts.connection_status, 'connected'),
      ),
    );
  if (accounts.length === 0) {
    context.logger.warn(
      'seed.bulk.instagram-media: no connected Instagram accounts; run the account seeder first',
    );
    return;
  }

  const now = Date.now();
  const rows = accounts.flatMap((account) =>
    Array.from({ length: SEEDED_POSTS_PER_ACCOUNT }, (_unused, position) => {
      const post = generateBulkInstagramMediaPost(context.faker);
      const instagramMediaId = seededInstagramMediaId({
        organizationId: account.organizationId,
        position,
      });
      const publishedAt = new Date(now - post.publishedDaysAgo * MILLISECONDS_PER_DAY);
      const permalink = `https://www.instagram.com/p/seed${instagramMediaId}/`;
      return {
        organization_id: account.organizationId,
        channel_account_id: account.channelAccountId,
        instagram_media_id: instagramMediaId,
        media_type: post.mediaType,
        media_product_type: post.mediaProductType,
        caption: post.caption,
        permalink,
        published_at: publishedAt,
        comments_count: post.commentsCount,
        like_count: post.likeCount,
        graph_data: {
          id: instagramMediaId,
          caption: post.caption,
          media_type: post.mediaType.toUpperCase(),
          media_product_type: post.mediaProductType.toUpperCase(),
          permalink,
          timestamp: publishedAt.toISOString(),
          comments_count: post.commentsCount,
          like_count: post.likeCount,
        },
      };
    }),
  );

  // Batched: one statement for every account's posts passes Postgres' 65,535 bind parameters
  // past about 1,600 accounts (SQLSTATE 08P01).
  let created = 0;
  for (const batch of splitIntoSeedBatches({ rows })) {
    const inserted = await database
      .insert(instagram_media)
      .values(batch)
      .onConflictDoNothing()
      .returning({ id: instagram_media.id });
    created += inserted.length;
  }
  context.logger.info(
    { accounts: accounts.length, created },
    'seed.bulk.instagram-media: stored posts seeded',
  );
}

/** The digit every sweep load post's media id starts with (the demo posts take `7`). */
const SWEEP_LOAD_MEDIA_ID_PREFIX = '5';

/** A sweep load account's one watched post: digits behind a `5`, 16 in all, from its slot. */
export function sweepLoadInstagramMediaId(slot: number): string {
  return `${SWEEP_LOAD_MEDIA_ID_PREFIX}${String(slot).padStart(15, '0')}`;
}

/**
 * Seeds one watched post per sweep load account (fix-dm-engine-hardening D13) and re-arms its
 * missed-comment watch to the account's due time.
 *
 * @remarks
 * Parents read: the sweep load channel accounts and their Instagram extensions (composed after the
 * Instagram account's sweep load step). Algorithm: batched inserts, `ON CONFLICT DO NOTHING` on
 * `(organization_id, instagram_media_id)`; then one update re-arms each sweep load post: published a
 * day ago (inside the 7-day watch), `comments_next_check_at` = its account's
 * `next_comment_check_at`, never read yet (`comments_checked_at`, `last_comment_at` emptied) — so
 * the k6 proof reads "checked" from `comments_checked_at` alone. Side effects: inserts and updates
 * `app.instagram_media`. Failure modes: propagates database errors.
 */
export async function seedSweepLoadInstagramMedia(context: SeedContext): Promise<void> {
  const accounts = await listSweepLoadChannelAccounts(context);
  if (accounts.length === 0) return;
  const database = getRequestDatabase();
  const publishedAt = new Date(Date.now() - MILLISECONDS_PER_DAY);
  let created = 0;
  for (const batch of splitIntoSeedBatches({ rows: accounts })) {
    const inserted = await database
      .insert(instagram_media)
      .values(
        batch.map((account) => {
          const instagramMediaId = sweepLoadInstagramMediaId(account.slot);
          const permalink = `https://www.instagram.com/p/seed${instagramMediaId}/`;
          return {
            organization_id: account.organizationId,
            channel_account_id: account.channelAccountId,
            instagram_media_id: instagramMediaId,
            media_type: 'image',
            media_product_type: 'feed',
            caption: 'Sweep load post — comment SHOP for the link',
            permalink,
            published_at: publishedAt,
            graph_data: { id: instagramMediaId, permalink, media_type: 'IMAGE' },
          };
        }),
      )
      .onConflictDoNothing()
      .returning({ id: instagram_media.id });
    created += inserted.length;
  }
  const rearmed = await database
    .update(instagram_media)
    .set({
      published_at: sql`now() - interval '1 day'`,
      comments_next_check_at: sql`${instagram_accounts.next_comment_check_at}`,
      comments_checked_at: null,
      last_comment_at: null,
      updated_at: sql`now()`,
    })
    .from(instagram_accounts)
    .where(
      and(
        eq(instagram_accounts.organization_id, instagram_media.organization_id),
        eq(instagram_accounts.channel_account_id, instagram_media.channel_account_id),
        inArray(
          instagram_media.organization_id,
          context.registry.organizations.map((organization) => organization.id),
        ),
        like(instagram_media.instagram_media_id, `${SWEEP_LOAD_MEDIA_ID_PREFIX}%`),
        sql`length(${instagram_media.instagram_media_id}) = 16`,
      ),
    )
    .returning({ id: instagram_media.id });
  context.logger.info(
    { accounts: accounts.length, created, rearmed: rearmed.length },
    'seed.bulk.instagram-media: sweep load posts seeded and armed',
  );
}

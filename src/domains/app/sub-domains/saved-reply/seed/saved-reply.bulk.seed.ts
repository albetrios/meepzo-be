/**
 * Saved-reply bulk seeder — gives every demo team organization (one with a live channel account,
 * as the segment seeder reads it) three saved replies
 * (`app.saved_replies`, feat-instagram-inbox routes-final § 3, SRC3): one with each placeholder and
 * one plain, with a few uses so the most-used sort has an order.
 *
 * Idempotency: each reply's public id is derived from the organization id and its index (zeros and
 * digits, never a generated id), so a re-run hits the unique public id and every insert is
 * `ON CONFLICT DO NOTHING`. No reference data: saved replies are tenant rows only.
 */
import { and, eq, ne } from 'drizzle-orm';
import { getRequestDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { saved_replies } from '@/domains/app/sub-domains/saved-reply/saved-reply.schema.js';
import { PUBLIC_ID_LENGTH, PUBLIC_ID_PREFIXES } from '@/shared/utils/identity/public-id.util.js';
import type { SeedContext, SeededOrg } from '@/scripts/seed/seed-contract.js';

/** The seeded replies of one organization: title, text and uses. */
const SEEDED_SAVED_REPLIES: readonly { title: string; text: string; useCount: number }[] = [
  {
    title: 'Shipping times',
    text: 'Hi {first_name}! Orders ship within 2 working days.',
    useCount: 12,
  },
  {
    title: 'Price list',
    text: 'Thanks for asking, @{username} — here is our price list.',
    useCount: 5,
  },
  { title: 'Opening hours', text: 'We are open Monday to Saturday, 10 am to 7 pm.', useCount: 0 },
];

/** A seeded reply's public id: digits from the organization id and the index. */
function seededSavedReplyPublicId({
  organizationId,
  index,
}: {
  organizationId: number;
  index: number;
}): string {
  const core = `${String(organizationId)}${String(index).padStart(3, '0')}`;
  return `${PUBLIC_ID_PREFIXES.savedReply}_${core.padStart(PUBLIC_ID_LENGTH, '0')}`;
}

/** Seeds one organization's saved replies; returns how many were written. */
async function seedSavedRepliesForOrganization(organization: SeededOrg): Promise<number> {
  const database = getRequestDatabase();
  const [account] = await database
    .select({ id: channel_accounts.id })
    .from(channel_accounts)
    .where(
      and(
        eq(channel_accounts.organization_id, organization.id),
        ne(channel_accounts.connection_status, 'revoked'),
      ),
    )
    .limit(1);
  // Saved replies are team-only: an organization without a live account (a personal one) gets none.
  if (account === undefined) return 0;
  const usedAt = new Date();
  const inserted = await database
    .insert(saved_replies)
    .values(
      SEEDED_SAVED_REPLIES.map((reply, index) => ({
        public_id: seededSavedReplyPublicId({ organizationId: organization.id, index }),
        organization_id: organization.id,
        title: reply.title,
        text: reply.text,
        use_count: reply.useCount,
        last_used_at: reply.useCount > 0 ? usedAt : null,
      })),
    )
    .onConflictDoNothing()
    .returning({ id: saved_replies.id });
  return inserted.length;
}

/**
 * Seeds the saved replies of every registry team organization.
 *
 * @remarks
 * Parents read: `context.registry.organizations` and each one's live `app.channel_accounts` row
 * (none → skipped: saved replies are team-only). Algorithm: per organization with a live account,
 * the three replies with `ON CONFLICT DO NOTHING`.
 * Side effects: inserts into `app.saved_replies`. Failure modes: warns and returns early when the
 * registry has no organizations; otherwise propagates database errors.
 */
export async function seedSavedRepliesBulk(context: SeedContext): Promise<void> {
  const organizations = context.registry.organizations;
  if (organizations.length === 0) {
    context.logger.warn(
      'seed.bulk.saved_reply: empty organization pool; run the tenancy seeder first',
    );
    return;
  }
  let created = 0;
  for (const organization of organizations) {
    created += await seedSavedRepliesForOrganization(organization);
  }
  context.logger.info(
    { organizations: organizations.length, created },
    'seed.bulk.saved_reply: saved replies seeded',
  );
}

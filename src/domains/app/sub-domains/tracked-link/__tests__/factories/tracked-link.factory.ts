import { eq } from 'drizzle-orm';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { tracked_links } from '@/domains/app/sub-domains/tracked-link/tracked-link.schema.js';
import { tracked_link_clicks } from '@/domains/app/sub-domains/tracked-link/tracked-link-click/tracked-link-click.schema.js';

/** One stored tracked link, as the factory and the readers return it. */
export type TrackedLinkFixtureRow = typeof tracked_links.$inferSelect;

/** One stored open of a tracked link. */
export type TrackedLinkClickFixtureRow = typeof tracked_link_clicks.$inferSelect;

/**
 * Inserts one tracked link of an automation send through the operator (RLS-exempt). The code, the
 * outgoing message and the run default to fresh values.
 */
export async function insertTrackedLink({
  organizationId,
  channelAccountId,
  contactId,
  code,
  targetUrl = 'https://shop.example.com/offer',
  slot = 'button_1',
}: {
  organizationId: number;
  channelAccountId: number;
  contactId: number;
  code: string;
  targetUrl?: string;
  slot?: string;
}): Promise<TrackedLinkFixtureRow> {
  const [row] = await getOperatorDatabase()
    .insert(tracked_links)
    .values({
      organization_id: organizationId,
      channel_account_id: channelAccountId,
      code,
      instagram_outgoing_message_public_id: generatePublicId('instagramMessage'),
      slot,
      contact_id: contactId,
      automation_id: 1,
      automation_run_public_id: generatePublicId('automationRun'),
      target_url: targetUrl,
    })
    .returning();
  if (row === undefined) throw new Error('tracked link fixture insert returned no row');
  return row;
}

/** The tracked link row, read through the operator. */
export async function readTrackedLinkRow(id: number): Promise<TrackedLinkFixtureRow | undefined> {
  const [row] = await getOperatorDatabase()
    .select()
    .from(tracked_links)
    .where(eq(tracked_links.id, id));
  return row;
}

/** Every stored open of the link, oldest first. */
export async function readTrackedLinkClickRows(
  trackedLinkId: number,
): Promise<TrackedLinkClickFixtureRow[]> {
  return getOperatorDatabase()
    .select()
    .from(tracked_link_clicks)
    .where(eq(tracked_link_clicks.tracked_link_id, trackedLinkId))
    .orderBy(tracked_link_clicks.id);
}

import { eq } from 'drizzle-orm';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import {
  generatePublicId,
  generateRandomLowercaseAlphanumeric,
} from '@/shared/utils/identity/public-id.util.js';
import { TRACKED_LINK_CODE_LENGTH } from '@/domains/app/sub-domains/tracked-link/tracked-link.constants.js';
import { tracked_links } from '@/domains/app/sub-domains/tracked-link/tracked-link.schema.js';
import { tracked_link_clicks } from '@/domains/app/sub-domains/tracked-link/tracked-link-click/tracked-link-click.schema.js';

/** One stored tracked link, as the factory and the readers return it. */
export type TrackedLinkFixtureRow = typeof tracked_links.$inferSelect;

/** One stored open of a tracked link. */
export type TrackedLinkClickFixtureRow = typeof tracked_link_clicks.$inferSelect;

/**
 * Inserts one tracked link through the operator (RLS-exempt). The code, the outgoing message and the
 * run default to fresh values; the source defaults to an automation send of automation `1`.
 * `firstClickedAt` makes it a counted (opened) link; `createdAt` backdates its making.
 */
export async function insertTrackedLink({
  organizationId,
  channelAccountId,
  contactId,
  code = generateRandomLowercaseAlphanumeric(TRACKED_LINK_CODE_LENGTH),
  targetUrl = 'https://shop.example.com/offer',
  slot = 'button_1',
  source = { automationId: 1 },
  firstClickedAt = null,
  createdAt,
}: {
  organizationId: number;
  channelAccountId: number;
  contactId: number;
  code?: string;
  targetUrl?: string;
  slot?: string;
  /** The send it came from: an automation's run, or a broadcast (internal ids). */
  source?: { automationId: number } | { broadcastId: number };
  firstClickedAt?: Date | null;
  createdAt?: Date;
}): Promise<TrackedLinkFixtureRow> {
  const sourceValues =
    'automationId' in source
      ? {
          automation_id: source.automationId,
          automation_run_public_id: generatePublicId('automationRun'),
        }
      : { broadcast_id: source.broadcastId };
  const [row] = await getOperatorDatabase()
    .insert(tracked_links)
    .values({
      organization_id: organizationId,
      channel_account_id: channelAccountId,
      code,
      instagram_outgoing_message_public_id: generatePublicId('instagramMessage'),
      slot,
      contact_id: contactId,
      ...sourceValues,
      target_url: targetUrl,
      first_clicked_at: firstClickedAt,
      counted_click_count: firstClickedAt === null ? 0 : 1,
      ...(createdAt === undefined ? {} : { created_at: createdAt }),
    })
    .returning();
  if (row === undefined) throw new Error('tracked link fixture insert returned no row');
  return row;
}

/**
 * Inserts one stored open of a tracked link through the operator — a crawler hit or a repeat tap
 * (never counted), or the counted one.
 */
export async function insertTrackedLinkClick({
  organizationId,
  trackedLinkId,
  client = 'person',
  isCounted = false,
  clickedAt = new Date(),
}: {
  organizationId: number;
  trackedLinkId: number;
  client?: 'person' | 'crawler';
  isCounted?: boolean;
  clickedAt?: Date;
}): Promise<void> {
  await getOperatorDatabase().insert(tracked_link_clicks).values({
    organization_id: organizationId,
    tracked_link_id: trackedLinkId,
    clicked_at: clickedAt,
    is_counted: isCounted,
    client,
  });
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

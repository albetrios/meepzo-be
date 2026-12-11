import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import {
  type RequestScopedPostgresDatabase,
  getContextFreeDatabase,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import type { TrackedLinkClickClient } from './tracked-link-click/tracked-link-click.constants.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { tracked_link_clicks } from './tracked-link-click/tracked-link-click.schema.js';
import { tracked_links } from './tracked-link.schema.js';
import type { TrackedLinkEnsureInput, TrackedLinkForOpen } from './tracked-link.types.js';

/**
 * Drizzle access to `app.tracked_links` and `app.tracked_link_clicks`
 * (feat-notifications-links-tags-and-inbox routes-final § 1, TL1, TL4, TL6): the public redirect's
 * organization look-up, its read of the link and its click record; the contacts' opened-link counts
 * (§ 5, BT3).
 *
 * @remarks
 * - **Algorithm:** the organization comes from the SECURITY DEFINER resolver
 *   `app.resolve_organization_public_id_for_tracked_link(code)` (public id only); every other
 *   statement runs in that organization's verified unit and names `organization_id`. A counted click
 *   sets `first_clicked_at` once (`WHERE first_clicked_at IS NULL`), so two opens at once count once.
 * - **Failure modes:** none of its own; database errors propagate (the service decides fail-open).
 * - **Side effects:** writes `app.tracked_links` (the first counted click) and
 *   `app.tracked_link_clicks` (every stored open).
 */
export class TrackedLinkRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /** The public id of the organization whose link has this code, or `null` (TL1). */
  async resolveOrganizationPublicIdForCode(code: string): Promise<string | null> {
    const result = await getContextFreeDatabase().execute(
      sql`SELECT app.resolve_organization_public_id_for_tracked_link(${code}) AS organization_public_id`,
    );
    const rows = ((result as { rows?: unknown[] }).rows ?? result) as Array<{
      organization_public_id: string | null;
    }>;
    return rows[0]?.organization_public_id ?? null;
  }

  /** The organization's link with this code, read under RLS, or `null`. */
  async findLinkForOpen({
    organizationPublicId,
    code,
  }: {
    organizationPublicId: string;
    code: string;
  }): Promise<TrackedLinkForOpen | null> {
    const [row] = await this.db()
      .select({
        id: tracked_links.id,
        organizationId: tracked_links.organization_id,
        targetUrl: tracked_links.target_url,
      })
      .from(tracked_links)
      .where(
        and(
          eq(
            tracked_links.organization_id,
            sql`(SELECT ${organizations.id} FROM ${organizations} WHERE ${organizations.public_id} = ${organizationPublicId})`,
          ),
          eq(tracked_links.code, code),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /**
   * Stores one open of the link (TL6): a person's first open becomes its counted click (sets
   * `first_clicked_at` and `counted_click_count` 1); every stored open adds a click row. Answers
   * whether this open was the counted one.
   */
  async recordClick({
    link,
    client,
  }: {
    link: TrackedLinkForOpen;
    client: TrackedLinkClickClient;
  }): Promise<{ isCounted: boolean }> {
    let isCounted = false;
    if (client === 'person') {
      const counted = await this.db()
        .update(tracked_links)
        .set({ first_clicked_at: sql`now()`, counted_click_count: 1 })
        .where(
          and(
            eq(tracked_links.organization_id, link.organizationId),
            eq(tracked_links.id, link.id),
            isNull(tracked_links.first_clicked_at),
          ),
        )
        .returning({ id: tracked_links.id });
      isCounted = counted.length > 0;
    }
    await this.db().insert(tracked_link_clicks).values({
      organization_id: link.organizationId,
      tracked_link_id: link.id,
      clicked_at: sql`now()`,
      is_counted: isCounted,
      client,
    });
    return { isCounted };
  }

  /**
   * How many of our links each contact opened (BT3, L-D10): her links with a first counted click,
   * one per sent button, by contact id — one `GROUP BY contact_id` statement for the whole page
   * (`idx_tracked_links_contact_clicked`). A contact who opened none is absent from the map.
   */
  async countClickedLinksByContact({
    organizationId,
    contactIds,
  }: {
    organizationId: number;
    contactIds: readonly number[];
  }): Promise<Map<number, number>> {
    if (contactIds.length === 0) return new Map();
    const rows = await this.db()
      .select({
        contact_id: tracked_links.contact_id,
        link_clicks: sql<number>`count(*)::int`,
      })
      .from(tracked_links)
      .where(
        and(
          eq(tracked_links.organization_id, organizationId),
          inArray(tracked_links.contact_id, [...contactIds]),
          isNotNull(tracked_links.first_clicked_at),
        ),
      )
      .groupBy(tracked_links.contact_id);
    return new Map(rows.map((row) => [row.contact_id, row.link_clicks]));
  }

  /**
   * Makes the message's links, or finds them (TL4): one insert of a row per slot, its code drawn by
   * the caller; a slot the message already has keeps its code and takes the URL composed now (a
   * retry after an edit sends the new URL through the same link). Returns the code per slot.
   *
   * @remarks
   * Upsert on `(organization_id, instagram_outgoing_message_public_id, slot)`. A drawn code that
   * another link holds fails the whole insert with a unique violation on `idx_tracked_links_code`
   * (the caller draws again).
   */
  async upsertLinks({
    input,
    codes,
  }: {
    input: TrackedLinkEnsureInput;
    /** One fresh code per entry of `input.links`, same order. */
    codes: readonly string[];
  }): Promise<Map<string, string>> {
    const source =
      input.source.kind === 'automation'
        ? {
            automation_id: input.source.automationId,
            automation_run_public_id: input.source.automationRunPublicId,
            broadcast_id: null,
          }
        : {
            automation_id: null,
            automation_run_public_id: null,
            broadcast_id: input.source.broadcastId,
          };
    const rows = await this.db()
      .insert(tracked_links)
      .values(
        input.links.map((link, index) => ({
          organization_id: input.organizationId,
          channel_account_id: input.channelAccountId,
          code: codes[index] ?? '',
          instagram_outgoing_message_public_id: input.messagePublicId,
          slot: link.slot,
          contact_id: input.contactId,
          ...source,
          target_url: link.targetUrl,
        })),
      )
      .onConflictDoUpdate({
        target: [
          tracked_links.organization_id,
          tracked_links.instagram_outgoing_message_public_id,
          tracked_links.slot,
        ],
        set: { target_url: sql`excluded.target_url` },
      })
      .returning({ slot: tracked_links.slot, code: tracked_links.code });
    return new Map(rows.map((row) => [row.slot, row.code]));
  }
}

import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  type RequestScopedPostgresDatabase,
  getContextFreeDatabase,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import type { TrackedLinkClickClient } from './tracked-link-click/tracked-link-click.constants.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { tracked_link_clicks } from './tracked-link-click/tracked-link-click.schema.js';
import { tracked_links } from './tracked-link.schema.js';
import type { TrackedLinkForOpen } from './tracked-link.types.js';

/**
 * Drizzle access to `app.tracked_links` and `app.tracked_link_clicks`
 * (feat-notifications-links-tags-and-inbox routes-final § 1, TL1, TL4, TL6): the public redirect's
 * organization look-up, its read of the link and its click record.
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
}

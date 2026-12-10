import { type BuildExtraConfigColumns, sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  check,
  index,
  pgPolicy,
  primaryKey,
  timestamp,
  varchar,
} from 'drizzle-orm/pg-core';
import { appSchema, maintenanceBypassArm } from '@/infrastructure/database/pg-schemas.js';
import { sqlLiteralList } from '@/infrastructure/database/utils/sql-literal.util.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import {
  TRACKED_LINK_CLICK_CLIENT_MAX_LENGTH,
  TRACKED_LINK_CLICK_CLIENTS,
} from './tracked-link-click.constants.js';

/** The columns of `app.tracked_link_clicks` (routes-final § 1.B.3), as the table is built from them. */
const trackedLinkClickColumns = {
  id: bigserial('id', { mode: 'number' }).notNull(),
  organization_id: bigint('organization_id', { mode: 'number' })
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  /** The link opened — no reference out of the split table; a link is never deleted (§ 1.B.3). */
  tracked_link_id: bigint('tracked_link_id', { mode: 'number' }).notNull(),
  /** The month split key — the time the link was opened. */
  clicked_at: timestamp('clicked_at', { withTimezone: true }).notNull(),
  /** `true` for the link's first counted click (TL6). */
  is_counted: boolean('is_counted').notNull().default(false),
  /** `person` · `crawler` (TL6) — a hit over the soft rate limit is not stored (TL7). */
  client: varchar('client', { length: TRACKED_LINK_CLICK_CLIENT_MAX_LENGTH }).notNull(),
};

/** The table's columns as its extra config reads them. */
type TrackedLinkClickTableColumns = BuildExtraConfigColumns<
  'tracked_link_clicks',
  typeof trackedLinkClickColumns,
  'pg'
>;

/** The key, index and checks of § 1.B.3 — each local to its month part. */
function trackedLinkClickKeysAndChecks(table: TrackedLinkClickTableColumns) {
  return [
    primaryKey({ name: 'tracked_link_clicks_pkey', columns: [table.id, table.clicked_at] }),
    // A link's opens, newest last.
    index('idx_tracked_link_clicks_link').on(
      table.organization_id,
      table.tracked_link_id,
      table.clicked_at,
    ),
    check(
      'chk_tracked_link_clicks_client',
      sql`${table.client} IN (${sqlLiteralList(TRACKED_LINK_CLICK_CLIENTS)})`,
    ),
    // A crawler's open is never counted.
    check(
      'chk_tracked_link_clicks_counted_person',
      sql`NOT ${table.is_counted} OR ${table.client} = 'person'`,
    ),
  ];
}

/**
 * `app.tracked_link_clicks` — every open of a tracked link (feat-notifications-links-tags-and-inbox
 * routes-final § 1.B.3, TL6–TL9): when, whether it was the link's counted click, and whether a person
 * or a link-preview crawler opened it.
 *
 * @remarks
 * - **Split by month** of `clicked_at` (primary key `(id, clicked_at)`), kept 13 months
 *   (`TRACKED_LINK_CLICK_KEEP_DAYS`, TL9): the shared partition upkeep makes and drops the parts.
 * - **No reference to the link** across the split (the link is kept forever); the organization key
 *   cascades with the organization.
 * - **Writer:** the redirect, in the resolved organization's `VERIFIED` unit (TL1). No routes.
 * - **RLS:** the organization policy plus the retention sweep arm in `USING` only.
 */
export const tracked_link_clicks = appSchema
  .table('tracked_link_clicks', trackedLinkClickColumns, (table) => [
    ...trackedLinkClickKeysAndChecks(table),
    pgPolicy('tracked_link_clicks_tenant_isolation', {
      as: 'permissive',
      for: 'all',
      to: 'public',
      using: sql`${table.organization_id} = (
          SELECT id FROM tenancy.organizations
          WHERE public_id = current_setting('app.current_organization_public_id', true)
        )
        OR ${maintenanceBypassArm('app.global_retention_cleanup')}`,
      withCheck: sql`${table.organization_id} = (
          SELECT id FROM tenancy.organizations
          WHERE public_id = current_setting('app.current_organization_public_id', true)
        )`,
    }),
  ])
  .enableRLS();

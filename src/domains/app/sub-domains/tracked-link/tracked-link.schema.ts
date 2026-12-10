import { type BuildExtraConfigColumns, sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  check,
  foreignKey,
  index,
  integer,
  pgPolicy,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import { appSchema, maintenanceBypassArm } from '@/infrastructure/database/pg-schemas.js';
import { sqlLiteral } from '@/infrastructure/database/utils/sql-literal.util.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import {
  TRACKED_LINK_CODE_LENGTH,
  TRACKED_LINK_CODE_PATTERN,
  TRACKED_LINK_SLOT_MAX_LENGTH,
  TRACKED_LINK_SLOT_PATTERN,
  TRACKED_LINK_TARGET_URL_MAX_LENGTH,
  TRACKED_LINK_TARGET_URL_PATTERN,
} from './tracked-link.constants.js';

/** The columns of `app.tracked_links` (routes-final § 1.A.3), as the table is built from them. */
const trackedLinkColumns = {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  organization_id: bigint('organization_id', { mode: 'number' })
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  /** The account the message was sent from. */
  channel_account_id: bigint('channel_account_id', { mode: 'number' }).notNull(),
  /** The capability in `/l/{tracked_link_code}` — 12 of `[a-z0-9]`, unique across organizations (TL1). */
  code: varchar('code', { length: TRACKED_LINK_CODE_LENGTH }).notNull(),
  /**
   * The sent row's public id, kept as a value: the outgoing messages are purged about 30 days after
   * their week, the link is kept forever (TL9).
   */
  instagram_outgoing_message_public_id: varchar('instagram_outgoing_message_public_id', {
    length: 28,
  }).notNull(),
  /** Where the URL sat in the message: `button_<n>`, `card_<n>` or `card_<n>_button_<n>` (TL4, TL5). */
  slot: varchar('slot', { length: TRACKED_LINK_SLOT_MAX_LENGTH }).notNull(),
  /** The person the message went to. A contact is erased in place, never removed (CT7, TL10). */
  contact_id: bigint('contact_id', { mode: 'number' }).notNull(),
  /** The automation of an automation send — a copy, no reference (an automation is purged after its delete). */
  automation_id: bigint('automation_id', { mode: 'number' }),
  /** The run (a split table) — kept as its public id. */
  automation_run_public_id: varchar('automation_run_public_id', { length: 28 }),
  /** The broadcast of a broadcast send — a copy, no reference. */
  broadcast_id: bigint('broadcast_id', { mode: 'number' }),
  /** The owner's URL the link opens — only ever this, never anything from the request (§ 1.10). */
  target_url: varchar('target_url', { length: TRACKED_LINK_TARGET_URL_MAX_LENGTH }).notNull(),
  /** The first counted click (TL6); `NULL` until a person opens it. */
  first_clicked_at: timestamp('first_clicked_at', { withTimezone: true }),
  /** Counted clicks — one per person in practice, kept as a number for safety (TL6). */
  counted_click_count: integer('counted_click_count').notNull().default(0),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
};

/** The table's columns as its extra config (keys, indexes, checks, policy) reads them. */
type TrackedLinkTableColumns = BuildExtraConfigColumns<
  'tracked_links',
  typeof trackedLinkColumns,
  'pg'
>;

/** The keys and indexes of § 1.A.3. */
function trackedLinkKeysAndIndexes(table: TrackedLinkTableColumns) {
  return [
    foreignKey({
      name: 'tracked_links_channel_account_fk',
      columns: [table.organization_id, table.channel_account_id],
      foreignColumns: [channel_accounts.organization_id, channel_accounts.id],
    }).onDelete('restrict'),
    // RESTRICT: contacts are erased in place, never removed (CT7, TL10).
    foreignKey({
      name: 'tracked_links_contact_fk',
      columns: [table.organization_id, table.contact_id],
      foreignColumns: [contacts.organization_id, contacts.id],
    }).onDelete('restrict'),
    // The redirect's look-up (the definer resolver and the read under RLS).
    uniqueIndex('idx_tracked_links_code').on(table.code),
    // The upsert at compose: one link per (message, slot) — a retry reuses its code (TL4).
    uniqueIndex('idx_tracked_links_message_slot').on(
      table.organization_id,
      table.instagram_outgoing_message_public_id,
      table.slot,
    ),
    // The contact's `link_clicks` (sub-domain 5).
    index('idx_tracked_links_contact_clicked')
      .on(table.organization_id, table.contact_id)
      .where(sql`${table.first_clicked_at} IS NOT NULL`),
    // The contact key's and the account key's indexes (RESTRICT checks, the contact erase).
    index('idx_tracked_links_contact').on(table.organization_id, table.contact_id),
    index('idx_tracked_links_channel_account').on(table.organization_id, table.channel_account_id),
    // The `clicked_link` segment condition by automation (sub-domain 5).
    index('idx_tracked_links_automation_clicked')
      .on(table.organization_id, table.automation_id, table.first_clicked_at)
      .where(sql`${table.automation_id} IS NOT NULL`),
    // The `clicked_link` segment condition by broadcast (sub-domain 5).
    index('idx_tracked_links_broadcast_clicked')
      .on(table.organization_id, table.broadcast_id, table.first_clicked_at)
      .where(sql`${table.broadcast_id} IS NOT NULL`),
  ];
}

/** The checks of § 1.A.3. */
function trackedLinkChecks(table: TrackedLinkTableColumns) {
  return [
    check('chk_tracked_links_code', sql`${table.code} ~ ${sqlLiteral(TRACKED_LINK_CODE_PATTERN)}`),
    check('chk_tracked_links_slot', sql`${table.slot} ~ ${sqlLiteral(TRACKED_LINK_SLOT_PATTERN)}`),
    check(
      'chk_tracked_links_target_url',
      sql`${table.target_url} ~ ${sqlLiteral(TRACKED_LINK_TARGET_URL_PATTERN)}`,
    ),
    // Exactly one source: an automation's run or a broadcast.
    check(
      'chk_tracked_links_source',
      sql`num_nonnulls(${table.automation_id}, ${table.broadcast_id}) = 1
        AND (${table.automation_id} IS NULL) = (${table.automation_run_public_id} IS NULL)`,
    ),
    check('chk_tracked_links_counted_click_count', sql`${table.counted_click_count} >= 0`),
    // A counted click sets the first-click time.
    check(
      'chk_tracked_links_first_clicked',
      sql`(${table.first_clicked_at} IS NULL) = (${table.counted_click_count} = 0)`,
    ),
  ];
}

/**
 * `app.tracked_links` — one short link per owner-typed URL of one sent message
 * (feat-notifications-links-tags-and-inbox routes-final § 1.A.3, TL1–TL11): Instagram reports no tap
 * on a `web_url` button, so the URL goes out as `/l/<code>`, and opening it counts the click and
 * redirects to `target_url`.
 *
 * @remarks
 * - **Kept forever**, not split (TL9) — the clicks live in `app.tracked_link_clicks`, kept 13 months.
 * - **Keys:** the account `(organization_id, channel_account_id)` and the contact
 *   `(organization_id, contact_id)` RESTRICT (an account is revoked, a contact erased in place,
 *   neither removed). The outgoing message, run, automation and broadcast are copies without a
 *   reference (purged or deleted before the link).
 * - **Writers:** the compose step's upsert on (message, slot) (TL4) and the redirect's first counted
 *   click (TL6). **Readers:** the redirect (the code, globally unique), the contact's and the
 *   segments' click counts (sub-domain 5).
 * - **RLS:** the organization policy plus the retention sweep arm in `USING` only. The public route
 *   finds the organization through the definer function
 *   `app.resolve_organization_public_id_for_tracked_link(code)` (TL1), then reads under RLS.
 */
export const tracked_links = appSchema
  .table('tracked_links', trackedLinkColumns, (table) => [
    ...trackedLinkKeysAndIndexes(table),
    ...trackedLinkChecks(table),
    pgPolicy('tracked_links_tenant_isolation', {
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

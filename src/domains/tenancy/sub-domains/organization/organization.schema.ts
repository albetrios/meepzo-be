import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  varchar,
  timestamp,
  index,
  uniqueIndex,
  check,
  pgPolicy,
} from 'drizzle-orm/pg-core';
import { maintenanceBypassArm, tenancySchema } from '@/infrastructure/database/pg-schemas.js';
import { sqlLiteralList } from '@/infrastructure/database/utils/sql-literal.util.js';
import { users } from '@/domains/user/user.schema.js';
import {
  ORGANIZATION_CURRENCIES,
  ORGANIZATION_DEFAULT_CURRENCY,
  ORGANIZATION_DEFAULT_TIMEZONE,
  ORGANIZATION_LOGO_COLORS,
  type OrganizationCurrency,
  type OrganizationLogoColor,
} from './organization.constants.js';

/**
 * Drizzle table for `tenancy.organizations` — the per-tenant root entity.
 * Holds slug-based identity, ownership, lifecycle status, optional Stripe
 * customer linkage, the organization profile (timezone, the currency — INR or
 * USD, fixed at creation), and soft-delete via `deleted_at`. The `pgPolicy`
 * `organizations_tenant_isolation` enforces RLS by matching `public_id` to
 * `app.current_organization_public_id`, with a global retention-cleanup escape
 * hatch for tombstone workers.
 */
export const organizations = tenancySchema
  .table(
    'organizations',
    {
      id: bigserial('id', { mode: 'number' }).primaryKey(),
      public_id: varchar('public_id', { length: 28 }).notNull(),
      name: varchar('name', { length: 255 }).notNull(),
      // Nullable: personal organizations carry no human-facing slug (their app URL is `/`,
      // and they are never listed in `/organizations`). Team organizations require one.
      slug: varchar('slug', { length: 100 }),
      // PERSONAL = a single-owner organization auto-provisioned at signup (the user's own
      // workspace); TEAM = a shareable organization with members/roles/invitations.
      type: varchar('type', { length: 20 }).notNull().default('TEAM'),
      owner_user_id: bigint('owner_user_id', { mode: 'number' })
        .notNull()
        .references(() => users.id),
      status: varchar('status', { length: 20 }).notNull().default('ACTIVE'),
      logo_url: varchar('logo_url', { length: 512 }),
      // The tile colour (feat-instagram-dm-sending TN8): one of ORGANIZATION_LOGO_COLORS. No column
      // default — a writer that names none gets the name's colour from the BEFORE INSERT trigger
      // `trg_organizations_logo_color` (tenancy.fn_organization_logo_color, migration 20261124062835).
      logo_color: varchar('logo_color', { length: 10 }).$type<OrganizationLogoColor>().notNull(),
      stripe_customer_id: varchar('stripe_customer_id', { length: 255 }),
      // The organization profile (launch D7): the timezone its timed work runs in, and its one currency (server-set). Defaults cover personal organizations, which never
      // show them. The currency is INR or USD, set once at creation from the creating address's
      // country (change-billing-and-team D3, D4; migration 20261209134131).
      timezone: varchar('timezone', { length: 64 })
        .notNull()
        .default(ORGANIZATION_DEFAULT_TIMEZONE),
      currency: varchar('currency', { length: 3 })
        .$type<OrganizationCurrency>()
        .notNull()
        .default(ORGANIZATION_DEFAULT_CURRENCY),
      deleted_at: timestamp('deleted_at', { withTimezone: true }),
      deletion_started_at: timestamp('deletion_started_at', { withTimezone: true }),
      created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
      updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
      created_by_user_id: bigint('created_by_user_id', { mode: 'number' }).references(
        () => users.id,
        { onDelete: 'set null' },
      ),
      updated_by_user_id: bigint('updated_by_user_id', { mode: 'number' }).references(
        () => users.id,
        { onDelete: 'set null' },
      ),
    },
    (table) => [
      // Tombstone purge: only the soft-deleted rows, so live writes never maintain it.
      index('idx_organizations_tombstoned')
        .on(table.deleted_at)
        .where(sql`${table.deleted_at} IS NOT NULL`),
      // Attribution FK indexes (partial on IS NOT NULL) from migration 20260623000000 — declared so
      // the schema lists every index the database has (pinned by index-hygiene.integration.test.ts).
      index('idx_organizations_created_by_user_id')
        .on(table.created_by_user_id)
        .where(sql`${table.created_by_user_id} IS NOT NULL`),
      index('idx_organizations_updated_by_user_id')
        .on(table.updated_by_user_id)
        .where(sql`${table.updated_by_user_id} IS NOT NULL`),
      uniqueIndex('idx_organizations_public_id').on(table.public_id),
      // Partial: only LIVE rows constrain the team-slug namespace. A full index would keep a
      // soft-deleted team's slug indexed, so `findBySlug` (which filters `deleted_at IS NULL`)
      // reports the slug free while the INSERT collides with the tombstone — burning the slug
      // for everyone until tombstone-retention hard-deletes the row. Mirrors `idx_users_email_unique`
      // and `idx_memberships_user_org_unique`. (Personal organizations have NULL slug → never indexed here.)
      uniqueIndex('idx_organizations_slug').on(table.slug).where(sql`${table.deleted_at} IS NULL`),
      // At most one PERSONAL organization per owner (personal slug is NULL, so the slug
      // unique index does not constrain them — this partial index does).
      uniqueIndex('idx_org_one_personal_per_owner')
        .on(table.owner_user_id)
        .where(sql`${table.type} = 'PERSONAL'`),
      index('idx_organizations_owner').on(table.owner_user_id),
      index('idx_organizations_status_deleted').on(table.status, table.deleted_at),
      index('idx_organizations_created_at').on(table.created_at),
      index('idx_organizations_created_id_active')
        .on(table.created_at, table.id)
        .where(sql`${table.deleted_at} IS NULL`),
      index('idx_organizations_active')
        .on(table.name)
        .where(sql`${table.deleted_at} IS NULL AND ${table.status} = 'ACTIVE'`),
      uniqueIndex('idx_organizations_stripe_customer_id')
        .on(table.stripe_customer_id)
        .where(sql`${table.stripe_customer_id} IS NOT NULL`),
      check(
        'chk_organizations_status',
        sql`${table.status} IN ('ACTIVE', 'SUSPENDED', 'ARCHIVED')`,
      ),
      check('chk_organizations_type', sql`${table.type} IN ('PERSONAL', 'TEAM')`),
      check(
        'chk_organizations_logo_color',
        sql`${table.logo_color} IN (${sql.join(
          ORGANIZATION_LOGO_COLORS.map((color) => sql`${color}`),
          sql`, `,
        )})`,
      ),
      // CHECK passes when the expression is NULL, so personal organizations (slug NULL)
      // are allowed; team slugs must match the kebab pattern.
      check('chk_organizations_slug', sql`${table.slug} ~ '^[a-z0-9-]+$'`),
      check('chk_organizations_updated', sql`${table.updated_at} >= ${table.created_at}`),
      check(
        'chk_organizations_currency',
        sql`${table.currency} IN (${sqlLiteralList(ORGANIZATION_CURRENCIES)})`,
      ),
      // sec-new-D3 keeps `deleted_at IS NULL` on the tenant SELECT arm (a stale organization claim
      // must never read a soft-deleted organization). Because Postgres requires an UPDATE's NEW row
      // to stay SELECT-visible, the tombstoning soft-delete cannot run under the plain organization
      // scope — the service runs it under the global-retention context, whose arm appears
      // in BOTH USING and WITH CHECK (mirroring uploads_tenant_isolation; the tombstone
      // never changes the org's identity columns).
      pgPolicy('organizations_tenant_isolation', {
        as: 'permissive',
        for: 'all',
        to: 'public',
        using: sql`(
            ${table.public_id} = current_setting('app.current_organization_public_id', true)
            AND ${table.deleted_at} IS NULL
          )
          OR ${maintenanceBypassArm('app.global_retention_cleanup')}`,
        withCheck: sql`${table.public_id} = current_setting('app.current_organization_public_id', true)
          OR ${maintenanceBypassArm('app.global_retention_cleanup')}`,
      }),
    ],
  )
  .enableRLS();

import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  check,
  foreignKey,
  index,
  integer,
  pgPolicy,
  timestamp,
  varchar,
} from 'drizzle-orm/pg-core';
import { appSchema, maintenanceBypassArm } from '@/infrastructure/database/pg-schemas.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';

/**
 * `app.contact_tag_count_deltas` — one appended change (+n / −n) to a tag's contact count, folded
 * into `app.contact_tag_counts` every minute (fix-dm-engine-hardening R5, F14, D46).
 *
 * @remarks
 * - **Why:** with `BILLING_PERIOD_COUNTERS_ENABLED` on, a tag change appends here instead of
 *   locking the count row, so two tag swaps can no longer deadlock and a viral tag is not one hot
 *   row inside every intake transaction.
 * - **Lifecycle:** written in the tag change's commit; deleted by the fold that applies it
 *   (`DELETE … RETURNING` in one statement), so it never needs a clean-up of its own.
 * - **Keys:** `(organization_id, id)` for the fold; the account `CASCADE` (a delta is meaningless
 *   without its account). No public id: never returned.
 * - **RLS:** the organization arm, plus the retention arm in `USING` only — the fold lists the
 *   organizations with deltas across tenants, then folds each inside its own scope.
 */
export const contact_tag_count_deltas = appSchema
  .table(
    'contact_tag_count_deltas',
    {
      id: bigserial('id', { mode: 'number' }).primaryKey(),
      organization_id: bigint('organization_id', { mode: 'number' })
        .notNull()
        .references(() => organizations.id, { onDelete: 'cascade' }),
      channel_account_id: bigint('channel_account_id', { mode: 'number' }).notNull(),
      tag: varchar('tag', { length: 50 }).notNull(),
      change: integer('change').notNull(),
      created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => [
      // The fold: one organization's deltas in id order.
      index('idx_contact_tag_count_deltas_organization').on(table.organization_id, table.id),
      // The channel account foreign key's cascade.
      index('idx_contact_tag_count_deltas_channel_account').on(
        table.organization_id,
        table.channel_account_id,
      ),
      foreignKey({
        name: 'contact_tag_count_deltas_channel_account_fk',
        columns: [table.organization_id, table.channel_account_id],
        foreignColumns: [channel_accounts.organization_id, channel_accounts.id],
      }).onDelete('cascade'),
      check('chk_contact_tag_count_deltas_change', sql`${table.change} <> 0`),
      check('chk_contact_tag_count_deltas_tag', sql`char_length(${table.tag}) BETWEEN 1 AND 50`),
      pgPolicy('contact_tag_count_deltas_tenant_isolation', {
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
    ],
  )
  .enableRLS();

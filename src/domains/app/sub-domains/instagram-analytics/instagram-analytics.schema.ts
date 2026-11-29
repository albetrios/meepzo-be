import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgPolicy,
  smallint,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import { appSchema, maintenanceBypassArm } from '@/infrastructure/database/pg-schemas.js';
import { sqlLiteral } from '@/infrastructure/database/utils/sql-literal.util.js';
import {
  INSTAGRAM_ID_MAX_LENGTH,
  INSTAGRAM_ID_PATTERN,
} from '@/shared/constants/instagram.constants.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { INSTAGRAM_ANALYTICS_SLOTS } from './instagram-analytics.constants.js';

/**
 * `app.instagram_analytics_day_counts` — our own numbers of one Instagram account, per day of its
 * organization's time zone (feat-instagram-insights routes-final § 1, AN1–AN6): DMs sent, replies
 * received, taps, emails and phones collected, new contacts, team responses and their seconds —
 * per automation, broadcast and the post a run started from.
 *
 * @remarks
 * - **One row per account × day × automation × broadcast × post × slot** (AN2): the unique
 *   `idx_instagram_analytics_day_counts_once`, `NULLS NOT DISTINCT` in the migration (Drizzle's
 *   index builder has no such flag) — the upsert's target. `automation_id`, `broadcast_id` and
 *   `instagram_media_id` are copies without a reference, so a deleted automation's history stays.
 *   `slot` is the contact's id mod {@link INSTAGRAM_ANALYTICS_SLOTS}; every read sums the slots.
 * - **Writers:** the source commits add to the row (WC-4, `InstagramAnalyticsService.addDayCounts`
 *   through the channel-neutral port); the one-time fill rebuilds past days month by month (deleted, then rebuilt)
 *   (WC-5). Nothing else changes a row.
 * - **Split by month** of `day_date` (the organization's day, AN3), kept 13 months
 *   (`INSTAGRAM_INSIGHTS_KEEP_DAYS`): the shared partition upkeep makes and drops the parts.
 * - **Keys:** the account `(organization_id, channel_account_id)` RESTRICT (an account is revoked,
 *   never deleted); the organization CASCADE (its purge).
 * - **RLS:** the organization policy plus the retention sweep arm in `USING` only (K3).
 */
export const instagram_analytics_day_counts = appSchema
  .table(
    'instagram_analytics_day_counts',
    {
      organization_id: bigint('organization_id', { mode: 'number' })
        .notNull()
        .references(() => organizations.id, { onDelete: 'cascade' }),
      channel_account_id: bigint('channel_account_id', { mode: 'number' }).notNull(),
      /** The day in `tenancy.organizations.timezone` when the event was counted (AN3). */
      day_date: date('day_date', { mode: 'string' }).notNull(),
      /** The automation whose run it was — a copy, no reference (AN2). */
      automation_id: bigint('automation_id', { mode: 'number' }),
      /** The broadcast whose message it was — a copy, no reference (AN2). */
      broadcast_id: bigint('broadcast_id', { mode: 'number' }),
      /** Meta's id of the post the run started from (`trigger_instagram_media_id`, AN2). */
      instagram_media_id: varchar('instagram_media_id', { length: INSTAGRAM_ID_MAX_LENGTH }),
      /** The contact's id mod {@link INSTAGRAM_ANALYTICS_SLOTS}. */
      slot: smallint('slot').notNull(),
      dms_sent: integer('dms_sent').notNull().default(0),
      replies_received: integer('replies_received').notNull().default(0),
      links_tapped: integer('links_tapped').notNull().default(0),
      emails_collected: integer('emails_collected').notNull().default(0),
      phones_collected: integer('phones_collected').notNull().default(0),
      new_contacts: integer('new_contacts').notNull().default(0),
      responses: integer('responses').notNull().default(0),
      response_seconds_total: bigint('response_seconds_total', { mode: 'number' })
        .notNull()
        .default(0),
      updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => [
      foreignKey({
        name: 'instagram_analytics_day_counts_channel_account_fk',
        columns: [table.organization_id, table.channel_account_id],
        foreignColumns: [channel_accounts.organization_id, channel_accounts.id],
      }).onDelete('restrict'),
      // The upsert's target and route 182's read (NULLS NOT DISTINCT in the migration).
      uniqueIndex('idx_instagram_analytics_day_counts_once').on(
        table.organization_id,
        table.channel_account_id,
        table.day_date,
        table.automation_id,
        table.broadcast_id,
        table.instagram_media_id,
        table.slot,
      ),
      // Route 183's read.
      index('idx_instagram_analytics_day_counts_automation')
        .on(table.organization_id, table.automation_id, table.day_date)
        .where(sql`${table.automation_id} IS NOT NULL`),
      // Route 184's read.
      index('idx_instagram_analytics_day_counts_broadcast')
        .on(table.organization_id, table.broadcast_id, table.day_date)
        .where(sql`${table.broadcast_id} IS NOT NULL`),
      // "DMs started from this post" (routes 186–187).
      index('idx_instagram_analytics_day_counts_media')
        .on(
          table.organization_id,
          table.channel_account_id,
          table.instagram_media_id,
          table.day_date,
        )
        .where(sql`${table.instagram_media_id} IS NOT NULL`),
      check(
        'chk_instagram_analytics_day_counts_slot',
        sql`${table.slot} >= 0 AND ${table.slot} < ${sqlLiteral(INSTAGRAM_ANALYTICS_SLOTS)}`,
      ),
      check(
        'chk_instagram_analytics_day_counts_instagram_media_id',
        sql`${table.instagram_media_id} IS NULL OR ${table.instagram_media_id} ~ ${sqlLiteral(INSTAGRAM_ID_PATTERN)}`,
      ),
      check(
        'chk_instagram_analytics_day_counts_counts',
        sql`${table.dms_sent} >= 0 AND ${table.replies_received} >= 0 AND ${table.links_tapped} >= 0
    AND ${table.emails_collected} >= 0 AND ${table.phones_collected} >= 0 AND ${table.new_contacts} >= 0
    AND ${table.responses} >= 0 AND ${table.response_seconds_total} >= 0`,
      ),
      pgPolicy('instagram_analytics_day_counts_tenant_isolation', {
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

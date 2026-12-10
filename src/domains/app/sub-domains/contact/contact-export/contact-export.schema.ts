import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  smallint,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import { appSchema, maintenanceBypassArm } from '@/infrastructure/database/pg-schemas.js';
import { sqlLiteral, sqlLiteralList } from '@/infrastructure/database/utils/sql-literal.util.js';
import { users } from '@/domains/user/user.schema.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import type { ContactSelection } from '@/domains/app/sub-domains/contact/contact.types.js';
import {
  CONTACT_EXPORT_ERROR_CODES,
  CONTACT_EXPORT_FILE_NAME_MAX_LENGTH,
  CONTACT_EXPORT_MAX_ATTEMPTS,
  CONTACT_EXPORT_MAX_ROWS,
  CONTACT_EXPORT_STATUSES,
  type ContactExportErrorCode,
  type ContactExportStatus,
} from './contact-export.constants.js';

/**
 * `app.contact_exports` — one contact CSV export a member asked for (feat-audience routes-final
 * § 1.D.3, CE1–CE10, AU-D22): what to export, its build's progress, the stored file and when both go.
 *
 * @remarks
 * - **Writers:** `POST /app/contact-exports` inserts it `pending` (attempt 1) in its commit; the
 *   `contact-export` job claims it (`processing`), then completes or fails it; the requester's status
 *   read re-queues a stale one (attempt + 1) or fails it `export_stuck` after
 *   {@link CONTACT_EXPORT_MAX_ATTEMPTS} (CE9); the hourly app table clean-up deletes the file, then
 *   the row, past `expires_at` (CE7, WC-7).
 * - **Keys:** the account is the composite `(organization_id, channel_account_id)` →
 *   `app.channel_accounts (organization_id, id)` `ON DELETE CASCADE`, as is the organization; the
 *   requester → `auth.users` `ON DELETE SET NULL` (a deleted requester's export is unreadable and
 *   purged at `expires_at`). One running export per requester and account (CE3): the partial unique
 *   `idx_contact_exports_requester_running`.
 * - **Lifecycle:** no soft delete — purged at `expires_at` (`created_at + 24 h`, reset to
 *   `completed_at + 24 h` at completion).
 * - **RLS:** the organization arm, plus the retention arm in `USING` only — the clean-up deletes
 *   across organizations and never updates, so `WITH CHECK` stays organization-only (1.3).
 */
export const contact_exports = appSchema
  .table(
    'contact_exports',
    {
      id: bigserial('id', { mode: 'number' }).primaryKey(),
      /** `cexp_…` (`generatePublicId('contactExport')`). */
      public_id: varchar('public_id', { length: 28 }).notNull(),
      organization_id: bigint('organization_id', { mode: 'number' }).notNull(),
      /** The account whose contacts are exported — set at create, never changed. */
      channel_account_id: bigint('channel_account_id', { mode: 'number' }).notNull(),
      /** The requester and only reader (CE2); `null` once that user is deleted. */
      requested_by_user_id: bigint('requested_by_user_id', { mode: 'number' }).references(
        () => users.id,
        { onDelete: 'set null' },
      ),
      /** The named ids or the request's `filter` verbatim; both `null` = the whole account (CE1). */
      selection: jsonb('selection').$type<ContactSelection>().notNull(),
      status: varchar('status', { length: 12 })
        .$type<ContactExportStatus>()
        .notNull()
        .default('pending'),
      /** Builds queued, the first included — at most {@link CONTACT_EXPORT_MAX_ATTEMPTS} (CE9). */
      attempt_count: smallint('attempt_count').notNull().default(0),
      /** When the current build claimed the row — the stale check and the build's claim (CE9). */
      processing_started_at: timestamp('processing_started_at', { withTimezone: true }),
      /** Rows written, at most {@link CONTACT_EXPORT_MAX_ROWS}; set at completion. */
      row_count: integer('row_count'),
      /** The {@link CONTACT_EXPORT_MAX_ROWS} cap cut the file (CE4). */
      is_truncated: boolean('is_truncated').notNull().default(false),
      /** The stored file's object key, `contact-export/<org_…>/<cexp_…>.csv` (CE7); set at the insert. */
      s3_key: varchar('s3_key', { length: 512 }).notNull(),
      /** The download name, `contacts-<username or cha_…>-<YYYY-MM-DD>.csv`; set at completion. */
      file_name: varchar('file_name', { length: CONTACT_EXPORT_FILE_NAME_MAX_LENGTH }),
      /** The stored file's size in bytes; set at completion. */
      byte_size: bigint('byte_size', { mode: 'number' }),
      /** One of {@link CONTACT_EXPORT_ERROR_CODES}; set exactly when `failed`. */
      error_code: varchar('error_code', { length: 64 }).$type<ContactExportErrorCode>(),
      /** When the hourly clean-up deletes the file, then the row (CE7). */
      expires_at: timestamp('expires_at', { withTimezone: true }).notNull(),
      completed_at: timestamp('completed_at', { withTimezone: true }),
      failed_at: timestamp('failed_at', { withTimezone: true }),
      created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
      updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => [
      foreignKey({
        name: 'contact_exports_organization_fk',
        columns: [table.organization_id],
        foreignColumns: [organizations.id],
      }).onDelete('cascade'),
      foreignKey({
        name: 'contact_exports_channel_account_fk',
        columns: [table.organization_id, table.channel_account_id],
        foreignColumns: [channel_accounts.organization_id, channel_accounts.id],
      }).onDelete('cascade'),
      uniqueIndex('idx_contact_exports_public_id').on(table.public_id),
      uniqueIndex('idx_contact_exports_organization_id_id').on(table.organization_id, table.id),
      // One running export per requester and account (CE3, AU-A19).
      uniqueIndex('idx_contact_exports_requester_running')
        .on(table.organization_id, table.channel_account_id, table.requested_by_user_id)
        .where(sql`${table.status} IN ('pending', 'processing')`),
      // The channel account foreign key's cascade.
      index('idx_contact_exports_channel_account').on(
        table.organization_id,
        table.channel_account_id,
      ),
      // The hourly purge past `expires_at` (CE7, WC-7).
      index('idx_contact_exports_expires_at').on(table.expires_at),
      index('idx_contact_exports_requested_by_user_id')
        .on(table.requested_by_user_id)
        .where(sql`${table.requested_by_user_id} IS NOT NULL`),
      check(
        'chk_contact_exports_status',
        sql`${table.status} IN (${sqlLiteralList(CONTACT_EXPORT_STATUSES)})`,
      ),
      check('chk_contact_exports_selection', sql`jsonb_typeof(${table.selection}) = 'object'`),
      check(
        'chk_contact_exports_completed',
        sql`(${table.status} = 'completed') = (${table.completed_at} IS NOT NULL) AND (${table.status} <> 'completed' OR (${table.s3_key} IS NOT NULL AND ${table.file_name} IS NOT NULL AND ${table.row_count} IS NOT NULL AND ${table.byte_size} IS NOT NULL))`,
      ),
      check(
        'chk_contact_exports_failed',
        sql`(${table.status} = 'failed') = (${table.failed_at} IS NOT NULL AND ${table.error_code} IS NOT NULL)`,
      ),
      check(
        'chk_contact_exports_error_code',
        sql`${table.error_code} IS NULL OR ${table.error_code} IN (${sqlLiteralList(CONTACT_EXPORT_ERROR_CODES)})`,
      ),
      check(
        'chk_contact_exports_row_count',
        sql`${table.row_count} IS NULL OR ${table.row_count} BETWEEN 0 AND ${sqlLiteral(CONTACT_EXPORT_MAX_ROWS)}`,
      ),
      check(
        'chk_contact_exports_attempt_count',
        sql`${table.attempt_count} BETWEEN 0 AND ${sqlLiteral(CONTACT_EXPORT_MAX_ATTEMPTS)}`,
      ),
      check(
        'chk_contact_exports_byte_size',
        sql`${table.byte_size} IS NULL OR ${table.byte_size} >= 0`,
      ),
      pgPolicy('contact_exports_tenant_isolation', {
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

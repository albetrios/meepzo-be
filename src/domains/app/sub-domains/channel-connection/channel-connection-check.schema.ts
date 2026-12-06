import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  check,
  integer,
  foreignKey,
  index,
  pgPolicy,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import { appSchema, maintenanceBypassArm } from '@/infrastructure/database/pg-schemas.js';
import { sqlLiteralList } from '@/infrastructure/database/utils/sql-literal.util.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import {
  CHANNEL_CONNECTION_CHECK_REASONS,
  CHANNEL_CONNECTION_CHECK_RESULTS,
  type ChannelConnectionCheckReason,
  type ChannelConnectionCheckResult,
} from './channel-connection-check.constants.js';
import { channel_connections } from './channel-connection.schema.js';

/**
 * `app.channel_connection_checks` — one token check a Meta callback asked for, worked off at a paced
 * rate (fix-dm-engine-hardening R20, routes-final § 2 CC1, CC4, CCC1; D21, D23; F7): verify before
 * revoke.
 *
 * @remarks
 * - **Writers:** with `META_CALLBACK_VERIFY_ENABLED`, the deauthorize and data-deletion callbacks
 *   insert one `pending` check per matched connection (`deauthorize` · `data_deletion`) — or, when
 *   the signed id matches nothing, one per connected Meta connection (`scheduled`); the paced duty on
 *   the token-check queue sets `valid` · `invalid` · `failed` with `checked_at` (Meta's
 *   `debug_token`), and only `invalid` revokes the connection.
 * - **Keys:** the connection is `(organization_id, channel_connection_id)` `CASCADE`, as is the
 *   organization; one `pending` check per connection (`idx_channel_connection_checks_channel_connection_pending`) — a
 *   repeated callback joins it. No public id: never returned.
 * - **Lifecycle:** kept 90 days (D23) — the hourly clean-up's `idx_channel_connection_checks_requested_at`.
 * - **RLS:** the organization arm, plus the retention arm in `USING` only — the paced duty and the
 *   clean-up read across organizations, every write stays inside its organization (K12).
 */
export const channel_connection_checks = appSchema
  .table(
    'channel_connection_checks',
    {
      id: bigserial('id', { mode: 'number' }).primaryKey(),
      organization_id: bigint('organization_id', { mode: 'number' })
        .notNull()
        .references(() => organizations.id, { onDelete: 'cascade' }),
      channel_connection_id: bigint('channel_connection_id', { mode: 'number' }).notNull(),
      reason: varchar('reason', { length: 20 }).$type<ChannelConnectionCheckReason>().notNull(),
      result: varchar('result', { length: 10 })
        .$type<ChannelConnectionCheckResult>()
        .notNull()
        .default('pending'),
      requested_at: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
      /** Set exactly when the check has its result. */
      checked_at: timestamp('checked_at', { withTimezone: true }),
      /** The tries that ended in a deferral (B-02): Meta busy or down; at the cap the check fails. */
      attempt_count: integer('attempt_count').notNull().default(0),
      /** When the paced duty may try it next (B-02): now for a new check, moved forward on each deferral. */
      next_attempt_at: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => [
      // One pending check per connection: a repeated callback joins it (CC1).
      uniqueIndex('idx_channel_connection_checks_channel_connection_pending')
        .on(table.organization_id, table.channel_connection_id)
        .where(sql`${table.result} = 'pending'`),
      // The paced duty: pending checks, earliest due next try first (CC4, B-02).
      index('idx_channel_connection_checks_next_attempt_pending')
        .on(table.next_attempt_at, table.id)
        .where(sql`${table.result} = 'pending'`),
      // The 90-day clean-up (D23, WC-23).
      index('idx_channel_connection_checks_requested_at').on(table.requested_at),
      // The connection foreign key's cascade.
      index('idx_channel_connection_checks_channel_connection').on(
        table.organization_id,
        table.channel_connection_id,
      ),
      foreignKey({
        name: 'channel_connection_checks_channel_connection_fk',
        columns: [table.organization_id, table.channel_connection_id],
        foreignColumns: [channel_connections.organization_id, channel_connections.id],
      }).onDelete('cascade'),
      check(
        'chk_channel_connection_checks_reason',
        sql`${table.reason} IN (${sqlLiteralList(CHANNEL_CONNECTION_CHECK_REASONS)})`,
      ),
      check(
        'chk_channel_connection_checks_result',
        sql`${table.result} IN (${sqlLiteralList(CHANNEL_CONNECTION_CHECK_RESULTS)})`,
      ),
      check(
        'chk_channel_connection_checks_checked',
        sql`(${table.result} = 'pending') = (${table.checked_at} IS NULL)`,
      ),
      check('chk_channel_connection_checks_attempt_count', sql`${table.attempt_count} >= 0`),
      check(
        'chk_channel_connection_checks_checked_after',
        sql`${table.checked_at} IS NULL OR ${table.checked_at} >= ${table.requested_at}`,
      ),
      pgPolicy('channel_connection_checks_tenant_isolation', {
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

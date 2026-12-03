import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  check,
  foreignKey,
  index,
  jsonb,
  pgPolicy,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import { appSchema, maintenanceBypassArm } from '@/infrastructure/database/pg-schemas.js';
import { sqlLiteral, sqlLiteralList } from '@/infrastructure/database/utils/sql-literal.util.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { automations } from '@/domains/app/sub-domains/automation/automation.schema.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { channel_connections } from '@/domains/app/sub-domains/channel-connection/channel-connection.schema.js';
import {
  HEALTH_PROBLEM_KIND_SUBJECTS,
  HEALTH_PROBLEM_KINDS,
  HEALTH_PROBLEM_SUBJECTS,
  type HealthProblemSubject,
} from './health-problem.constants.js';

/** The kinds of one subject (HP2). */
function kindsOf(subject: HealthProblemSubject): string[] {
  return HEALTH_PROBLEM_KINDS.filter((kind) => HEALTH_PROBLEM_KIND_SUBJECTS[kind] === subject);
}

/**
 * `app.health_problems` — one problem episode (feat-automation-health routes-final § 2, HP1–HP11):
 * an automation's failing or stopped delivery, an account's refused insights, silent webhooks or
 * broken connection, a connection's ending or ended token or missing permission.
 *
 * @remarks
 * - **One open episode per subject and kind:** the partial unique
 *   `idx_health_problems_open_once` (NULLS NOT DISTINCT in the migration, `WHERE resolved_at IS
 *   NULL`); a fixed problem that returns is a new row (HP6).
 * - **Writers:** the health evaluation only — it opens, refreshes `last_seen_at` / `detail` and
 *   resolves (HP3); the alert stamps `notified_at` or `notified_by_existing_notice` (HP6).
 * - **Keys:** the automation, the account and the connection, each `(organization_id, …)`
 *   CASCADE — a deleted subject takes its episodes with it (HP11); the organization CASCADE.
 * - **Retention:** resolved episodes are deleted 90 days after `resolved_at` by the daily clean-up.
 * - **RLS:** the organization policy plus the retention sweep arm in `USING` only.
 * - **No personal data** in `detail`: counts, Meta codes, permission names (K2).
 */
export const health_problems = appSchema
  .table(
    'health_problems',
    {
      id: bigserial('id', { mode: 'number' }).primaryKey(),
      public_id: varchar('public_id', { length: 28 }).notNull(),
      organization_id: bigint('organization_id', { mode: 'number' })
        .notNull()
        .references(() => organizations.id, { onDelete: 'cascade' }),
      /** One of {@link HEALTH_PROBLEM_SUBJECTS}. */
      subject: varchar('subject', { length: 24 }).notNull(),
      /** One of {@link HEALTH_PROBLEM_KINDS}, of its subject. */
      kind: varchar('kind', { length: 32 }).notNull(),
      /** Set exactly for an automation's problem. */
      automation_id: bigint('automation_id', { mode: 'number' }),
      /** Set for an automation's and an account's problem (the account concerned). */
      channel_account_id: bigint('channel_account_id', { mode: 'number' }),
      /** Set exactly for a connection's problem. */
      channel_connection_id: bigint('channel_connection_id', { mode: 'number' }),
      /** Counts, Meta codes, permission names — never personal data (K2). */
      detail: jsonb('detail').$type<Record<string, unknown>>().notNull().default({}),
      opened_at: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
      last_seen_at: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
      resolved_at: timestamp('resolved_at', { withTimezone: true }),
      /** When the team was told of this episode (HP6). */
      notified_at: timestamp('notified_at', { withTimezone: true }),
      /** A check's own notice already told the team (HP6) — no second notice. */
      notified_by_existing_notice: boolean('notified_by_existing_notice').notNull().default(false),
      created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
      updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => [
      uniqueIndex('idx_health_problems_public_id').on(table.public_id),
      // One open episode per subject and kind (NULLS NOT DISTINCT in the migration).
      uniqueIndex('idx_health_problems_open_once')
        .on(
          table.organization_id,
          table.kind,
          table.automation_id,
          table.channel_account_id,
          table.channel_connection_id,
        )
        .where(sql`${table.resolved_at} IS NULL`),
      // Route 3's list, newest first.
      index('idx_health_problems_organization_opened').on(
        table.organization_id,
        table.opened_at.desc(),
        table.id,
      ),
      // An automation's problems (route 4) and its key's CASCADE — automation rows only
      // (fix-automation-leftovers L-D12).
      index('idx_health_problems_automation')
        .on(table.organization_id, table.automation_id)
        .where(sql`${table.automation_id} IS NOT NULL`),
      // The account's and the connection's keys' CASCADE (and route 7's read).
      index('idx_health_problems_channel_account')
        .on(table.organization_id, table.channel_account_id)
        .where(sql`${table.channel_account_id} IS NOT NULL`),
      index('idx_health_problems_channel_connection')
        .on(table.organization_id, table.channel_connection_id)
        .where(sql`${table.channel_connection_id} IS NOT NULL`),
      // The daily clean-up of resolved episodes.
      index('idx_health_problems_resolved')
        .on(table.resolved_at)
        .where(sql`${table.resolved_at} IS NOT NULL`),
      foreignKey({
        name: 'health_problems_automation_fk',
        columns: [table.organization_id, table.automation_id],
        foreignColumns: [automations.organization_id, automations.id],
      }).onDelete('cascade'),
      foreignKey({
        name: 'health_problems_channel_account_fk',
        columns: [table.organization_id, table.channel_account_id],
        foreignColumns: [channel_accounts.organization_id, channel_accounts.id],
      }).onDelete('cascade'),
      foreignKey({
        name: 'health_problems_channel_connection_fk',
        columns: [table.organization_id, table.channel_connection_id],
        foreignColumns: [channel_connections.organization_id, channel_connections.id],
      }).onDelete('cascade'),
      check(
        'chk_health_problems_subject',
        sql`${table.subject} IN (${sqlLiteralList(HEALTH_PROBLEM_SUBJECTS)})`,
      ),
      check(
        'chk_health_problems_kind_subject',
        sql.join(
          HEALTH_PROBLEM_SUBJECTS.map(
            (subject) =>
              sql`(${table.subject} = ${sqlLiteral(subject)} AND ${table.kind} IN (${sqlLiteralList(kindsOf(subject))}))`,
          ),
          sql` OR `,
        ),
      ),
      check(
        'chk_health_problems_subject_keys',
        sql`(${table.automation_id} IS NOT NULL) = (${table.subject} = 'automation')
          AND (${table.channel_connection_id} IS NOT NULL) = (${table.subject} = 'channel_connection')
          AND (${table.channel_account_id} IS NOT NULL) = (${table.subject} <> 'channel_connection')`,
      ),
      check(
        'chk_health_problems_times',
        sql`${table.last_seen_at} >= ${table.opened_at}
          AND (${table.resolved_at} IS NULL OR ${table.resolved_at} >= ${table.opened_at})`,
      ),
      pgPolicy('health_problems_tenant_isolation', {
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

import { type SQL, sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgPolicy,
  primaryKey,
  smallint,
  timestamp,
  varchar,
} from 'drizzle-orm/pg-core';
import { appSchema, maintenanceBypassArm } from '@/infrastructure/database/pg-schemas.js';
import { sqlLiteral, sqlLiteralList } from '@/infrastructure/database/utils/sql-literal.util.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { automations } from '@/domains/app/sub-domains/automation/automation.schema.js';
import {
  AUTOMATION_OUTCOME_REASONS,
  AUTOMATION_OUTCOME_SLOTS,
  AUTOMATION_OUTCOMES,
  type AutomationOutcome,
} from './automation-outcome.constants.js';

/**
 * The reason CHECK's body (AO2): `''` exactly for an outcome that takes no reason, otherwise one of
 * that outcome's list ({@link AUTOMATION_OUTCOME_REASONS}). Outcomes sharing one list share one arm.
 */
export function automationOutcomeReasonCheck({
  outcomeColumn,
  reasonColumn,
}: {
  outcomeColumn: SQL;
  reasonColumn: SQL;
}): SQL {
  const groups = new Map<readonly string[], AutomationOutcome[]>();
  for (const outcome of AUTOMATION_OUTCOMES) {
    const reasons = AUTOMATION_OUTCOME_REASONS[outcome];
    groups.set(reasons, [...(groups.get(reasons) ?? []), outcome]);
  }
  const arms = [...groups.entries()].map(([reasons, outcomes]) =>
    reasons.length === 0
      ? sql`(${outcomeColumn} IN (${sqlLiteralList(outcomes)}) AND ${reasonColumn} = '')`
      : sql`(${outcomeColumn} IN (${sqlLiteralList(outcomes)}) AND ${reasonColumn} IN (${sqlLiteralList(reasons)}))`,
  );
  return sql.join(arms, sql` OR `);
}

/**
 * `app.automation_outcome_day_counts` — every automation outcome, by reason, per account and day of
 * its organization's time zone (feat-automation-health routes-final § 1, AO1–AO5): the funnel's
 * numbers, kept 13 months.
 *
 * @remarks
 * - **One row per account × automation × day × outcome × reason × slot** — the primary key, the
 *   upsert's target. `slot` is the contact's id mod {@link AUTOMATION_OUTCOME_SLOTS}; every read
 *   sums the slots (AO5).
 * - **Writers:** only the analytics day-count seam, in each source commit (AO3, K1); the one-time
 *   fill rebuilds past days (AO8). Nothing else changes a row.
 * - **Split by month** of `day_date`, kept 13 months (`INSTAGRAM_INSIGHTS_KEEP_DAYS`): the shared
 *   partition upkeep makes and drops the parts.
 * - **Keys:** the organization, the account `(organization_id, channel_account_id)` and the
 *   automation `(organization_id, automation_id)` all CASCADE — the deleted-automation purge removes
 *   its counts with it.
 * - **RLS:** the organization policy plus the retention sweep arm in `USING` only (K4).
 */
export const automation_outcome_day_counts = appSchema
  .table(
    'automation_outcome_day_counts',
    {
      organization_id: bigint('organization_id', { mode: 'number' })
        .notNull()
        .references(() => organizations.id, { onDelete: 'cascade' }),
      channel_account_id: bigint('channel_account_id', { mode: 'number' }).notNull(),
      automation_id: bigint('automation_id', { mode: 'number' }).notNull(),
      /** The day in `tenancy.organizations.timezone` when the outcome was counted. */
      day_date: date('day_date', { mode: 'string' }).notNull(),
      /** One of {@link AUTOMATION_OUTCOMES}. */
      outcome: varchar('outcome', { length: 16 }).notNull(),
      /** One of the outcome's reasons, or `''` (AO2). */
      reason: varchar('reason', { length: 48 }).notNull().default(''),
      /** The contact's id mod {@link AUTOMATION_OUTCOME_SLOTS}. */
      slot: smallint('slot').notNull(),
      count: integer('count').notNull().default(0),
      created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
      updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => [
      primaryKey({
        name: 'automation_outcome_day_counts_pkey',
        columns: [
          table.organization_id,
          table.channel_account_id,
          table.automation_id,
          table.day_date,
          table.outcome,
          table.reason,
          table.slot,
        ],
      }),
      foreignKey({
        name: 'automation_outcome_day_counts_channel_account_fk',
        columns: [table.organization_id, table.channel_account_id],
        foreignColumns: [channel_accounts.organization_id, channel_accounts.id],
      }).onDelete('cascade'),
      foreignKey({
        name: 'automation_outcome_day_counts_automation_fk',
        columns: [table.organization_id, table.automation_id],
        foreignColumns: [automations.organization_id, automations.id],
      }).onDelete('cascade'),
      // The funnel's read: one automation's days.
      index('idx_automation_outcome_day_counts_automation').on(
        table.organization_id,
        table.automation_id,
        table.day_date,
      ),
      check(
        'chk_automation_outcome_day_counts_outcome',
        sql`${table.outcome} IN (${sqlLiteralList(AUTOMATION_OUTCOMES)})`,
      ),
      check(
        'chk_automation_outcome_day_counts_reason',
        automationOutcomeReasonCheck({
          outcomeColumn: sql`${table.outcome}`,
          reasonColumn: sql`${table.reason}`,
        }),
      ),
      check(
        'chk_automation_outcome_day_counts_slot',
        sql`${table.slot} >= 0 AND ${table.slot} < ${sqlLiteral(AUTOMATION_OUTCOME_SLOTS)}`,
      ),
      check('chk_automation_outcome_day_counts_count', sql`${table.count} >= 0`),
      pgPolicy('automation_outcome_day_counts_tenant_isolation', {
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

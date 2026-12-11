import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  varchar,
  boolean,
  integer,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
  check,
  pgPolicy,
} from 'drizzle-orm/pg-core';
import { billingSchema, maintenanceBypassArm } from '@/infrastructure/database/pg-schemas.js';
import { users } from '@/domains/user/user.schema.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { plans } from '@/domains/billing/sub-domains/plan/plan.schema.js';

/**
 * Drizzle table for `billing.subscriptions` — one row per organization with the
 * current billing state (status, period, Stripe identifiers, last-event
 * watermark). RLS policy `subscriptions_tenant_isolation` restricts access to
 * the organization GUC unless the global retention cleanup flag is set.
 */
export const subscriptions = billingSchema
  .table(
    'subscriptions',
    {
      id: bigserial('id', { mode: 'number' }).primaryKey(),
      public_id: varchar('public_id', { length: 28 }).notNull(),
      organization_id: bigint('organization_id', { mode: 'number' })
        .notNull()
        .references(() => organizations.id, { onDelete: 'cascade' }),
      plan_id: bigint('plan_id', { mode: 'number' })
        .notNull()
        .references(() => plans.id, { onDelete: 'restrict' }),
      provider: varchar('provider', { length: 50 }),
      provider_subscription_id: varchar('provider_subscription_id', { length: 255 }),
      provider_customer_id: varchar('provider_customer_id', { length: 255 }),
      billing_cycle: varchar('billing_cycle', { length: 20 }).notNull(),
      // REQ-4's billed seat quantity. No code reads or writes it since change-flowdm-no-limits
      // (SB3, SW2 — no seats, Stripe bills one); the column and its check go in release 2 (D12).
      seats: integer('seats'),
      status: varchar('status', { length: 20 }).notNull().default('TRIALING'),
      current_period_start: timestamp('current_period_start', { withTimezone: true }).notNull(),
      current_period_end: timestamp('current_period_end', { withTimezone: true }).notNull(),
      trial_end: timestamp('trial_end', { withTimezone: true }),
      cancel_at_period_end: boolean('cancel_at_period_end').notNull().default(false),
      canceled_at: timestamp('canceled_at', { withTimezone: true }),
      // feat-instagram-dm-sending BL5 / BLQ1 (P77): a move down waits for the period end — the plan it
      // moves to and when (mirrors of the Stripe subscription schedule), and the owner's pick of the
      // channel accounts kept active after it (`cha_…` public ids, BL6).
      scheduled_plan_id: bigint('scheduled_plan_id', { mode: 'number' }).references(
        () => plans.id,
        { onDelete: 'restrict' },
      ),
      scheduled_change_at: timestamp('scheduled_change_at', { withTimezone: true }),
      // change-billing-and-team D7, D10: the interval a scheduled change moves to (a yearly → monthly
      // move waits for the end of the paid year) — set only with `scheduled_plan_id`, cleared with it.
      scheduled_billing_cycle: varchar('scheduled_billing_cycle', { length: 20 }),
      downgrade_keep: jsonb('downgrade_keep').$type<string[]>(),
      last_stripe_event_created_at: timestamp('last_stripe_event_created_at', {
        withTimezone: true,
      }),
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
      // Attribution FK indexes (partial on IS NOT NULL) from migration 20260623000000 — declared so
      // the schema lists every index the database has (pinned by index-hygiene.integration.test.ts).
      index('idx_subscriptions_created_by_user_id')
        .on(table.created_by_user_id)
        .where(sql`${table.created_by_user_id} IS NOT NULL`),
      index('idx_subscriptions_updated_by_user_id')
        .on(table.updated_by_user_id)
        .where(sql`${table.updated_by_user_id} IS NOT NULL`),
      uniqueIndex('idx_subscriptions_public_id').on(table.public_id),
      // Partial unique index: an organization may hold at most one non-terminal
      // subscription. CANCELED and INCOMPLETE_EXPIRED rows are excluded so
      // re-subscription after cancel OR after an abandoned-checkout expiry does
      // not collide (Issue #10 + audit-#1). Predicate kept in lockstep with
      // `INACTIVE_SUBSCRIPTION_STATUSES` and the service `TERMINAL_STATUSES` set.
      uniqueIndex('idx_subscriptions_org')
        .on(table.organization_id)
        .where(sql`${table.status} NOT IN ('CANCELED', 'INCOMPLETE_EXPIRED')`),
      index('idx_subscriptions_org_status').on(table.organization_id, table.status),
      index('idx_subscriptions_plan').on(table.plan_id),
      // feat-instagram-dm-sending § 8.B.3. `idx_subscriptions_org_trialled` served "the organization
      // had a trial" (BL7); nothing reads it since change-flowdm-no-limits (no new trial), and it
      // goes in release 2 (D17). The others: the plan-state check's trial notices and grace sweep
      // (WC-59), and the scheduled plan's foreign key.
      index('idx_subscriptions_org_trialled')
        .on(table.organization_id)
        .where(sql`${table.trial_end} IS NOT NULL`),
      index('idx_subscriptions_trialing_trial_end')
        .on(table.trial_end)
        .where(sql`${table.status} = 'TRIALING'`),
      index('idx_subscriptions_dunning_period_end')
        .on(table.current_period_end)
        .where(sql`${table.status} IN ('PAST_DUE', 'UNPAID')`),
      index('idx_subscriptions_scheduled_plan')
        .on(table.scheduled_plan_id)
        .where(sql`${table.scheduled_plan_id} IS NOT NULL`),
      // audit-#10: UNIQUE so two local rows can never point at one Stripe
      // subscription id (the resolver previously masked dups with LIMIT 1).
      uniqueIndex('idx_subscriptions_provider_subscription_id_unique')
        .on(table.provider_subscription_id)
        .where(sql`${table.provider_subscription_id} IS NOT NULL`),
      check(
        'chk_subs_status',
        sql`${table.status} IN ('TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELED', 'PAUSED', 'UNPAID', 'INCOMPLETE', 'INCOMPLETE_EXPIRED')`,
      ),
      check('chk_subs_cycle', sql`${table.billing_cycle} IN ('MONTHLY', 'YEARLY')`),
      // REQ-4: a stored seat count is non-negative. Unread since change-flowdm-no-limits; goes in release 2.
      check('chk_subs_seats', sql`${table.seats} IS NULL OR ${table.seats} >= 0`),
      check('chk_subs_period', sql`${table.current_period_end} > ${table.current_period_start}`),
      check('chk_subs_updated', sql`${table.updated_at} >= ${table.created_at}`),
      check(
        'chk_subs_scheduled_change',
        sql`(${table.scheduled_plan_id} IS NULL) = (${table.scheduled_change_at} IS NULL)`,
      ),
      // change-billing-and-team D10: a scheduled interval only beside a scheduled plan. The
      // migration's expand-phase trigger clears it when the previous release clears the plan alone.
      check(
        'chk_subs_scheduled_billing_cycle',
        sql`${table.scheduled_billing_cycle} IS NULL OR (${table.scheduled_plan_id} IS NOT NULL AND ${table.scheduled_billing_cycle} IN ('MONTHLY', 'YEARLY'))`,
      ),
      check(
        'chk_subs_downgrade_keep',
        sql`${table.downgrade_keep} IS NULL OR (${table.scheduled_plan_id} IS NOT NULL AND jsonb_typeof(${table.downgrade_keep}) = 'array' AND jsonb_array_length(${table.downgrade_keep}) <= 10)`,
      ),
      // audit #41: the USING arm keeps the retention-cleanup bypass so the
      // global retention worker can SELECT/DELETE organization rows it must purge, but
      // the explicit WITH CHECK omits it. Without an explicit WITH CHECK,
      // Postgres reuses USING for the write-side check, which would let any
      // context with `app.global_retention_cleanup='true'` INSERT/UPDATE a
      // subscription row under an arbitrary `organization_id`. Pinning WITH
      // CHECK to the current-organization GUC forces every write to land in the active
      // tenant (HTTP request context or the Stripe-webhook
      // `withAppDatabaseContext`), closing the cross-tenant write hole. No
      // legitimate writer ever inserts/updates subscriptions under the
      // retention GUC, so dropping the bypass on the write side is safe.
      pgPolicy('subscriptions_tenant_isolation', {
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

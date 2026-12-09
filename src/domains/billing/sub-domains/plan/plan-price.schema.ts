import { type SQL, sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  check,
  decimal,
  index,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import { billingSchema } from '@/infrastructure/database/pg-schemas.js';
import { sqlLiteralList } from '@/infrastructure/database/utils/sql-literal.util.js';
import { plans } from './plan.schema.js';
import {
  PLAN_PRICE_BILLING_CYCLES,
  PLAN_PRICE_CURRENCIES,
  type PlanPriceBillingCycle,
  type PlanPriceCurrency,
} from './plan.constants.js';

/**
 * `billing.plan_prices` — one price of one plan in one currency for one billing interval, with the
 * payment provider's price for it (change-billing-and-team routes-final § 1, D1).
 *
 * @remarks
 * - **Keys:** one ACTIVE price per plan × currency × interval
 *   (`idx_plan_prices_plan_currency_billing_cycle`, partial on `is_active`): a price change switches
 *   the old row off and adds the new one, and the old row keeps its provider price so the webhook
 *   still maps a subscription billed on it (pre-merge review RV-8). `idx_plan_prices_plan_id` serves
 *   the plan key's RESTRICT check; the provider price is unique when set
 *   (`idx_plan_prices_stripe_price_id`).
 * - **Amount:** the whole interval's price in the currency's major unit — a yearly row holds the
 *   whole year, as `plans.price_yearly` did. Never negative.
 * - **Rows:** Creator and Studio × INR / USD × monthly / yearly; a switched-off plan keeps its USD
 *   rows only; Free has none — a plan with no positive price is Free (`isPaidPlan`).
 * - **Writers:** the migration that made the table, the plan reference seed, and the sandbox
 *   provider catalog sync (`stripe_price_id`). No route writes it.
 * - **RLS:** global reference data like `billing.plans` — enabled and forced, role-gated by the
 *   `plan_prices_deny_all` (TO PUBLIC, USING false) and `plan_prices_app_access` (TO the two runtime
 *   roles) policies, declared in the migration only.
 */
export const plan_prices = billingSchema
  .table(
    'plan_prices',
    {
      id: bigserial('id', { mode: 'number' }).primaryKey(),
      public_id: varchar('public_id', { length: 28 }).notNull(),
      plan_id: bigint('plan_id', { mode: 'number' })
        .notNull()
        .references(() => plans.id, { onDelete: 'restrict' }),
      currency: varchar('currency', { length: 3 }).$type<PlanPriceCurrency>().notNull(),
      billing_cycle: varchar('billing_cycle', { length: 20 })
        .$type<PlanPriceBillingCycle>()
        .notNull(),
      amount: decimal('amount', { precision: 10, scale: 2 }).notNull(),
      stripe_price_id: varchar('stripe_price_id', { length: 255 }),
      is_active: boolean('is_active').notNull().default(true),
      created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
      updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => [
      uniqueIndex('idx_plan_prices_public_id').on(table.public_id),
      // One ACTIVE price per plan × currency × interval: a price change adds a row and switches the
      // old one off, which keeps its provider price for the webhook's lookup (review RV-8).
      uniqueIndex('idx_plan_prices_plan_currency_billing_cycle')
        .on(table.plan_id, table.currency, table.billing_cycle)
        .where(sql`${table.is_active}`),
      // The foreign key to plans (the plan-delete check): the unique index covers active rows only.
      index('idx_plan_prices_plan_id').on(table.plan_id),
      // The Stripe webhook's price → plan lookup; a provider price names one row at most.
      uniqueIndex('idx_plan_prices_stripe_price_id')
        .on(table.stripe_price_id)
        .where(sql`${table.stripe_price_id} IS NOT NULL`),
      check(
        'chk_plan_prices_currency',
        sql`${table.currency} IN (${sqlLiteralList(PLAN_PRICE_CURRENCIES)})`,
      ),
      check(
        'chk_plan_prices_billing_cycle',
        sql`${table.billing_cycle} IN (${sqlLiteralList(PLAN_PRICE_BILLING_CYCLES)})`,
      ),
      check('chk_plan_prices_amount', sql`${table.amount} >= 0`),
      check('chk_plan_prices_updated', sql`${table.updated_at} >= ${table.created_at}`),
    ],
  )
  .enableRLS();

/** A stored `billing.plan_prices` row. */
export type PlanPriceRecord = typeof plan_prices.$inferSelect;

/**
 * SQL condition: the plan `planId` names has a price above zero — the SQL form of `isPaidPlan`.
 *
 * @remarks
 * - **Algorithm:** `EXISTS` over the plan's price rows (every currency, interval and active state)
 *   with `amount > 0`; probes `idx_plan_prices_plan_currency_billing_cycle` by its leading column.
 * - **Notes:** the one SQL definition of "paid plan" — the Free plan read
 *   (`PlanRepository.findFreePlan`) and the plan entitlement's Free plan
 *   (`SubscriptionRepository.findPlanAccessSubject`) negate it, so they agree with `isPaidPlan`.
 */
export function planHasPaidPrice(planId: AnyPgColumn): SQL {
  return sql`EXISTS (
    SELECT 1 FROM ${plan_prices}
    WHERE ${plan_prices.plan_id} = ${planId} AND ${plan_prices.amount} > 0
  )`;
}

/**
 * SQL value: the plan's active amount in `currency` for `billingCycle`, or `0` when it has none —
 * the "cheapest first" order of the plan catalog.
 *
 * @remarks
 * - **Algorithm:** a scalar subquery on the unique (plan, currency, interval) key, `COALESCE`d to 0
 *   so Free (no rows) sorts first.
 * - **Notes:** the plan list (`PlanRepository.findAllActive`) and the bulk subscription seed order by
 *   the default currency's monthly amount, as they ordered by `plans.price_monthly` before.
 */
export function planPriceAmountOrZero({
  planId,
  currency,
  billingCycle,
}: {
  planId: AnyPgColumn;
  currency: PlanPriceCurrency;
  billingCycle: PlanPriceBillingCycle;
}): SQL {
  return sql`COALESCE((
    SELECT ${plan_prices.amount} FROM ${plan_prices}
    WHERE ${plan_prices.plan_id} = ${planId}
      AND ${plan_prices.currency} = ${currency}
      AND ${plan_prices.billing_cycle} = ${billingCycle}
      AND ${plan_prices.is_active}
  ), 0)`;
}

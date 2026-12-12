-- migration-safety: allow drop_index_without_concurrently reason="billing.plan_prices is reference data of a few rows, not yet released; the lock lasts milliseconds"
-- migration-safety: allow create_index_without_concurrently reason="billing.plan_prices is reference data of a few rows, not yet released; the build lasts milliseconds"
-- Migration: billing_plan_prices_active_price_unique
-- Created: 2026-12-09T17:53:48.000Z
-- Reference: docs/reference/data/migrations.md
--
-- Price history (iteration change-billing-and-team-2026-12-09-uajd, pre-merge review RV-8): one
-- ACTIVE price per plan × currency × interval, not one price ever. A price change then adds a row and
-- switches the old one off; the old row keeps its provider price, so the Stripe webhook still maps a
-- subscription billed on that price to its plan and interval (findByStripePriceId reads every price
-- row of an active plan, offered or not), and a retired price still makes its plan paid (isPaidPlan).
-- The unique index no longer covers every row, so the foreign key to billing.plans gets its own
-- plain index for the plan-delete check (ON DELETE RESTRICT).

DROP INDEX IF EXISTS billing.idx_plan_prices_plan_currency_billing_cycle;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_plan_prices_plan_currency_billing_cycle ON billing.plan_prices (plan_id, currency, billing_cycle) WHERE is_active;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_plan_prices_plan_id ON billing.plan_prices (plan_id);

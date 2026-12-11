-- Migration: billing_subscriptions_scheduled_billing_cycle
-- Created: 2026-12-09T15:10:31.844Z
-- Reference: docs/reference/data/migrations.md
--
-- The interval switch (iteration change-billing-and-team-2026-12-09-uajd, routes-final § 3, D7, D10).
-- A new billing migration — no merged migration is edited.
--
--   billing.subscriptions.scheduled_billing_cycle   MONTHLY or YEARLY, nullable: the interval a
--                                                   scheduled change moves to (a yearly → monthly
--                                                   move waits for the end of the paid year). Set
--                                                   only with scheduled_plan_id, cleared with it
--                                                   (chk_subs_scheduled_billing_cycle).
--
-- No fill: a change scheduled before this release keeps its interval, and the reads fall back to the
-- row's billing_cycle when the column is empty.
--
-- Expand / contract: the previous release clears a scheduled change by writing scheduled_plan_id
-- NULL alone (it does not know the column), so a BEFORE INSERT / UPDATE trigger clears the interval
-- with the plan before the CHECK sees the row. The release after this one, which always clears both,
-- may drop the trigger and the function (contract).

ALTER TABLE billing.subscriptions ADD COLUMN IF NOT EXISTS scheduled_billing_cycle varchar(20);
--> statement-breakpoint
-- The expand-phase clear: a scheduled plan cleared alone takes its interval with it.
CREATE OR REPLACE FUNCTION billing.fn_subscriptions_scheduled_billing_cycle_cleared() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF NEW.scheduled_plan_id IS NULL THEN
    NEW.scheduled_billing_cycle := NULL;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- Not PUBLIC-executable (20261010135529 default privileges); the runtime roles write the table.
REVOKE EXECUTE ON FUNCTION billing.fn_subscriptions_scheduled_billing_cycle_cleared() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION billing.fn_subscriptions_scheduled_billing_cycle_cleared() TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_subscriptions_scheduled_billing_cycle_cleared ON billing.subscriptions;
--> statement-breakpoint
CREATE TRIGGER trg_subscriptions_scheduled_billing_cycle_cleared
BEFORE INSERT OR UPDATE OF scheduled_plan_id, scheduled_billing_cycle ON billing.subscriptions
FOR EACH ROW EXECUTE FUNCTION billing.fn_subscriptions_scheduled_billing_cycle_cleared();
--> statement-breakpoint
ALTER TABLE billing.subscriptions ADD CONSTRAINT chk_subs_scheduled_billing_cycle CHECK (scheduled_billing_cycle IS NULL OR (scheduled_plan_id IS NOT NULL AND scheduled_billing_cycle IN ('MONTHLY', 'YEARLY'))) NOT VALID;
--> statement-breakpoint
ALTER TABLE billing.subscriptions VALIDATE CONSTRAINT chk_subs_scheduled_billing_cycle;

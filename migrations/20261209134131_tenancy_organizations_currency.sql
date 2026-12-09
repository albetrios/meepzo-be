-- Migration: tenancy_organizations_currency
-- Created: 2026-12-09T13:41:31.773Z
-- Reference: docs/reference/data/migrations.md
--
-- The workspace currency (iteration change-billing-and-team-2026-12-09-uajd, routes-final § 2, D3,
-- D4, D5). A new tenancy migration — no merged migration is edited.
--
--   tenancy.organizations.currency   INR or USD (was INR only), default USD. The app sets it once,
--                                    when a team workspace is created, from the country of the
--                                    address it was created from (India → INR, anything else or
--                                    unknown → USD); a personal workspace takes the default. No route
--                                    changes it after (D4).
--
-- Data, in this file — every existing row recomputed once (D5); no subscription is moved or re-priced:
--   1. a workspace with a provider subscription (a billing.subscriptions row with a
--      provider_subscription_id, any status) → USD: what it is billed in today;
--   2. a personal workspace → USD (the creation rule — it is never billed);
--   3. any other → INR when its owner's newest session (auth.sessions, by created_at) was placed in
--      India (place_country IN), else USD.
--
-- Expand / contract: the previous release writes no currency (the column default applies) and reads
-- it as text, so the widened CHECK and the USD default accept everything it writes.
--
-- RLS: the fill writes tenancy.organizations and reads auth.sessions and billing.subscriptions, all
-- FORCE RLS, so each sits between NO FORCE and FORCE ROW LEVEL SECURITY (lint rule
-- force_rls_data_migration_without_owner_bracket), lifted in the order a request reads them (session,
-- organization, subscription). NO FORCE holds ACCESS EXCLUSIVE until commit, so the fill is one
-- statement. Its subqueries are uncorrelated IN lists and every column is unqualified (no
-- alias-dot-column), so the statement names only the three tables.

ALTER TABLE auth.sessions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tenancy.organizations NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE billing.subscriptions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tenancy.organizations DROP CONSTRAINT IF EXISTS chk_organizations_currency;
--> statement-breakpoint
ALTER TABLE tenancy.organizations ALTER COLUMN currency SET DEFAULT 'USD';
--> statement-breakpoint
UPDATE tenancy.organizations
SET currency = CASE
  WHEN id IN (
    SELECT organization_id
    FROM billing.subscriptions
    WHERE provider_subscription_id IS NOT NULL
  ) THEN 'USD'
  WHEN type = 'PERSONAL' THEN 'USD'
  WHEN owner_user_id IN (
    SELECT user_id
    FROM (
      SELECT DISTINCT ON (user_id) user_id, place_country
      FROM auth.sessions
      WHERE user_id IN (SELECT owner_user_id FROM tenancy.organizations WHERE type <> 'PERSONAL')
      ORDER BY user_id, created_at DESC, id DESC
    ) AS newest_sessions
    WHERE place_country = 'IN'
  ) THEN 'INR'
  ELSE 'USD'
END;
--> statement-breakpoint
ALTER TABLE tenancy.organizations ADD CONSTRAINT chk_organizations_currency CHECK (currency IN ('INR', 'USD')) NOT VALID;
--> statement-breakpoint
ALTER TABLE tenancy.organizations VALIDATE CONSTRAINT chk_organizations_currency;
--> statement-breakpoint
ALTER TABLE billing.subscriptions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tenancy.organizations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE auth.sessions FORCE ROW LEVEL SECURITY;

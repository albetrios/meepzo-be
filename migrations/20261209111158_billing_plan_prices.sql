-- migration-safety: allow create_index_without_concurrently reason="new empty table created in this file"
-- Migration: billing_plan_prices
-- Created: 2026-12-09T11:11:58.545Z
-- Reference: docs/reference/data/migrations.md
--
-- Plan prices per currency and interval (iteration change-billing-and-team-2026-12-09-uajd, routes-final
-- § 1, D1, D2). A new billing migration — no merged migration is edited.
--
--   billing.plan_prices   one price of one plan in one currency (INR | USD) for one interval
--                         (MONTHLY | YEARLY): the whole interval's amount (a yearly row holds the whole
--                         year, as the price_yearly column of plans did) and the payment provider's price for it.
--                         Unique per plan × currency × interval; the provider price unique when set.
--
-- Data, in this file:
--   1. Every plan's USD prices and Stripe price ids, copied from its plans columns — one row per interval
--      whose price is above zero (Free gets none; the switched-off Starter, Growth and Pro keep theirs).
--   2. The INR prices of Creator and Studio (D2, AMBER until the owner confirms): Creator 2499.00 a month,
--      23988.00 a year; Studio 6799.00 a month, 64788.00 a year. No provider price yet: an INR
--      subscription is refused until the live catalog has one.
--   The plans columns price_monthly, price_yearly, currency, stripe_price_monthly_id and
--   stripe_price_yearly_id stay stored and are no longer read; their removal is a later release.
--
-- RLS: global reference data like billing.plans — ENABLE + FORCE, plan_prices_deny_all (TO PUBLIC,
-- USING false) and plan_prices_app_access (TO meepzo_be_app, meepzo_be_maintenance), the shape
-- billing.plans has (20260611010200, 20260827020000). The fill reads billing.plans and writes
-- billing.plan_prices, both FORCE RLS, so it sits between NO FORCE and FORCE in this transactional file.
-- The previous release never reads or writes this table.

CREATE TABLE IF NOT EXISTS billing.plan_prices (
  id BIGSERIAL PRIMARY KEY,
  public_id VARCHAR(28) NOT NULL,
  plan_id BIGINT NOT NULL,
  currency VARCHAR(3) NOT NULL,
  billing_cycle VARCHAR(20) NOT NULL,
  amount NUMERIC(10, 2) NOT NULL,
  stripe_price_id VARCHAR(255),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT plan_prices_plan_id_plans_id_fk FOREIGN KEY (plan_id) REFERENCES billing.plans (id) ON DELETE RESTRICT,
  CONSTRAINT chk_plan_prices_currency CHECK (currency IN ('INR', 'USD')),
  CONSTRAINT chk_plan_prices_billing_cycle CHECK (billing_cycle IN ('MONTHLY', 'YEARLY')),
  CONSTRAINT chk_plan_prices_amount CHECK (amount >= 0),
  CONSTRAINT chk_plan_prices_updated CHECK (updated_at >= created_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_plan_prices_public_id ON billing.plan_prices (public_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_plan_prices_plan_currency_billing_cycle ON billing.plan_prices (plan_id, currency, billing_cycle);

CREATE UNIQUE INDEX IF NOT EXISTS idx_plan_prices_stripe_price_id ON billing.plan_prices (stripe_price_id) WHERE stripe_price_id IS NOT NULL;

ALTER TABLE billing.plan_prices OWNER TO meepzo_be_owner;

GRANT SELECT, INSERT, UPDATE, DELETE ON billing.plan_prices TO meepzo_be_app, meepzo_be_maintenance;

GRANT USAGE, SELECT ON SEQUENCE billing.plan_prices_id_seq TO meepzo_be_app, meepzo_be_maintenance;

ALTER TABLE billing.plan_prices ENABLE ROW LEVEL SECURITY;

ALTER TABLE billing.plan_prices FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS plan_prices_deny_all ON billing.plan_prices;
CREATE POLICY plan_prices_deny_all ON billing.plan_prices
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS plan_prices_app_access ON billing.plan_prices;
CREATE POLICY plan_prices_app_access ON billing.plan_prices
  AS PERMISSIVE
  FOR ALL
  TO meepzo_be_app, meepzo_be_maintenance
  USING (true)
  WITH CHECK (true);

ALTER TABLE billing.plans NO FORCE ROW LEVEL SECURITY;

ALTER TABLE billing.plan_prices NO FORCE ROW LEVEL SECURITY;

-- One statement fills every row: each source row draws its own 21-character public id core (the
-- LATERAL subquery names the row's plan_id, so it runs once per row). Columns stay unqualified (no
-- alias-dot-column), so the test selection reads billing.plans and billing.plan_prices as the only
-- tables the statement touches.
INSERT INTO billing.plan_prices (public_id, plan_id, currency, billing_cycle, amount, stripe_price_id, is_active)
SELECT 'pprc_' || core, plan_id, currency, billing_cycle, amount, stripe_price_id, TRUE
FROM (
  SELECT id AS plan_id, currency, 'MONTHLY' AS billing_cycle, price_monthly AS amount, stripe_price_monthly_id AS stripe_price_id
  FROM billing.plans
  WHERE price_monthly > 0
  UNION ALL
  SELECT id, currency, 'YEARLY', price_yearly, stripe_price_yearly_id
  FROM billing.plans
  WHERE price_yearly > 0
  UNION ALL
  SELECT id, 'INR', inr_billing_cycle, inr_amount, NULL
  FROM billing.plans
  JOIN (
    VALUES
      ('Creator', 'MONTHLY', 2499.00),
      ('Creator', 'YEARLY', 23988.00),
      ('Studio', 'MONTHLY', 6799.00),
      ('Studio', 'YEARLY', 64788.00)
  ) AS inr (plan_name, inr_billing_cycle, inr_amount) ON plan_name = name
) AS source
CROSS JOIN LATERAL (
  SELECT string_agg(substr('abcdefghijklmnopqrstuvwxyz0123456789', 1 + floor(random() * 36)::int, 1), '') AS core
  FROM generate_series(1, 21)
  WHERE plan_id IS NOT NULL
) AS generated
ON CONFLICT DO NOTHING;

ALTER TABLE billing.plan_prices FORCE ROW LEVEL SECURITY;

ALTER TABLE billing.plans FORCE ROW LEVEL SECURITY;

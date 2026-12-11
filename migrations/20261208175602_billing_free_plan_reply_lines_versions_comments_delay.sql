-- Migration: billing_free_plan_reply_lines_versions_comments_delay
-- Created: 2026-12-08T17:56:02.000Z
-- Reference: docs/reference/data/migrations.md
--
-- Free turns four more switches on — `multiple_public_reply_lines`, `message_versions`, `past_comments`,
-- `extra_delay` (iteration change-flowdm-no-limits-2026-12-08-rmdc, routes-final § 1 PL1, PL2; decision D18).
-- Only `email_ask`, `phone_ask` and `reply_like_person` stay behind Creator. The catalog rows were written
-- once by 20261124060244_billing_flowdm_plans.sql and the seed inserts with ON CONFLICT DO NOTHING, so the
-- seed constant alone never reaches an existing database: this file sets the four switches in the stored
-- rows, and `FREE_PLAN_FEATURES` in the reference seed says the same.
--
-- The rows changed are Free and the three switched-off rows that carry Free's features (Starter, Growth,
-- Pro — P27, P80); Creator and Studio already have all four on and are not touched. Every other switch,
-- both limit keys (`chk_plans_features` still requires them until release 2) and `included_seats` stay.
-- Forward-only and idempotent: a row that already has all four on is skipped, so a re-run changes nothing
-- (not even `updated_at`). No event is emitted (PL2): turning a switch on stops nothing, and the next plan
-- read sees the new values.
--
-- billing.plans is FORCE RLS, so the update sits between NO FORCE and FORCE in this transactional file.

ALTER TABLE billing.plans NO FORCE ROW LEVEL SECURITY;

UPDATE billing.plans
SET
  features = jsonb_set(
    features,
    '{feature_switches}',
    (features -> 'feature_switches')
      || '{"multiple_public_reply_lines": true, "message_versions": true, "past_comments": true, "extra_delay": true}'::jsonb
  ),
  updated_at = GREATEST(now(), created_at)
WHERE name IN ('Free', 'Starter', 'Growth', 'Pro')
  AND NOT (features -> 'feature_switches')
    @> '{"multiple_public_reply_lines": true, "message_versions": true, "past_comments": true, "extra_delay": true}'::jsonb;

ALTER TABLE billing.plans FORCE ROW LEVEL SECURITY;

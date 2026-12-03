-- Migration: app_instagram_accounts_event_health
-- Created: 2026-12-01T12:00:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-automation-health-2026-12-01-wegr, ROUTE row R3 (routes-final § 3.3, AH3, AH4, AHC2): two facts
-- of an Instagram account's webhooks for the account health read and the health evaluation.
--   app.instagram_accounts.last_event_received_at   + TIMESTAMPTZ — intake's stamp, at most every 5 minutes
--   app.instagram_accounts.webhooks_silent_since    + TIMESTAMPTZ — set by the missed-comment look, emptied by intake
-- Both new, so every existing row reads NULL; no index (read per account by key); RLS unchanged.

ALTER TABLE app.instagram_accounts
  ADD COLUMN IF NOT EXISTS last_event_received_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS webhooks_silent_since TIMESTAMPTZ;

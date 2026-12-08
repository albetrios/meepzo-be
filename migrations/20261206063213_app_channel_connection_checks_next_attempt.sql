-- Migration: app_channel_connection_checks_next_attempt
-- Created: 2026-12-06T06:32:13.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow add_check_without_not_valid reason="the CHECK is on attempt_count, added in the same ALTER TABLE with DEFAULT 0 — every row passes; app.channel_connection_checks is undeployed (feat-instagram-dm-sending, not on main) and holds at most one pending row per connection"
-- migration-safety: allow drop_index_without_concurrently reason="app.channel_connection_checks is undeployed (not on main) and small: one pending check per connection, decided rows cleaned after 90 days"
-- migration-safety: allow create_index_without_concurrently reason="app.channel_connection_checks is undeployed (not on main) and small: one pending check per connection, decided rows cleaned after 90 days"
--
-- fix-callback-check-head-of-line-2026-12-06-dgne, ROUTE row R2 (B-02): a callback check Meta keeps deferring no
-- longer holds the front of the paced duty's queue. Each check counts its tries and carries when it may be tried next;
-- a deferral moves `next_attempt_at` forward (1, 2, 4 … 60 min), and the duty reads the earliest due ones first. A
-- pending check present when this applies gets `next_attempt_at` = now (due at once), `attempt_count` 0.
--
--   app.channel_connection_checks    + attempt_count (CHECK >= 0), + next_attempt_at
--   idx_channel_connection_checks_pending (requested_at, id) WHERE pending
--     → idx_channel_connection_checks_next_attempt_pending (next_attempt_at, id) WHERE pending

ALTER TABLE app.channel_connection_checks
  ADD COLUMN IF NOT EXISTS attempt_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  DROP CONSTRAINT IF EXISTS chk_channel_connection_checks_attempt_count,
  ADD CONSTRAINT chk_channel_connection_checks_attempt_count CHECK (attempt_count >= 0);
--> statement-breakpoint
-- The paced duty: pending checks, earliest due next try first (CC4, B-02).
DROP INDEX IF EXISTS app.idx_channel_connection_checks_pending;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_channel_connection_checks_next_attempt_pending ON app.channel_connection_checks USING btree (next_attempt_at, id) WHERE result = 'pending';

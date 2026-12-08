-- Migration: app_automations_lifecycle
-- Created: 2026-12-08T16:35:13.000Z
-- Reference: docs/reference/data/migrations.md
--
-- change-automation-lifecycle-2026-12-08-qvyl, ROUTE row R1 (routes-final § 1.A.3, AL4, AL5, AL7):
--
--   app.automations.published_at        + TIMESTAMPTZ — when the automation last went live (every
--                                          go-live, resume included); the matcher's newest-wins
--                                          order (AL5); NULL = never live
--   app.automations.state_changed_at    + TIMESTAMPTZ — when go-live or pause last changed the
--                                          status; the 10-second change lock reads it under the
--                                          row lock with the database clock (AL4); NULL = never
--   chk_automations_public_reply_hour_limit   + 0 = no per-automation cap (AL7); added NOT VALID —
--                                          it accepts every row the previous check accepted — and
--                                          validated in 20261208163514 (a SHARE UPDATE EXCLUSIVE
--                                          scan of its own)
--
-- Back-fill (L-D11): every automation that has been live (live or paused, deleted ones too, so a
-- restore keeps its place) takes published_at = created_at — today's oldest-first order becomes a
-- defined newest-first one. app.automations is FORCE RLS, so the write sits between NO FORCE and
-- FORCE ROW LEVEL SECURITY (the owner's own write; every policy stays as built). No trigger stamps
-- updated_at, so an open editor's expected_updated_at is untouched. The previous release never
-- reads or writes the new columns.
--> statement-breakpoint
ALTER TABLE app.automations ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ;
--> statement-breakpoint
ALTER TABLE app.automations ADD COLUMN IF NOT EXISTS state_changed_at TIMESTAMPTZ;
--> statement-breakpoint
ALTER TABLE app.automations NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE app.automations SET published_at = created_at WHERE status IN ('live', 'paused') AND published_at IS NULL;
--> statement-breakpoint
ALTER TABLE app.automations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.automations DROP CONSTRAINT IF EXISTS chk_automations_public_reply_hour_limit;
--> statement-breakpoint
ALTER TABLE app.automations ADD CONSTRAINT chk_automations_public_reply_hour_limit CHECK (public_reply_hour_limit IN (0, 10, 20, 30, 60, 100)) NOT VALID;

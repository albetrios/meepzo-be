-- migration-safety: allow add_check_without_not_valid reason="the widened cancel_reason list accepts every row the previous check accepted, so the re-added CHECK cannot fail; app.broadcasts is small (the broadcast feature is pre-release) and the scan is short"
-- Migration: app_broadcasts_cancel_reason_audience_invalid
-- Created: 2026-12-09T07:08:10.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-audience (routes-final § 2.A BC5, BCC1; AU-A12):
--   app.broadcasts  chk_broadcasts_cancel_reason  + 'audience_invalid': the audience build cancels a
--                                         broadcast whose stored conditions no longer read (an
--                                         unknown field after a rollback) instead of building a
--                                         wider audience; a gone automation keeps 'automation_gone'
-- No row changes; the column is varchar(16) and 'audience_invalid' is 16 characters.

ALTER TABLE app.broadcasts DROP CONSTRAINT IF EXISTS chk_broadcasts_cancel_reason;
--> statement-breakpoint
ALTER TABLE app.broadcasts ADD CONSTRAINT chk_broadcasts_cancel_reason CHECK (cancel_reason IN ('owner', 'plan_feature_off', 'organization_off', 'automation_gone', 'audience_invalid'));

-- migration-safety: allow add_check_without_not_valid reason="app.broadcasts is new and undeployed (feat-instagram-dm-sending, not on main); the widened cancel_reason list accepts every row the previous check accepted"
-- Migration: app_broadcasts_cancel_reason_automation_gone
-- Created: 2026-12-07T12:00:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-broadcast-missing-automation (B-08, P-D3):
--   app.broadcasts  chk_broadcasts_cancel_reason  + 'automation_gone': the audience build, the
--                                         "when her chat opens" match and the matched count
--                                         cancel a broadcast whose conditions name an automation
--                                         that no longer resolves (purged after its deletion),
--                                         instead of reading it as automation 0
-- No row changes; the re-added CHECK scans the table (undeployed, so no lock cost).

ALTER TABLE app.broadcasts DROP CONSTRAINT IF EXISTS chk_broadcasts_cancel_reason;
--> statement-breakpoint
ALTER TABLE app.broadcasts ADD CONSTRAINT chk_broadcasts_cancel_reason CHECK (cancel_reason IN ('owner', 'plan_feature_off', 'organization_off', 'automation_gone'));

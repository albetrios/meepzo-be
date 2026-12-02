-- Migration: app_automation_comment_logs_nothing_matched
-- Created: 2026-12-02T11:00:00.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow alter_column_type reason="overall_status widens varchar(10) to varchar(20) for nothing_matched; a varchar widening needs no table rewrite, but Postgres re-checks the CHECKs on the column, so the type change and the CHECK swap share ONE ALTER TABLE — one scan of each month partition under its lock"
-- migration-safety: allow add_check_without_not_valid reason="a value-list widening (one status added, none removed) and a new automation CHECK that every existing row passes (every row has an automation and a status other than nothing_matched); done in the same single ALTER TABLE as the type change, so the partitions are read once. NOT VALID would only help with a VALIDATE in a later file — not worth a second migration for the comment logs"
--
-- feat-never-silent-2026-12-02-cvwd, ROUTE row R1 (routes-final § 1, TR3, N-D7): a comment no automation
-- matched, on an account that has a live comment automation, is logged as `nothing_matched` so the comment
-- trace can say so (`overall_status` widens to 20 characters for it). It is the one status without an automation: `automation_id` and `automation_name` become
-- nullable, tied to that status by a CHECK.

ALTER TABLE app.automation_comment_logs
  DROP CONSTRAINT IF EXISTS chk_automation_comment_logs_overall_status,
  DROP CONSTRAINT IF EXISTS chk_automation_comment_logs_automation_set,
  ALTER COLUMN overall_status TYPE VARCHAR(20),
  ALTER COLUMN automation_id DROP NOT NULL,
  ALTER COLUMN automation_name DROP NOT NULL,
  ADD CONSTRAINT chk_automation_comment_logs_overall_status CHECK (overall_status IN ('started', 'waiting', 'completed', 'failed', 'cancelled', 'ignored', 'nothing_matched')),
  ADD CONSTRAINT chk_automation_comment_logs_automation_set CHECK ((overall_status = 'nothing_matched') = (automation_id IS NULL) AND (automation_id IS NULL) = (automation_name IS NULL));

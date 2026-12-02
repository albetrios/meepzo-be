-- Migration: app_automation_comment_logs_nothing_matched
-- Created: 2026-12-02T11:00:00.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow alter_column_type reason="overall_status widens varchar(10) to varchar(20) for nothing_matched; a varchar widening is a catalog-only change in Postgres (no table rewrite, no data scan)"
-- migration-safety: allow add_check_without_not_valid reason="app.automation_comment_logs is partitioned (no NOT VALID CHECK); the overall-status CHECK is replaced by a wider one (one value added, none removed) and every existing row has an automation and a status other than nothing_matched, so it satisfies the new automation CHECK. Both CHECKs are added in ONE ALTER TABLE, so Postgres checks every partition in one scan; the file touches this table only"
--
-- feat-never-silent-2026-12-02-cvwd, ROUTE row R1 (routes-final § 1, TR3, N-D7): a comment no automation
-- matched, on an account that has a live comment automation, is logged as `nothing_matched` so the comment
-- trace can say so (`overall_status` widens to 20 characters for it). It is the one status without an automation: `automation_id` and `automation_name` become
-- nullable, tied to that status by a CHECK.

ALTER TABLE app.automation_comment_logs
  ALTER COLUMN overall_status TYPE VARCHAR(20),
  ALTER COLUMN automation_id DROP NOT NULL,
  ALTER COLUMN automation_name DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE app.automation_comment_logs
  DROP CONSTRAINT IF EXISTS chk_automation_comment_logs_overall_status,
  DROP CONSTRAINT IF EXISTS chk_automation_comment_logs_automation_set,
  ADD CONSTRAINT chk_automation_comment_logs_overall_status CHECK (overall_status IN ('started', 'waiting', 'completed', 'failed', 'cancelled', 'ignored', 'nothing_matched')),
  ADD CONSTRAINT chk_automation_comment_logs_automation_set CHECK ((overall_status = 'nothing_matched') = (automation_id IS NULL) AND (automation_id IS NULL) = (automation_name IS NULL));

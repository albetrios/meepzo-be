-- Migration: app_automation_comment_logs_skip_reasons
-- Created: 2026-11-29T21:00:00.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow add_check_without_not_valid reason="app.automation_comment_logs is partitioned (no NOT VALID CHECK); the public-reply skip-reason CHECK is replaced by a wider one (more values, none removed) and the two hide CHECKs are on a new column that is NULL on every existing row, so every row satisfies them. In a file of its own so its ACCESS EXCLUSIVE lock is held for this table's scan only"
--
-- fix-instagram-automation-test-run-2026-11-29-diec, ROUTE row R1 (routes-final § 2 AR3, ARC3 —
-- schema part; the engine writes the hide reason at R9):
--
--   app.automation_comment_logs   chk_..._public_reply_skip_reason   + every reason a waiting public
--                                                                      reply can end `skipped` with
--                                 + hide_skip_reason                 why a hide was skipped; NULL on
--                                                                      existing rows
--                                 chk_..._hide_skip_reason           its allowed values
--                                 chk_..._hide_skipped               a reason only on a `skipped` hide
--
-- The previous release writes only the four old reply reasons and never the new column, and its
-- hides skip with no reason — the hide rule is one-way (reason ⇒ skipped), so it runs unchanged.

ALTER TABLE app.automation_comment_logs
  ADD COLUMN IF NOT EXISTS hide_skip_reason VARCHAR(20);
--> statement-breakpoint
ALTER TABLE app.automation_comment_logs DROP CONSTRAINT IF EXISTS chk_automation_comment_logs_public_reply_skip_reason;
--> statement-breakpoint
ALTER TABLE app.automation_comment_logs
  ADD CONSTRAINT chk_automation_comment_logs_public_reply_skip_reason CHECK (public_reply_skip_reason IN ('duplicate', 'random', 'hour_limit', 'deleted_comment', 'automation_deleted', 'contact_deleted', 'contact_excluded', 'opted_out', 'replaced', 'cancelled_by_owner', 'person_error', 'window_closed', 'plan_limit'));
--> statement-breakpoint
ALTER TABLE app.automation_comment_logs DROP CONSTRAINT IF EXISTS chk_automation_comment_logs_hide_skip_reason;
--> statement-breakpoint
ALTER TABLE app.automation_comment_logs
  ADD CONSTRAINT chk_automation_comment_logs_hide_skip_reason CHECK (hide_skip_reason IN ('duplicate', 'automation_deleted', 'deleted_comment', 'contact_deleted', 'contact_excluded', 'opted_out', 'replaced', 'plan_limit'));
--> statement-breakpoint
ALTER TABLE app.automation_comment_logs DROP CONSTRAINT IF EXISTS chk_automation_comment_logs_hide_skipped;
--> statement-breakpoint
ALTER TABLE app.automation_comment_logs
  ADD CONSTRAINT chk_automation_comment_logs_hide_skipped CHECK (hide_skip_reason IS NULL OR hide_status = 'skipped');

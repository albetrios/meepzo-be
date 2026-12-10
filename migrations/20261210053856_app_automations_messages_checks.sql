-- Migration: app_automations_messages_checks
-- Created: 2026-12-10T05:38:56.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-automation-messages-2026-12-10-dfga, ROUTE row R1 (routes-final § 1.A.3): validates the three checks
-- 20261210053855 re-added NOT VALID — in a file of its own so each validating scan takes only a SHARE UPDATE
-- EXCLUSIVE lock. Every existing row passes: live_comment rows hold any_live after the back-fill, and each
-- changed check accepts every row the previous one accepted.
--> statement-breakpoint
ALTER TABLE app.automations VALIDATE CONSTRAINT chk_automations_target_scope;
--> statement-breakpoint
ALTER TABLE app.automations VALIDATE CONSTRAINT chk_automations_live_target;
--> statement-breakpoint
ALTER TABLE app.automations VALIDATE CONSTRAINT chk_automations_live_next_post;

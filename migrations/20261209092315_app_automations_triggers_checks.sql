-- Migration: app_automations_triggers_checks
-- Created: 2026-12-09T09:23:15.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-automation-triggers-2026-12-09-kgvj, ROUTE row R1 (routes-final § 1.A.3): validates the five
-- checks 20261209092314 added or re-added NOT VALID — in a file of its own so each validating scan
-- takes only a SHARE UPDATE EXCLUSIVE lock. Every existing row passes: the new columns hold their
-- defaults or the back-fill, and each changed check accepts every row the previous one accepted.
--> statement-breakpoint
ALTER TABLE app.automations VALIDATE CONSTRAINT chk_automations_keyword_match;
--> statement-breakpoint
ALTER TABLE app.automations VALIDATE CONSTRAINT chk_automations_active_dates;
--> statement-breakpoint
ALTER TABLE app.automations VALIDATE CONSTRAINT chk_automations_target_scope;
--> statement-breakpoint
ALTER TABLE app.automations VALIDATE CONSTRAINT chk_automations_live_trigger_fields;
--> statement-breakpoint
ALTER TABLE app.automations VALIDATE CONSTRAINT chk_automations_live_target;

-- Migration: app_automations_health_checks
-- Created: 2026-12-01T11:00:01.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-automation-health-2026-12-01-wegr, ROUTE row R2 (routes-final § 2.3, HP5): validates the four
-- health CHECKs 20261201110000 added NOT VALID on app.automations — in a file of its own so the
-- validating scan takes only a SHARE UPDATE EXCLUSIVE lock. Every existing row passes: the columns are
-- new, so all NULL.
--   chk_automations_health_status         healthy · degraded · stopped, or empty
--   chk_automations_health_reason         a problem kind, or empty
--   chk_automations_health_live           empty while the automation is not live
--   chk_automations_health_reason_status  a reason exactly while degraded or stopped

ALTER TABLE app.automations VALIDATE CONSTRAINT chk_automations_health_status;
--> statement-breakpoint
ALTER TABLE app.automations VALIDATE CONSTRAINT chk_automations_health_reason;
--> statement-breakpoint
ALTER TABLE app.automations VALIDATE CONSTRAINT chk_automations_health_live;
--> statement-breakpoint
ALTER TABLE app.automations VALIDATE CONSTRAINT chk_automations_health_reason_status;

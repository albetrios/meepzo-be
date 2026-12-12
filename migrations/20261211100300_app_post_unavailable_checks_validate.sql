-- Migration: app_post_unavailable_checks_validate
-- Created: 2026-12-11T10:03:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-instagram-collabs-and-media-2026-12-11-cvzp, ROUTE row R1: validates the three CHECKs added NOT VALID
-- by 20261211100000 (app.instagram_media), 20261211100100 (app.health_problems) and 20261211100200
-- (app.automations) — in a file of its own, so each validating scan takes only a SHARE UPDATE EXCLUSIVE lock.
-- Every existing row passes: `collaborators` is new (all `[]`) and the kind lists only widen.

ALTER TABLE app.instagram_media VALIDATE CONSTRAINT chk_instagram_media_collaborators;
--> statement-breakpoint
ALTER TABLE app.health_problems VALIDATE CONSTRAINT chk_health_problems_kind_subject;
--> statement-breakpoint
ALTER TABLE app.automations VALIDATE CONSTRAINT chk_automations_health_reason;

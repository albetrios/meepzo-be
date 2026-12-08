-- Migration: app_automations_lifecycle_checks
-- Created: 2026-12-08T16:35:14.000Z
-- Reference: docs/reference/data/migrations.md
--
-- change-automation-lifecycle-2026-12-08-qvyl, ROUTE row R1 (routes-final § 1.A.3, AL7): validates
-- chk_automations_public_reply_hour_limit, which 20261208163513 re-added NOT VALID with 0 allowed —
-- in a file of its own so the validating scan takes only a SHARE UPDATE EXCLUSIVE lock. Every
-- existing row passes: the new list is a superset of the old one.

ALTER TABLE app.automations VALIDATE CONSTRAINT chk_automations_public_reply_hour_limit;

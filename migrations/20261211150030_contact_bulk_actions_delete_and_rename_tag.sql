-- migration-safety: allow add_check_without_not_valid reason="the widened check accepts every row the previous check accepted (delete and rename_tag stay allowed together), so the re-added CHECK cannot fail; app.contact_bulk_actions holds only the last 90 days of bulk actions, so the scan is short"
-- Migration: contact_bulk_actions_delete_and_rename_tag
-- Created: 2026-12-11T15:00:30.163Z
-- Reference: docs/reference/data/migrations.md
--
-- Keeps both bulk-action kinds after the notifications merge: feat-audience added `delete`,
-- and feat-notifications-links-tags-and-inbox added `rename_tag`. The tag migration rewrote
-- chk_contact_bulk_actions_action without `delete`, which the later file restores here.
--
--   app.contact_bulk_actions  chk_contact_bulk_actions_action
--                             action IN add_tag, remove_tag, pause_automations,
--                             resume_automations, rename_tag, delete

ALTER TABLE app.contact_bulk_actions DROP CONSTRAINT IF EXISTS chk_contact_bulk_actions_action;
--> statement-breakpoint
ALTER TABLE app.contact_bulk_actions ADD CONSTRAINT chk_contact_bulk_actions_action CHECK (action IN ('add_tag', 'remove_tag', 'pause_automations', 'resume_automations', 'rename_tag', 'delete'));

-- migration-safety: allow add_check_without_not_valid reason="both widened checks accept every row the previous checks accepted (delete is a new value), so the re-added CHECKs cannot fail; app.contact_bulk_actions holds only the last 90 days of bulk actions, so the scan is short"
-- Migration: app_contact_bulk_actions_delete
-- Created: 2026-12-09T08:44:08.770Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-audience (routes-final § 1.C CB3, CB5, CB7, CBC4; AU-D15, AU-A21):
--   app.contact_bulk_actions  chk_contact_bulk_actions_action  + 'delete': a bulk delete
--                                         (POST /app/contacts/bulk-deletions) is a row of the
--                                         same table, worked by the same job and resume duty
--   app.contact_bulk_actions  chk_contact_bulk_actions_tag     a delete carries no tag, as the
--                                         pause actions do
-- No row changes; the column is varchar(20). The delete's click-time snapshot rides in
-- `selection` (`selectedAt`) — no DDL (chk_contact_bulk_actions_selection checks only that it is
-- an object).

ALTER TABLE app.contact_bulk_actions DROP CONSTRAINT IF EXISTS chk_contact_bulk_actions_action;
--> statement-breakpoint
ALTER TABLE app.contact_bulk_actions ADD CONSTRAINT chk_contact_bulk_actions_action CHECK (action IN ('add_tag', 'remove_tag', 'pause_automations', 'resume_automations', 'delete'));
--> statement-breakpoint
ALTER TABLE app.contact_bulk_actions DROP CONSTRAINT IF EXISTS chk_contact_bulk_actions_tag;
--> statement-breakpoint
ALTER TABLE app.contact_bulk_actions ADD CONSTRAINT chk_contact_bulk_actions_tag CHECK ((tag IS NULL) = (action IN ('pause_automations', 'resume_automations', 'delete')) AND (tag IS NULL OR char_length(tag) BETWEEN 1 AND 50));

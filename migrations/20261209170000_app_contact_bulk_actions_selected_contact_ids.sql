-- migration-safety: allow add_check_without_not_valid reason="the CHECK reads only selected_contact_ids, which this file adds NULL on every row, so it cannot fail; app.contact_bulk_actions holds only the last 90 days of bulk actions, so the scan is short"
-- Migration: app_contact_bulk_actions_selected_contact_ids
-- Created: 2026-12-09T17:00:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-audience (AU-D34, refines AU-A21; routes-final § 1.C CB5, RC-6):
--   app.contact_bulk_actions.selected_contact_ids  + BIGINT[] NULL — a bulk delete's snapshot: the
--                                         internal ids of the live contacts its selection matched
--                                         at the click, ascending, at most 100,000
--                                         (CONTACT_BULK_ACTION_MATCH_MAX_COUNT). Its pieces erase
--                                         these ids only — each still live and of the account —
--                                         and never re-run the filter, so a contact who stops or
--                                         starts matching mid-chain changes nothing, and the chain
--                                         ends at the snapshot's end (never past the cap). NULL
--                                         for the tag and pause actions.
--   app.contact_bulk_actions  chk_contact_bulk_actions_selected_contact_ids
--                                         only a delete holds a snapshot, of at most 100,000 ids
--
-- Expand only. The ADD is metadata only (nullable, no default — no table rewrite, no row change).
-- No fill: a snapshot cannot be rebuilt after the click (re-running the filter now is exactly the
-- widening AU-D34 forbids). A delete row already in flight, or one the previous release writes
-- during the rollout overlap, has no snapshot: the new release's next piece of it ends the row
-- `failed` and erases nobody (logged `app.contact.bulk_action.snapshot_missing`) — fail closed; the
-- owner deletes the rest again. The previous release never writes the column, so the CHECK accepts
-- every row it writes; it reads only what it wrote, so the new column changes nothing for it.

ALTER TABLE app.contact_bulk_actions ADD COLUMN IF NOT EXISTS selected_contact_ids BIGINT[] NULL;
--> statement-breakpoint
ALTER TABLE app.contact_bulk_actions DROP CONSTRAINT IF EXISTS chk_contact_bulk_actions_selected_contact_ids;
--> statement-breakpoint
ALTER TABLE app.contact_bulk_actions
  ADD CONSTRAINT chk_contact_bulk_actions_selected_contact_ids CHECK (
    selected_contact_ids IS NULL
    OR (action = 'delete' AND cardinality(selected_contact_ids) <= 100000)
  );

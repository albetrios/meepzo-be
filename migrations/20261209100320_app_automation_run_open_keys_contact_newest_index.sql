-- migration-transaction: none reason="CREATE INDEX CONCURRENTLY and DROP INDEX CONCURRENTLY cannot run inside a transaction"
-- Migration: app_automation_run_open_keys_contact_newest_index
-- Created: 2026-12-09T10:03:20.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-audience R2 (routes-final § 1.A CT7, CT8; decisions AU-D26):
--   The contact list's `current_automation` reads each contact's newest open run from
--   app.automation_run_open_keys, ordered by automation_run_started_at DESC, automation_run_id DESC.
--   The old (organization_id, contact_id) index found the keys but left a sort for every row of a
--   page. The new index carries the order, so the read is one index probe with no sort, and the
--   `is_in_automation` filter's EXISTS probe uses it too.
--
-- Replaced              ⊂  New
--   app.idx_automation_run_open_keys_contact  ⊂  idx_automation_run_open_keys_contact_started_run
--
-- The old index is an exact leading prefix of the new one (same columns, sort options and
-- collations on organization_id, contact_id), so the new one serves every lookup the old one did:
-- the contact foreign key's ON DELETE action, the run lock order and the contact erase. The
-- index-hygiene test forbids keeping a prefix index beside its covering index.
--
-- Order: build the new index first, then drop the old one, so the table is never without an index
-- that leads with (organization_id, contact_id). CONCURRENTLY so writers are never blocked;
-- IF NOT EXISTS / IF EXISTS so the file is idempotent, which a non-transactional migration must be.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_automation_run_open_keys_contact_started_run
  ON app.automation_run_open_keys USING btree
  (organization_id, contact_id, automation_run_started_at DESC, automation_run_id DESC);
--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS app.idx_automation_run_open_keys_contact;

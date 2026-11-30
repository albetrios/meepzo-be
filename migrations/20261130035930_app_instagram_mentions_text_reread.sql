-- Migration: app_instagram_mentions_text_reread
-- Created: 2026-11-30T03:59:30.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow create_index_without_concurrently reason="app.instagram_mentions is split by month and a partitioned index cannot be built CONCURRENTLY; the build still scans every part, but the parts hold at most 90 days of mentions, small enough that the short write lock is brief"
--
-- change-instagram-ux-polish-2026-11-30-omdr, ROUTE row R3 (routes-final § 3.3, MN4, MN6, WC-4): a
-- mention stored without its text is read again, at most 3 more times.
--
--   app.instagram_mentions.text_reread_count   + SMALLINT NOT NULL DEFAULT 0 — the repair's reads
--                                                 done (0–3; the intake's own read is not counted)
--   app.instagram_mentions.next_text_read_at   + TIMESTAMPTZ — when the next read is due; NULL =
--                                                 none due (read, given up, or the person erased)
--   idx_instagram_mentions_text_reread_due     the repair duty's oldest-due-first listing, keyed
--                                                 (due, id) as its keyset order, local to each month
--                                                 part
--
-- Added on the split parent (the parts take them). The back-fill (MN6) gives the rows stored before
-- this ship without their text the same reads: due now — except a row linked to an erased contact
-- (U-D26: the contact erase cleared her text, so the row is never filled again). It writes one
-- FORCE RLS table and reads another (app.contacts, for the erase), so both sit between NO FORCE
-- and FORCE ROW LEVEL SECURITY (the owner's own read and write; every policy stays as built).
-- The two CHECKs (the count's range, no due read on a read text) follow in
-- 20261130035931_app_instagram_mentions_text_reread_checks.sql, a file of their own (K3). The
-- previous release never reads or writes the new columns.

--> statement-breakpoint
ALTER TABLE app.instagram_mentions ADD COLUMN IF NOT EXISTS text_reread_count SMALLINT NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE app.instagram_mentions ADD COLUMN IF NOT EXISTS next_text_read_at TIMESTAMPTZ;
--> statement-breakpoint
ALTER TABLE app.instagram_mentions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.contacts NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE app.instagram_mentions m
SET next_text_read_at = now()
WHERE NOT m.is_text_read
  AND m.next_text_read_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM app.contacts c
    WHERE c.organization_id = m.organization_id AND c.id = m.contact_id AND c.deleted_at IS NOT NULL
  );
--> statement-breakpoint
ALTER TABLE app.contacts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.instagram_mentions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_instagram_mentions_text_reread_due ON app.instagram_mentions USING btree (next_text_read_at, id) WHERE next_text_read_at IS NOT NULL;

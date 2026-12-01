-- Migration: app_instagram_mentions_text_reread_checks
-- Created: 2026-11-30T03:59:31.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow add_check_without_not_valid reason="app.instagram_mentions is partitioned (no NOT VALID CHECK); both CHECKs are on columns added by 20261130035930 and every existing row satisfies them (the count is 0, the back-fill set a due read only on a row without its text). In a file of its own so its ACCESS EXCLUSIVE lock is held for this table's scan only (K3)"
--
-- change-instagram-ux-polish-2026-11-30-omdr, ROUTE row R3 (routes-final § 3.3, MN4):
--   chk_instagram_mentions_text_reread_count   the repair reads at most 3 times
--   chk_instagram_mentions_text_reread_due     a read text has no due read

--> statement-breakpoint
ALTER TABLE app.instagram_mentions DROP CONSTRAINT IF EXISTS chk_instagram_mentions_text_reread_count;
--> statement-breakpoint
ALTER TABLE app.instagram_mentions
  ADD CONSTRAINT chk_instagram_mentions_text_reread_count CHECK (text_reread_count BETWEEN 0 AND 3);
--> statement-breakpoint
ALTER TABLE app.instagram_mentions DROP CONSTRAINT IF EXISTS chk_instagram_mentions_text_reread_due;
--> statement-breakpoint
ALTER TABLE app.instagram_mentions
  ADD CONSTRAINT chk_instagram_mentions_text_reread_due CHECK (next_text_read_at IS NULL OR NOT is_text_read);

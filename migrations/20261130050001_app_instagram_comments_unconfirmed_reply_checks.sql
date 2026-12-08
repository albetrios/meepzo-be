-- Migration: app_instagram_comments_unconfirmed_reply_checks
-- Created: 2026-11-30T05:00:01.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow add_check_without_not_valid reason="app.instagram_comments is partitioned (no NOT VALID CHECK); the three CHECKs are on columns added by 20261130050000 and every existing row satisfies them (all NULL, the count 0). In a file of its own so its ACCESS EXCLUSIVE lock is held for this table's scan only (K3)"
--
-- change-instagram-ux-polish-2026-11-30-omdr, ROUTE row R4 (routes-final § 4.3, CM1–CM3):
--   chk_instagram_comments_unconfirmed             the reply's text, time and next read together or none
--   chk_instagram_comments_unconfirmed_text        the reply is at most 2,200 characters
--   chk_instagram_comments_reply_check_count       the settle reads at most 3 times

--> statement-breakpoint
ALTER TABLE app.instagram_comments DROP CONSTRAINT IF EXISTS chk_instagram_comments_unconfirmed;
--> statement-breakpoint
ALTER TABLE app.instagram_comments
  ADD CONSTRAINT chk_instagram_comments_unconfirmed CHECK (num_nonnulls(unconfirmed_reply_text, unconfirmed_reply_at, reply_check_at) IN (0, 3));
--> statement-breakpoint
ALTER TABLE app.instagram_comments DROP CONSTRAINT IF EXISTS chk_instagram_comments_unconfirmed_text;
--> statement-breakpoint
ALTER TABLE app.instagram_comments
  ADD CONSTRAINT chk_instagram_comments_unconfirmed_text CHECK (unconfirmed_reply_text IS NULL OR char_length(unconfirmed_reply_text) <= 2200);
--> statement-breakpoint
ALTER TABLE app.instagram_comments DROP CONSTRAINT IF EXISTS chk_instagram_comments_reply_check_count;
--> statement-breakpoint
ALTER TABLE app.instagram_comments
  ADD CONSTRAINT chk_instagram_comments_reply_check_count CHECK (reply_check_count BETWEEN 0 AND 3);

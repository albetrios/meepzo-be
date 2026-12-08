-- Migration: app_instagram_comments_unconfirmed_reply
-- Created: 2026-11-30T05:00:00.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow add_foreign_key_without_not_valid reason="app.instagram_comments is split by month and a partitioned table takes no NOT VALID foreign key; the key is on a column added in this file, so every existing row is NULL and the check reads no user"
-- migration-safety: allow create_index_without_concurrently reason="app.instagram_comments is split by month and a partitioned index cannot be built CONCURRENTLY; each build still scans every part, but the parts hold at most 90 days of comments, small enough that the short write lock is brief"
--
-- change-instagram-ux-polish-2026-11-30-omdr, ROUTE row R4 (routes-final § 4.3, CM1–CM3, WC-5): a
-- public reply Meta may have taken without answering is kept as unconfirmed and settled by up to
-- three reads of the comment's replies.
--
--   app.instagram_comments.unconfirmed_reply_text        + TEXT — the reply Meta may hold (never logged)
--   app.instagram_comments.unconfirmed_reply_at          + TIMESTAMPTZ — when route 176 sent it
--   app.instagram_comments.unconfirmed_reply_by_user_id  + BIGINT → auth.users ON DELETE SET NULL
--   app.instagram_comments.reply_check_count             + SMALLINT NOT NULL DEFAULT 0 — the settle's
--                                                          answered reads (0–3)
--   app.instagram_comments.reply_check_at                + TIMESTAMPTZ — the next settle read; NULL = none
--   instagram_comments_unconfirmed_reply_by_user_fk      the user key (the user purge clears it)
--   idx_instagram_comments_unconfirmed_reply_by_user     the user purge's SET NULL
--   idx_instagram_comments_reply_check_due               the settle duty's oldest-due-first listing,
--                                                          keyed (due, id) as its keyset order
--
-- Added on the split parent (the parts take them). `reply_state` and its checks stay as built:
-- `unconfirmed` is derived from `unconfirmed_reply_at` (CM2). The three CHECKs follow in
-- 20261130050001_app_instagram_comments_unconfirmed_reply_checks.sql, a file of their own (K3). No
-- back-fill: no row holds an unconfirmed reply before this ship. RLS unchanged — the new columns
-- ride the organization policy, and the duty's cross-organization listing uses the retention arm in
-- its USING. The user key is added after both index builds, so the lock it takes on auth.users
-- is held only for the rest of the file. The previous release never reads or writes the new
-- columns.

--> statement-breakpoint
ALTER TABLE app.instagram_comments ADD COLUMN IF NOT EXISTS unconfirmed_reply_text TEXT;
--> statement-breakpoint
ALTER TABLE app.instagram_comments ADD COLUMN IF NOT EXISTS unconfirmed_reply_at TIMESTAMPTZ;
--> statement-breakpoint
ALTER TABLE app.instagram_comments ADD COLUMN IF NOT EXISTS unconfirmed_reply_by_user_id BIGINT;
--> statement-breakpoint
ALTER TABLE app.instagram_comments ADD COLUMN IF NOT EXISTS reply_check_count SMALLINT NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE app.instagram_comments ADD COLUMN IF NOT EXISTS reply_check_at TIMESTAMPTZ;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_instagram_comments_unconfirmed_reply_by_user ON app.instagram_comments USING btree (unconfirmed_reply_by_user_id) WHERE unconfirmed_reply_by_user_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_instagram_comments_reply_check_due ON app.instagram_comments USING btree (reply_check_at, id) WHERE reply_check_at IS NOT NULL;
--> statement-breakpoint
ALTER TABLE app.instagram_comments DROP CONSTRAINT IF EXISTS instagram_comments_unconfirmed_reply_by_user_fk;
--> statement-breakpoint
ALTER TABLE app.instagram_comments
  ADD CONSTRAINT instagram_comments_unconfirmed_reply_by_user_fk FOREIGN KEY (unconfirmed_reply_by_user_id) REFERENCES auth.users (id) ON DELETE SET NULL;

-- migration-safety: allow create_index_without_concurrently reason="app.instagram_accounts is new and undeployed (feat-instagram-dm-sending, not on main); one row per connected Instagram account"
-- Migration: app_instagram_accounts_next_comment_check
-- Created: 2026-11-27T15:00:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-dm-engine-hardening R14 (routes-final § 3 IA1, IAC1; WC-14; F13):
--   app.instagram_accounts + next_comment_check_at  when the missed-comment sweep looks at the
--                                                   account next — the due-date queue's time; NOT
--                                                   NULL, default now() (existing rows are due at
--                                                   once: the stable default is stored once, no
--                                                   table rewrite)
--                          idx_instagram_accounts_next_comment_check  the sweep's due read, oldest
--                                                   due first. Not partial: the connection status
--                                                   lives on app.channel_accounts, which a partial
--                                                   index cannot name (the read joins it).

ALTER TABLE app.instagram_accounts
  ADD COLUMN IF NOT EXISTS next_comment_check_at TIMESTAMPTZ NOT NULL DEFAULT now();
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_instagram_accounts_next_comment_check ON app.instagram_accounts USING btree (next_comment_check_at, id);

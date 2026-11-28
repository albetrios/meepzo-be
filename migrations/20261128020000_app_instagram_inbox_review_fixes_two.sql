-- Migration: app_instagram_inbox_review_fixes_two
-- Created: 2026-11-28T02:00:00.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow create_index_without_concurrently reason="app.instagram_conversation_messages is new and not yet deployed (feat-instagram-inbox); a partitioned table cannot build an index CONCURRENTLY"
--
-- feat-instagram-inbox-2026-11-26-bcar, Close — the pre-merge review's round two (production hardening):
-- the inbox upkeep's late-copy sweep (WC-6) runs every minute across organizations; this partial index
-- serves it (her messages with files, the last day) instead of a walk of the month's part.

CREATE INDEX IF NOT EXISTS idx_instagram_conversation_messages_files_to_copy
  ON app.instagram_conversation_messages USING btree (sent_at, id)
  WHERE sender_type = 'contact' AND attachments <> '[]'::jsonb;

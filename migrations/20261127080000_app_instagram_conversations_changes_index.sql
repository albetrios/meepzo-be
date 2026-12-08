-- Migration: app_instagram_conversations_changes_index
-- Created: 2026-11-27T08:00:00.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow create_index_without_concurrently reason="app.instagram_conversations is new and empty (feat-instagram-inbox R2, not yet deployed)"
--
-- feat-instagram-inbox-2026-11-26-bcar, ROUTE R7 (routes-final.md § 2.A, CV7, CVC5): route 157's
-- poll reads the organization's conversations changed after a cursor, oldest change first —
-- `(updated_at, id) > (cursor)` — so it needs the keyset index on (organization_id, updated_at, id).

CREATE INDEX IF NOT EXISTS idx_instagram_conversations_changes ON app.instagram_conversations USING btree (organization_id, updated_at, id);

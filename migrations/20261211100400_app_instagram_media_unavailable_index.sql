-- migration-transaction: none reason="CREATE INDEX CONCURRENTLY cannot run in a transaction"
-- Migration: app_instagram_media_unavailable_index
-- Created: 2026-12-11T10:04:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-instagram-collabs-and-media-2026-12-11-cvzp, ROUTE row R1 (routes-final § 1.3, § 3 HL2): the health
-- evaluation joins each live automation's targeted post to its "gone" time; only gone posts are indexed, so
-- the index stays a few rows. Built concurrently: app.instagram_media takes writes from the webhook intake.

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_instagram_media_unavailable
  ON app.instagram_media USING btree (organization_id, channel_account_id, instagram_media_id)
  WHERE unavailable_at IS NOT NULL;

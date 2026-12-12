-- Migration: app_instagram_media_collaborators
-- Created: 2026-12-11T10:00:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-instagram-collabs-and-media-2026-12-11-cvzp, ROUTE row R1 (routes-final § 1, IM8, IM9, IMC6): a stored
-- post keeps its collab partners as last read (`collaborators`, a JSON array of at most 5 — Meta's limit) and
-- when a read first got Meta's "does not exist" (`unavailable_at`, cleared by the next good read — the health
-- evaluation's `post_unavailable` fact). Existing rows get `[]` and NULL: a constant default fills them without
-- a rewrite, and the check is added NOT VALID here and validated in 20261211100300, so the validating scan holds only a SHARE UPDATE EXCLUSIVE lock.
-- The partial index on the gone posts is a separate, non-transactional file (20261211100400).
--
--   app.instagram_media   + collaborators JSONB NOT NULL DEFAULT '[]' (+ chk_instagram_media_collaborators)
--                         + unavailable_at TIMESTAMPTZ

ALTER TABLE app.instagram_media
  ADD COLUMN IF NOT EXISTS collaborators JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS unavailable_at TIMESTAMPTZ,
  DROP CONSTRAINT IF EXISTS chk_instagram_media_collaborators,
  ADD CONSTRAINT chk_instagram_media_collaborators CHECK (
    CASE WHEN jsonb_typeof(collaborators) = 'array' THEN jsonb_array_length(collaborators) <= 5 ELSE false END
  ) NOT VALID;

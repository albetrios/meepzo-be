-- migration-safety: allow create_index_without_concurrently reason="app.broadcasts is new and undeployed (feat-instagram-dm-sending, not on main); the resume index is partial over sending broadcasts"
-- migration-safety: allow add_check_without_not_valid reason="app.broadcasts is new and undeployed (feat-instagram-dm-sending, not on main); the widened cancel_reason list accepts every row the previous check accepted"
-- Migration: app_broadcasts_audience_cursor
-- Created: 2026-11-27T14:00:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-dm-engine-hardening R12 (routes-final § 7 BC1, BC5, BCC1–BCC2; WC-11; F5):
--   app.broadcasts  + audience_cursor    the contact the last committed audience piece ended on
--                                         (`con_…`), written with that piece's recipients
--                   + audience_piece_at  when that piece committed — the resume duty re-enqueues a
--                                         `sending` broadcast with no audience_built_at whose last
--                                         piece (or start) is older than 2 minutes
--                   idx_broadcasts_audience_resume  the resume duty's partial index
--                   chk_broadcasts_cancel_reason    + 'organization_off': the duties cancel the
--                                         broadcasts of an organization that is suspended,
--                                         archived or being erased (K12, BC5)
-- Both columns are NULL on existing rows (metadata-only).

ALTER TABLE app.broadcasts
  ADD COLUMN IF NOT EXISTS audience_cursor VARCHAR(28),
  ADD COLUMN IF NOT EXISTS audience_piece_at TIMESTAMPTZ;
--> statement-breakpoint
-- The resume duty (WC-11): sending broadcasts whose audience is still being built.
CREATE INDEX IF NOT EXISTS idx_broadcasts_audience_resume ON app.broadcasts USING btree (id) WHERE status = 'sending' AND audience_built_at IS NULL;
--> statement-breakpoint
ALTER TABLE app.broadcasts DROP CONSTRAINT IF EXISTS chk_broadcasts_cancel_reason;
--> statement-breakpoint
ALTER TABLE app.broadcasts ADD CONSTRAINT chk_broadcasts_cancel_reason CHECK (cancel_reason IN ('owner', 'plan_feature_off', 'organization_off'));

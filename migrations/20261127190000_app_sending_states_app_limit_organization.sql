-- migration-safety: allow add_check_without_not_valid reason="app.sending_states is new and undeployed (feat-instagram-dm-sending, not on main) and holds one row"
-- Migration: app_sending_states_app_limit_organization
-- Created: 2026-11-27T19:00:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-dm-engine-hardening R17 (routes-final § 6 SN9, SNC1; WC-19; F6, K7):
--   app.sending_states + app_limit_organization_id  the organization whose Meta app limit (code 4)
--                                                   was last seen. With FAIR_SENDING_ENABLED a code
--                                                   4 stops only that organization's lanes; a
--                                                   second, different organization within the
--                                                   window starts the all-accounts stop. A plain
--                                                   sighting like app_limit_channel_account_id (no
--                                                   foreign key: the row is tenantless and a
--                                                   deleted organization's id simply never matches)
-- Nullable with no default: metadata-only on the one row.

ALTER TABLE app.sending_states
  ADD COLUMN IF NOT EXISTS app_limit_organization_id BIGINT;
--> statement-breakpoint
ALTER TABLE app.sending_states DROP CONSTRAINT IF EXISTS chk_sending_states_app_limit_organization;
--> statement-breakpoint
ALTER TABLE app.sending_states ADD CONSTRAINT chk_sending_states_app_limit_organization CHECK (app_limit_organization_id IS NULL OR app_limit_seen_at IS NOT NULL);

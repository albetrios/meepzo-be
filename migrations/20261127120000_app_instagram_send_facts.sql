-- migration-safety: allow create_index_without_concurrently reason="app.instagram_unmatched_echoes is created empty in this file; app.instagram_send_attempts is new and undeployed (feat-instagram-dm-sending, not on main) and a partitioned index cannot be built CONCURRENTLY"
-- migration-safety: allow add_check_without_not_valid reason="app.instagram_send_attempts and app.instagram_outgoing_messages are new and undeployed (feat-instagram-dm-sending, not on main), and a partitioned table takes no NOT VALID check"
-- Migration: app_instagram_send_facts
-- Created: 2026-11-27T12:00:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-dm-engine-hardening R7 (routes-final § 6.A.3, SNM1–SNM5, SN8; F1, F3, F9, F15, F16):
--   app.instagram_send_attempts      + call_started_at (the Meta call began — the repair settles by
--                                       facts), provider_message_id (Meta's id, written first in its
--                                       own commit), payload_fingerprint (the duplicate nets 2 and 3);
--                                       the message's attempts index for the fact-based settle
--   app.instagram_outgoing_messages           + connection_failures (the backoff counter; tries stays for
--                                       real attempts)
--   app.instagram_unmatched_echoes   NEW: an echo of our send that matched no message yet, held
--                                       15 minutes (D23) for a later save to claim
-- Every new attempt column is NULL on existing rows; connection_failures' constant default is
-- metadata-only.

ALTER TABLE app.instagram_send_attempts
  ADD COLUMN IF NOT EXISTS call_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS provider_message_id VARCHAR(1024),
  ADD COLUMN IF NOT EXISTS payload_fingerprint VARCHAR(64);
--> statement-breakpoint
ALTER TABLE app.instagram_send_attempts DROP CONSTRAINT IF EXISTS chk_instagram_send_attempts_payload_fingerprint;
--> statement-breakpoint
ALTER TABLE app.instagram_send_attempts ADD CONSTRAINT chk_instagram_send_attempts_payload_fingerprint CHECK (payload_fingerprint ~ '^[0-9a-f]{64}$');
--> statement-breakpoint
-- Meta's id exists only for a call that began.
ALTER TABLE app.instagram_send_attempts DROP CONSTRAINT IF EXISTS chk_instagram_send_attempts_provider_message;
--> statement-breakpoint
ALTER TABLE app.instagram_send_attempts ADD CONSTRAINT chk_instagram_send_attempts_provider_message CHECK (provider_message_id IS NULL OR call_started_at IS NOT NULL);
--> statement-breakpoint
-- The fact-based settle and the id write: a message's attempts, newest first.
CREATE INDEX IF NOT EXISTS idx_instagram_send_attempts_message ON app.instagram_send_attempts USING btree (instagram_message_id, started_at DESC);
--> statement-breakpoint
ALTER TABLE app.instagram_outgoing_messages ADD COLUMN IF NOT EXISTS connection_failures SMALLINT NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE app.instagram_outgoing_messages DROP CONSTRAINT IF EXISTS chk_instagram_outgoing_messages_connection_failures;
--> statement-breakpoint
ALTER TABLE app.instagram_outgoing_messages ADD CONSTRAINT chk_instagram_outgoing_messages_connection_failures CHECK (connection_failures >= 0);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS app.instagram_unmatched_echoes (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL,
  channel_account_id BIGINT NOT NULL,
  contact_id BIGINT NOT NULL,
  provider_message_id VARCHAR(1024) NOT NULL,
  payload_fingerprint VARCHAR(64) NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT instagram_unmatched_echoes_organization_id_organizations_id_fk FOREIGN KEY (organization_id) REFERENCES tenancy.organizations (id) ON DELETE CASCADE,
  CONSTRAINT instagram_unmatched_echoes_channel_account_fk FOREIGN KEY (organization_id, channel_account_id) REFERENCES app.channel_accounts (organization_id, id) ON DELETE CASCADE,
  CONSTRAINT instagram_unmatched_echoes_contact_fk FOREIGN KEY (organization_id, contact_id) REFERENCES app.contacts (organization_id, id) ON DELETE CASCADE,
  CONSTRAINT uq_instagram_unmatched_echoes_provider_message UNIQUE (channel_account_id, provider_message_id),
  CONSTRAINT chk_instagram_unmatched_echoes_payload_fingerprint CHECK (payload_fingerprint ~ '^[0-9a-f]{64}$'),
  CONSTRAINT chk_instagram_unmatched_echoes_provider_message CHECK (char_length(provider_message_id) BETWEEN 1 AND 1024)
);
--> statement-breakpoint
-- Nets 2 and 3: a held echo with this person's fingerprint; leads with the organization for the
-- channel account foreign key's cascade.
CREATE INDEX IF NOT EXISTS idx_instagram_unmatched_echoes_match ON app.instagram_unmatched_echoes USING btree (organization_id, channel_account_id, contact_id, payload_fingerprint);
--> statement-breakpoint
-- The contact foreign key's cascade (a person's erasure).
CREATE INDEX IF NOT EXISTS idx_instagram_unmatched_echoes_contact ON app.instagram_unmatched_echoes USING btree (organization_id, contact_id);
--> statement-breakpoint
-- The 15-minute clean-up (WC-23).
CREATE INDEX IF NOT EXISTS idx_instagram_unmatched_echoes_received ON app.instagram_unmatched_echoes USING btree (received_at);
--> statement-breakpoint
ALTER TABLE app.instagram_unmatched_echoes OWNER TO meepzo_be_owner;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app.instagram_unmatched_echoes TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
GRANT USAGE, SELECT ON SEQUENCE app.instagram_unmatched_echoes_id_seq TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
ALTER TABLE app.instagram_unmatched_echoes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.instagram_unmatched_echoes FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS instagram_unmatched_echoes_tenant_isolation ON app.instagram_unmatched_echoes;
--> statement-breakpoint
CREATE POLICY instagram_unmatched_echoes_tenant_isolation ON app.instagram_unmatched_echoes
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (
    organization_id = (
      SELECT organizations.id FROM tenancy.organizations
      WHERE organizations.public_id = (SELECT current_setting('app.current_organization_public_id', true))
    )
    OR (
      (SELECT current_setting('app.global_retention_cleanup', true)) = 'true'
      AND (SELECT current_user) = 'meepzo_be_maintenance'
    )
  )
  WITH CHECK (
    organization_id = (
      SELECT organizations.id FROM tenancy.organizations
      WHERE organizations.public_id = (SELECT current_setting('app.current_organization_public_id', true))
    )
  );

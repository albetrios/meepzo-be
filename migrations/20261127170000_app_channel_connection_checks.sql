-- migration-safety: allow create_index_without_concurrently reason="app.channel_connection_checks is created empty in this same migration; app.channel_connections is new and undeployed (feat-instagram-dm-sending, not on main) with one row per connected business"
-- Migration: app_channel_connection_checks
-- Created: 2026-11-27T17:00:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-dm-engine-hardening R20 (routes-final § 2 CC1–CC4, CCC1; WC-21; D3, D21, D23; F7): Meta's two
-- callbacks stop guessing which connection they mean — they ask Meta.
--   app.channel_connections  + provider_user_id   the `id` Meta's `/me` answers for the login (the
--                                                  person who connected), matched first by the
--                                                  callbacks (CC3); NULL on existing rows and after
--                                                  that person's data-deletion request (CC2)
--                            + token_verified_at  when a token check last found the token valid
--                            idx_channel_connections_provider_user  the callbacks' first match
--   app.channel_connection_checks  NEW: one token check a callback asked for (`deauthorize` ·
--                                  `data_deletion`) or the paced sweep of every live connection
--                                  after an unmatched callback (`scheduled`); worked off at a paced
--                                  rate every minute (`debug_token`) — a connection is revoked only
--                                  when Meta says its token is invalid (CC1). Kept 90 days (D23,
--                                  the hourly clean-up, WC-23). No public id: never returned.
--   app.resolve_organization_public_ids_for_provider_user              the organizations whose
--                                  connections the signed Meta id made (SECURITY DEFINER)
--   app.resolve_organization_public_ids_with_live_provider_connections the organizations with a
--                                  connected connection of the provider (an unmatched callback)

ALTER TABLE app.channel_connections
  ADD COLUMN IF NOT EXISTS provider_user_id TEXT,
  ADD COLUMN IF NOT EXISTS token_verified_at TIMESTAMPTZ;
--> statement-breakpoint
ALTER TABLE app.channel_connections DROP CONSTRAINT IF EXISTS chk_channel_connections_provider_user_id;
--> statement-breakpoint
ALTER TABLE app.channel_connections ADD CONSTRAINT chk_channel_connections_provider_user_id CHECK (provider_user_id IS NULL OR provider_user_id ~ '^[0-9]{1,64}$') NOT VALID;
--> statement-breakpoint
ALTER TABLE app.channel_connections VALIDATE CONSTRAINT chk_channel_connections_provider_user_id;
--> statement-breakpoint
-- Meta's callbacks matched by the person who made the connection, across organizations (CC3).
CREATE INDEX IF NOT EXISTS idx_channel_connections_provider_user ON app.channel_connections USING btree (provider, provider_user_id) WHERE provider_user_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS app.channel_connection_checks (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL,
  channel_connection_id BIGINT NOT NULL,
  reason VARCHAR(20) NOT NULL,
  result VARCHAR(10) NOT NULL DEFAULT 'pending',
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  checked_at TIMESTAMPTZ,
  CONSTRAINT channel_connection_checks_organization_id_organizations_id_fk FOREIGN KEY (organization_id) REFERENCES tenancy.organizations (id) ON DELETE CASCADE,
  CONSTRAINT channel_connection_checks_channel_connection_fk FOREIGN KEY (organization_id, channel_connection_id) REFERENCES app.channel_connections (organization_id, id) ON DELETE CASCADE,
  CONSTRAINT chk_channel_connection_checks_reason CHECK (reason IN ('deauthorize', 'data_deletion', 'scheduled')),
  CONSTRAINT chk_channel_connection_checks_result CHECK (result IN ('pending', 'valid', 'invalid', 'failed')),
  CONSTRAINT chk_channel_connection_checks_checked CHECK ((result = 'pending') = (checked_at IS NULL)),
  CONSTRAINT chk_channel_connection_checks_checked_after CHECK (checked_at IS NULL OR checked_at >= requested_at)
);
--> statement-breakpoint
-- One pending check per connection: a repeated callback joins it (CC1).
CREATE UNIQUE INDEX IF NOT EXISTS uq_channel_connection_checks_pending ON app.channel_connection_checks USING btree (organization_id, channel_connection_id) WHERE result = 'pending';
--> statement-breakpoint
-- The paced duty: pending checks, oldest request first (CC4).
CREATE INDEX IF NOT EXISTS idx_channel_connection_checks_pending ON app.channel_connection_checks USING btree (requested_at, id) WHERE result = 'pending';
--> statement-breakpoint
-- The 90-day clean-up (D23, WC-23).
CREATE INDEX IF NOT EXISTS idx_channel_connection_checks_requested_at ON app.channel_connection_checks USING btree (requested_at);
--> statement-breakpoint
-- The connection foreign key's cascade.
CREATE INDEX IF NOT EXISTS idx_channel_connection_checks_channel_connection ON app.channel_connection_checks USING btree (organization_id, channel_connection_id);
--> statement-breakpoint
ALTER TABLE app.channel_connection_checks OWNER TO meepzo_be_owner;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app.channel_connection_checks TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
GRANT USAGE, SELECT ON SEQUENCE app.channel_connection_checks_id_seq TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
ALTER TABLE app.channel_connection_checks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.channel_connection_checks FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS channel_connection_checks_tenant_isolation ON app.channel_connection_checks;
--> statement-breakpoint
CREATE POLICY channel_connection_checks_tenant_isolation ON app.channel_connection_checks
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
--> statement-breakpoint
-- CC3 (R20): every organization with a connection of this provider made by this Meta person
-- (`provider_user_id`, idx_channel_connections_provider_user) — Meta's callbacks' first match.
-- Public ids only, one per organization.
CREATE OR REPLACE FUNCTION app.resolve_organization_public_ids_for_provider_user (
  provider_param TEXT,
  provider_user_id_param TEXT
) RETURNS SETOF TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = app, tenancy, public
AS $$
  SELECT DISTINCT o.public_id::text
  FROM app.channel_connections AS c
  INNER JOIN tenancy.organizations AS o ON o.id = c.organization_id
  WHERE c.provider = provider_param
    AND c.provider_user_id = provider_user_id_param;
$$;
--> statement-breakpoint
-- CC1 (R20): every live organization with a connected connection of this provider — the paced
-- check of every live connection after a callback whose signed id matches nothing. Public ids only.
CREATE OR REPLACE FUNCTION app.resolve_organization_public_ids_with_live_provider_connections (
  provider_param TEXT
) RETURNS SETOF TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = app, tenancy, public
AS $$
  SELECT DISTINCT o.public_id::text
  FROM app.channel_connections AS c
  INNER JOIN tenancy.organizations AS o ON o.id = c.organization_id
  WHERE c.provider = provider_param
    AND c.status = 'connected'
    AND o.deleted_at IS NULL;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.resolve_organization_public_ids_for_provider_user (TEXT, TEXT) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.resolve_organization_public_ids_for_provider_user (TEXT, TEXT) TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.resolve_organization_public_ids_with_live_provider_connections (TEXT) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.resolve_organization_public_ids_with_live_provider_connections (TEXT) TO meepzo_be_app, meepzo_be_maintenance;

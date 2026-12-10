-- Migration: app_contact_exports
-- Created: 2026-12-09T13:43:17.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow create_index_without_concurrently reason="new empty table created in this file"
--
-- feat-audience-2026-12-09-fqns, ROUTE row R11 (routes-final § 1.D.3, CE1–CE10, CEC1): one contact CSV
-- export a member asked for — what to export (the named ids, a filter, or neither for the whole
-- account), its build's progress, the stored file and when both are purged (24 hours). One running
-- export per requester and account (the partial unique index, CE3). Organization-scoped with FORCE RLS
-- (USING the organization arm or the retention sweep arm — the hourly clean-up deletes across
-- organizations; WITH CHECK the organization arm alone). The value lists come from
-- contact-export.constants.ts. New table only.

CREATE TABLE IF NOT EXISTS app.contact_exports (
  id BIGSERIAL PRIMARY KEY,
  public_id VARCHAR(28) NOT NULL,
  organization_id BIGINT NOT NULL,
  channel_account_id BIGINT NOT NULL,
  requested_by_user_id BIGINT,
  selection JSONB NOT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'pending',
  attempt_count SMALLINT NOT NULL DEFAULT 0,
  processing_started_at TIMESTAMPTZ,
  row_count INTEGER,
  is_truncated BOOLEAN NOT NULL DEFAULT false,
  s3_key VARCHAR(512),
  file_name VARCHAR(255),
  byte_size BIGINT,
  error_code VARCHAR(64),
  expires_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ,
  failed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT contact_exports_organization_fk FOREIGN KEY (organization_id) REFERENCES tenancy.organizations (id) ON DELETE CASCADE,
  CONSTRAINT contact_exports_channel_account_fk FOREIGN KEY (organization_id, channel_account_id) REFERENCES app.channel_accounts (organization_id, id) ON DELETE CASCADE,
  CONSTRAINT contact_exports_requested_by_user_id_users_id_fk FOREIGN KEY (requested_by_user_id) REFERENCES auth.users (id) ON DELETE SET NULL,
  CONSTRAINT chk_contact_exports_status CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  CONSTRAINT chk_contact_exports_selection CHECK (jsonb_typeof(selection) = 'object'),
  CONSTRAINT chk_contact_exports_completed CHECK (
    (status = 'completed') = (completed_at IS NOT NULL)
    AND (
      status <> 'completed'
      OR (s3_key IS NOT NULL AND file_name IS NOT NULL AND row_count IS NOT NULL AND byte_size IS NOT NULL)
    )
  ),
  CONSTRAINT chk_contact_exports_failed CHECK ((status = 'failed') = (failed_at IS NOT NULL AND error_code IS NOT NULL)),
  CONSTRAINT chk_contact_exports_error_code CHECK (
    error_code IS NULL
    OR error_code IN ('export_stuck', 'selection_invalid', 'storage_failed', 'build_failed')
  ),
  CONSTRAINT chk_contact_exports_row_count CHECK (row_count IS NULL OR row_count BETWEEN 0 AND 100000),
  CONSTRAINT chk_contact_exports_attempt_count CHECK (attempt_count BETWEEN 0 AND 3),
  CONSTRAINT chk_contact_exports_byte_size CHECK (byte_size IS NULL OR byte_size >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_contact_exports_public_id ON app.contact_exports USING btree (public_id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_contact_exports_organization_id_id ON app.contact_exports USING btree (organization_id, id);
--> statement-breakpoint
-- One running export per requester and account (CE3, AU-A19).
CREATE UNIQUE INDEX IF NOT EXISTS idx_contact_exports_requester_running ON app.contact_exports USING btree (organization_id, channel_account_id, requested_by_user_id) WHERE status IN ('pending', 'processing');
--> statement-breakpoint
-- The channel account foreign key's cascade.
CREATE INDEX IF NOT EXISTS idx_contact_exports_channel_account ON app.contact_exports USING btree (organization_id, channel_account_id);
--> statement-breakpoint
-- The hourly purge past expires_at (CE7, WC-7).
CREATE INDEX IF NOT EXISTS idx_contact_exports_expires_at ON app.contact_exports USING btree (expires_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_contact_exports_requested_by_user_id ON app.contact_exports USING btree (requested_by_user_id) WHERE requested_by_user_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE app.contact_exports OWNER TO meepzo_be_owner;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app.contact_exports TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
GRANT USAGE, SELECT ON SEQUENCE app.contact_exports_id_seq TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
ALTER TABLE app.contact_exports ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.contact_exports FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS contact_exports_tenant_isolation ON app.contact_exports;
--> statement-breakpoint
CREATE POLICY contact_exports_tenant_isolation ON app.contact_exports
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

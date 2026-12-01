-- Migration: app_health_problems
-- Created: 2026-12-01T11:00:00.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow create_index_without_concurrently reason="new empty table created in this file"
--
-- feat-automation-health-2026-12-01-wegr, ROUTE row R2 (routes-final § 2.3, HP1–HP5, HP11, HPC1–HPC2):
-- one problem episode per row — at most one open per subject and kind — opened, refreshed and resolved
-- by the health evaluation; and a live automation's five health fields, written by the evaluation
-- only (never bumping `updated_at`) and empty while it is not live. The value lists come from
-- health-problem.constants.ts.

ALTER TABLE app.automations
  ADD COLUMN IF NOT EXISTS health_status VARCHAR(16),
  ADD COLUMN IF NOT EXISTS health_reason VARCHAR(32),
  ADD COLUMN IF NOT EXISTS health_since TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_delivered_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_failed_at TIMESTAMPTZ;
--> statement-breakpoint
ALTER TABLE app.automations
  ADD CONSTRAINT chk_automations_health_status CHECK (health_status IS NULL OR health_status IN ('healthy', 'degraded', 'stopped')) NOT VALID,
  ADD CONSTRAINT chk_automations_health_reason CHECK (health_reason IS NULL OR health_reason IN ('token_expiring', 'token_expired', 'permission_missing', 'insights_refused', 'webhooks_silent', 'account_disconnected', 'delivery_failing', 'delivery_stopped')) NOT VALID,
  ADD CONSTRAINT chk_automations_health_live CHECK (status = 'live' OR (health_status IS NULL AND health_reason IS NULL AND health_since IS NULL)) NOT VALID,
  ADD CONSTRAINT chk_automations_health_reason_status CHECK ((health_reason IS NULL) = (health_status IS NULL OR health_status = 'healthy')) NOT VALID;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS app.health_problems (
  id BIGSERIAL PRIMARY KEY,
  public_id VARCHAR(28) NOT NULL,
  organization_id BIGINT NOT NULL,
  subject VARCHAR(24) NOT NULL,
  kind VARCHAR(32) NOT NULL,
  automation_id BIGINT,
  channel_account_id BIGINT,
  channel_connection_id BIGINT,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  notified_at TIMESTAMPTZ,
  notified_by_existing_notice BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT health_problems_organization_id_organizations_id_fk FOREIGN KEY (organization_id) REFERENCES tenancy.organizations (id) ON DELETE CASCADE,
  CONSTRAINT health_problems_automation_fk FOREIGN KEY (organization_id, automation_id) REFERENCES app.automations (organization_id, id) ON DELETE CASCADE,
  CONSTRAINT health_problems_channel_account_fk FOREIGN KEY (organization_id, channel_account_id) REFERENCES app.channel_accounts (organization_id, id) ON DELETE CASCADE,
  CONSTRAINT health_problems_channel_connection_fk FOREIGN KEY (organization_id, channel_connection_id) REFERENCES app.channel_connections (organization_id, id) ON DELETE CASCADE,
  CONSTRAINT chk_health_problems_subject CHECK (subject IN ('automation', 'instagram_account', 'channel_connection')),
  CONSTRAINT chk_health_problems_kind_subject CHECK (
    (subject = 'automation' AND kind IN ('delivery_failing', 'delivery_stopped'))
    OR (subject = 'instagram_account' AND kind IN ('insights_refused', 'webhooks_silent', 'account_disconnected'))
    OR (subject = 'channel_connection' AND kind IN ('token_expiring', 'token_expired', 'permission_missing'))
  ),
  CONSTRAINT chk_health_problems_subject_keys CHECK (
    (automation_id IS NOT NULL) = (subject = 'automation')
    AND (channel_connection_id IS NOT NULL) = (subject = 'channel_connection')
    AND (channel_account_id IS NOT NULL) = (subject <> 'channel_connection')
  ),
  CONSTRAINT chk_health_problems_times CHECK (
    last_seen_at >= opened_at AND (resolved_at IS NULL OR resolved_at >= opened_at)
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_health_problems_public_id ON app.health_problems USING btree (public_id);
--> statement-breakpoint
-- One open episode per subject and kind (HP6); a returning problem is a new row.
CREATE UNIQUE INDEX IF NOT EXISTS idx_health_problems_open_once ON app.health_problems USING btree (organization_id, kind, automation_id, channel_account_id, channel_connection_id) NULLS NOT DISTINCT WHERE resolved_at IS NULL;
--> statement-breakpoint
-- Route 3's list, newest first.
CREATE INDEX IF NOT EXISTS idx_health_problems_organization_opened ON app.health_problems USING btree (organization_id, opened_at DESC, id);
--> statement-breakpoint
-- An automation's open problems (route 4, the status).
CREATE INDEX IF NOT EXISTS idx_health_problems_automation_open ON app.health_problems USING btree (organization_id, automation_id) WHERE resolved_at IS NULL;
--> statement-breakpoint
-- The daily clean-up of resolved episodes (HP11).
CREATE INDEX IF NOT EXISTS idx_health_problems_resolved ON app.health_problems USING btree (resolved_at) WHERE resolved_at IS NOT NULL;
--> statement-breakpoint
-- The composite keys' reverse lookups (a deleted account or connection takes its episodes).
CREATE INDEX IF NOT EXISTS idx_health_problems_channel_account ON app.health_problems USING btree (organization_id, channel_account_id) WHERE channel_account_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_health_problems_channel_connection ON app.health_problems USING btree (organization_id, channel_connection_id) WHERE channel_connection_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE app.health_problems OWNER TO meepzo_be_owner;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app.health_problems TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
GRANT USAGE, SELECT ON SEQUENCE app.health_problems_id_seq TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
ALTER TABLE app.health_problems ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.health_problems FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS health_problems_tenant_isolation ON app.health_problems;
--> statement-breakpoint
CREATE POLICY health_problems_tenant_isolation ON app.health_problems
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

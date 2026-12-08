-- migration-safety: allow create_index_without_concurrently reason="app.contact_bulk_actions is created empty in this same migration"
-- Migration: app_contact_bulk_actions
-- Created: 2026-11-27T13:00:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-dm-engine-hardening R11 (routes-final § 4 CT1–CT2, D16, D21, D23; F5, R1): a bulk contact
-- action (route 21) becomes a row that can resume. The route writes it in its commit; each piece
-- commits its contacts and the row's cursor together; a repair duty every minute re-enqueues a
-- running action whose last piece is older than 2 minutes (the row is the outbox). Kept 90 days
-- after it finishes (the hourly clean-up, WC-23). No public id: never returned — `token` is the
-- random handle its jobs carry (be-workers-events: a row's random token, never a bigserial).

CREATE TABLE IF NOT EXISTS app.contact_bulk_actions (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL,
  channel_account_id BIGINT NOT NULL,
  token VARCHAR(32) NOT NULL,
  action VARCHAR(20) NOT NULL,
  tag VARCHAR(50),
  selection JSONB NOT NULL,
  actor_user_public_id VARCHAR(28),
  status VARCHAR(10) NOT NULL DEFAULT 'running',
  cursor VARCHAR(28),
  done_count INTEGER NOT NULL DEFAULT 0,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_piece_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  CONSTRAINT contact_bulk_actions_organization_id_organizations_id_fk FOREIGN KEY (organization_id) REFERENCES tenancy.organizations (id) ON DELETE CASCADE,
  CONSTRAINT contact_bulk_actions_channel_account_fk FOREIGN KEY (organization_id, channel_account_id) REFERENCES app.channel_accounts (organization_id, id) ON DELETE CASCADE,
  CONSTRAINT uq_contact_bulk_actions_token UNIQUE (token),
  CONSTRAINT chk_contact_bulk_actions_token CHECK (token ~ '^[a-z0-9]{8,32}$'),
  CONSTRAINT chk_contact_bulk_actions_action CHECK (action IN ('add_tag', 'remove_tag', 'pause_automations', 'resume_automations')),
  CONSTRAINT chk_contact_bulk_actions_tag CHECK ((tag IS NULL) = (action IN ('pause_automations', 'resume_automations')) AND (tag IS NULL OR char_length(tag) BETWEEN 1 AND 50)),
  CONSTRAINT chk_contact_bulk_actions_selection CHECK (jsonb_typeof(selection) = 'object'),
  CONSTRAINT chk_contact_bulk_actions_status CHECK (status IN ('running', 'done', 'failed')),
  CONSTRAINT chk_contact_bulk_actions_finished CHECK ((status = 'running') = (finished_at IS NULL)),
  CONSTRAINT chk_contact_bulk_actions_done_count CHECK (done_count >= 0)
);
--> statement-breakpoint
-- The resume duty: running actions by their last piece's time (CT2).
CREATE INDEX IF NOT EXISTS idx_contact_bulk_actions_running ON app.contact_bulk_actions USING btree (last_piece_at, id) WHERE status = 'running';
--> statement-breakpoint
-- The 90-day clean-up after an action finishes (D23, WC-23).
CREATE INDEX IF NOT EXISTS idx_contact_bulk_actions_finished ON app.contact_bulk_actions USING btree (finished_at) WHERE finished_at IS NOT NULL;
--> statement-breakpoint
-- The channel account foreign key's cascade.
CREATE INDEX IF NOT EXISTS idx_contact_bulk_actions_channel_account ON app.contact_bulk_actions USING btree (organization_id, channel_account_id);
--> statement-breakpoint
ALTER TABLE app.contact_bulk_actions OWNER TO meepzo_be_owner;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app.contact_bulk_actions TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
GRANT USAGE, SELECT ON SEQUENCE app.contact_bulk_actions_id_seq TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
ALTER TABLE app.contact_bulk_actions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.contact_bulk_actions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS contact_bulk_actions_tenant_isolation ON app.contact_bulk_actions;
--> statement-breakpoint
CREATE POLICY contact_bulk_actions_tenant_isolation ON app.contact_bulk_actions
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

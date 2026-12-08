-- migration-safety: allow create_index_without_concurrently reason="app.contact_tag_count_deltas is created empty in this same migration"
-- Migration: app_contact_tag_count_deltas
-- Created: 2026-11-27T11:00:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-dm-engine-hardening R5 (F14, D17, D46): a tag's contact count changes through appended deltas,
-- folded into app.contact_tag_counts every minute, so intake and contact writes never lock a
-- count row (two tag swaps could deadlock, and nothing reconciled the counts). A delta row is
-- deleted by the fold that applies it; nothing else reads it. No public id: never returned.

CREATE TABLE IF NOT EXISTS app.contact_tag_count_deltas (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL,
  channel_account_id BIGINT NOT NULL,
  tag VARCHAR(50) NOT NULL,
  change INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT contact_tag_count_deltas_organization_id_organizations_id_fk FOREIGN KEY (organization_id) REFERENCES tenancy.organizations (id) ON DELETE CASCADE,
  CONSTRAINT contact_tag_count_deltas_channel_account_fk FOREIGN KEY (organization_id, channel_account_id) REFERENCES app.channel_accounts (organization_id, id) ON DELETE CASCADE,
  CONSTRAINT chk_contact_tag_count_deltas_change CHECK (change <> 0),
  CONSTRAINT chk_contact_tag_count_deltas_tag CHECK (char_length(tag) BETWEEN 1 AND 50)
);
--> statement-breakpoint
-- The fold: one organization's deltas in id order.
CREATE INDEX IF NOT EXISTS idx_contact_tag_count_deltas_organization ON app.contact_tag_count_deltas USING btree (organization_id, id);
--> statement-breakpoint
-- The channel account foreign key's cascade.
CREATE INDEX IF NOT EXISTS idx_contact_tag_count_deltas_channel_account ON app.contact_tag_count_deltas USING btree (organization_id, channel_account_id);
--> statement-breakpoint
ALTER TABLE app.contact_tag_count_deltas OWNER TO meepzo_be_owner;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app.contact_tag_count_deltas TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
GRANT USAGE, SELECT ON SEQUENCE app.contact_tag_count_deltas_id_seq TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
ALTER TABLE app.contact_tag_count_deltas ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.contact_tag_count_deltas FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS contact_tag_count_deltas_tenant_isolation ON app.contact_tag_count_deltas;
--> statement-breakpoint
CREATE POLICY contact_tag_count_deltas_tenant_isolation ON app.contact_tag_count_deltas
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

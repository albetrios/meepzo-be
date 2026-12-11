-- Migration: app_contact_properties
-- Created: 2026-12-09T12:13:22.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow create_index_without_concurrently reason="new empty table created in this file"
--
-- feat-audience-2026-12-09-fqns, ROUTE row R7 (routes-final § 1.B, CP1–CP12, CPC1): a channel account's
-- custom contact properties (at most 20 — the cap is the service's, under an advisory lock) and one
-- contact's value of one property, in the typed column its type names. The value's property key is
-- composite with the type, so a value can never hold another type than its property's. Both tables are
-- organization-scoped with FORCE RLS (USING the organization arm or the retention sweep arm, WITH CHECK
-- the organization arm alone — AK2). The value lists come from contact-property.constants.ts. New tables only.

CREATE TABLE IF NOT EXISTS app.contact_properties (
  id BIGSERIAL PRIMARY KEY,
  public_id VARCHAR(28) NOT NULL,
  organization_id BIGINT NOT NULL,
  channel_account_id BIGINT NOT NULL,
  property_key VARCHAR(40) NOT NULL,
  label VARCHAR(50) NOT NULL,
  property_type VARCHAR(10) NOT NULL,
  options JSONB,
  created_by_user_id BIGINT,
  updated_by_user_id BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT contact_properties_organization_fk FOREIGN KEY (organization_id) REFERENCES tenancy.organizations (id) ON DELETE CASCADE,
  CONSTRAINT contact_properties_channel_account_fk FOREIGN KEY (organization_id, channel_account_id) REFERENCES app.channel_accounts (organization_id, id) ON DELETE CASCADE,
  CONSTRAINT contact_properties_created_by_user_id_users_id_fk FOREIGN KEY (created_by_user_id) REFERENCES auth.users (id) ON DELETE SET NULL,
  CONSTRAINT contact_properties_updated_by_user_id_users_id_fk FOREIGN KEY (updated_by_user_id) REFERENCES auth.users (id) ON DELETE SET NULL,
  CONSTRAINT chk_contact_properties_property_key CHECK (property_key ~ '^[a-z][a-z0-9_]{0,39}$'),
  CONSTRAINT chk_contact_properties_property_type CHECK (property_type IN ('text', 'number', 'yes_no', 'date', 'one_of')),
  CONSTRAINT chk_contact_properties_options CHECK (
    (options IS NOT NULL) = (property_type = 'one_of')
    AND (
      options IS NULL
      OR CASE WHEN jsonb_typeof(options) = 'array' THEN jsonb_array_length(options) BETWEEN 1 AND 50 ELSE false END
    )
  ),
  CONSTRAINT chk_contact_properties_label CHECK (char_length(btrim(label)) BETWEEN 1 AND 50)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_contact_properties_public_id ON app.contact_properties USING btree (public_id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_contact_properties_organization_id_id ON app.contact_properties USING btree (organization_id, id);
--> statement-breakpoint
-- The target of the values' type-pinning key.
CREATE UNIQUE INDEX IF NOT EXISTS idx_contact_properties_organization_id_id_property_type ON app.contact_properties USING btree (organization_id, id, property_type);
--> statement-breakpoint
-- One key per account (CP2) — also the account key's cascade and the list's read.
CREATE UNIQUE INDEX IF NOT EXISTS idx_contact_properties_account_property_key ON app.contact_properties USING btree (organization_id, channel_account_id, property_key);
--> statement-breakpoint
-- One label per account, any case (CP3).
CREATE UNIQUE INDEX IF NOT EXISTS idx_contact_properties_account_label_lower ON app.contact_properties USING btree (organization_id, channel_account_id, lower(label));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_contact_properties_created_by_user_id ON app.contact_properties USING btree (created_by_user_id) WHERE created_by_user_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_contact_properties_updated_by_user_id ON app.contact_properties USING btree (updated_by_user_id) WHERE updated_by_user_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS app.contact_property_values (
  organization_id BIGINT NOT NULL,
  contact_id BIGINT NOT NULL,
  contact_property_id BIGINT NOT NULL,
  property_type VARCHAR(10) NOT NULL,
  value_text VARCHAR(500),
  value_number NUMERIC(18, 4),
  is_yes BOOLEAN,
  value_date DATE,
  value_option VARCHAR(40),
  updated_by_user_id BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT contact_property_values_pkey PRIMARY KEY (organization_id, contact_id, contact_property_id),
  CONSTRAINT contact_property_values_contact_fk FOREIGN KEY (organization_id, contact_id) REFERENCES app.contacts (organization_id, id) ON DELETE CASCADE,
  CONSTRAINT contact_property_values_contact_property_fk FOREIGN KEY (organization_id, contact_property_id, property_type) REFERENCES app.contact_properties (organization_id, id, property_type) ON DELETE CASCADE,
  CONSTRAINT contact_property_values_updated_by_user_id_users_id_fk FOREIGN KEY (updated_by_user_id) REFERENCES auth.users (id) ON DELETE SET NULL,
  CONSTRAINT chk_contact_property_values_one_value CHECK (num_nonnulls(value_text, value_number, is_yes, value_date, value_option) = 1),
  CONSTRAINT chk_contact_property_values_value_matches_type CHECK (
    CASE property_type
      WHEN 'text' THEN value_text IS NOT NULL AND char_length(btrim(value_text)) >= 1
      WHEN 'number' THEN value_number IS NOT NULL
      WHEN 'yes_no' THEN is_yes IS NOT NULL
      WHEN 'date' THEN value_date IS NOT NULL
      WHEN 'one_of' THEN value_option IS NOT NULL
      ELSE false
    END
  )
);
--> statement-breakpoint
-- The property key's cascade, the option clean-up and the usage count: the key's three columns, so its
-- ON DELETE action has an index whose leading columns are exactly the key's.
CREATE INDEX IF NOT EXISTS idx_contact_property_values_contact_property ON app.contact_property_values USING btree (organization_id, contact_property_id, property_type);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_contact_property_values_updated_by_user_id ON app.contact_property_values USING btree (updated_by_user_id) WHERE updated_by_user_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE app.contact_properties OWNER TO meepzo_be_owner;
--> statement-breakpoint
ALTER TABLE app.contact_property_values OWNER TO meepzo_be_owner;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app.contact_properties TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
GRANT USAGE, SELECT ON SEQUENCE app.contact_properties_id_seq TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app.contact_property_values TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
ALTER TABLE app.contact_properties ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.contact_properties FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.contact_property_values ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.contact_property_values FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS contact_properties_tenant_isolation ON app.contact_properties;
--> statement-breakpoint
CREATE POLICY contact_properties_tenant_isolation ON app.contact_properties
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
DROP POLICY IF EXISTS contact_property_values_tenant_isolation ON app.contact_property_values;
--> statement-breakpoint
CREATE POLICY contact_property_values_tenant_isolation ON app.contact_property_values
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

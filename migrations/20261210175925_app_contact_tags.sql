-- Migration: app_contact_tags
-- Created: 2026-12-10T17:59:25.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow create_index_without_concurrently reason="app.contact_tags is created empty in this same migration (the backfill runs after its indexes, before its row-level security)"
-- migration-safety: allow add_check_without_not_valid reason="app.contact_bulk_actions: a value-list widening (rename_tag added, none removed) and a CHECK on a column added NULL in the same ALTER — every existing row passes both; one ALTER TABLE, one scan of a small table"
--
-- feat-notifications-links-tags-and-inbox-2026-12-10-xhug, ROUTE row R4 (routes-final § 2.A.3, CG2, CG6,
-- CG9; CGC1): a tag gets a row of its own so the tags screen can rename, recolour, merge and delete it.
-- Contacts keep holding tag NAMES exactly as today (app.contacts.tags, app.contact_tag_counts).
--
--   app.contact_tags          one row per (organization, channel account, tag name): a public id (ctag_)
--                             and a colour. Hard-deleted (the contacts' tag events keep the history).
--     (organization_id, channel_account_id) -> app.channel_accounts ON DELETE CASCADE
--     made on demand by GET /contact-tags (ON CONFLICT DO NOTHING) after this file's backfill (WC-3)
--   app.contact_bulk_actions  + target_tag (the new name of a rename_tag action — set only for it) and
--                             rename_tag in the action list (CG6: internal only, never on the public
--                             bulk-action route)
--
-- The backfill (WC-3, safe to re-run): one gray row per app.contact_tag_counts row. Its public ids are
-- drawn here in SQL — 'ctag_' and 21 hex characters of a random UUID (a subset of the [a-z0-9]
-- alphabet, so the public-id format holds); rows made later draw theirs in the application.

CREATE TABLE IF NOT EXISTS app.contact_tags (
  id BIGSERIAL PRIMARY KEY,
  public_id VARCHAR(28) NOT NULL,
  organization_id BIGINT NOT NULL,
  channel_account_id BIGINT NOT NULL,
  name VARCHAR(50) NOT NULL,
  color VARCHAR(8) NOT NULL DEFAULT 'gray',
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  CONSTRAINT contact_tags_organization_id_organizations_id_fk FOREIGN KEY (organization_id) REFERENCES tenancy.organizations (id) ON DELETE CASCADE,
  CONSTRAINT contact_tags_channel_account_fk FOREIGN KEY (organization_id, channel_account_id) REFERENCES app.channel_accounts (organization_id, id) ON DELETE CASCADE,
  CONSTRAINT chk_contact_tags_public_id CHECK (public_id ~ '^ctag_[a-z0-9]{21}$'),
  CONSTRAINT chk_contact_tags_name CHECK (char_length(name) BETWEEN 1 AND 50 AND name = btrim(name) AND position(',' IN name) = 0),
  CONSTRAINT chk_contact_tags_color CHECK (color IN ('gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'indigo', 'purple', 'pink'))
);
--> statement-breakpoint
-- The external id.
CREATE UNIQUE INDEX IF NOT EXISTS idx_contact_tags_public_id ON app.contact_tags USING btree (public_id);
--> statement-breakpoint
-- One row per account and name: the on-demand insert's target, the rename's clash check and the list's join.
CREATE UNIQUE INDEX IF NOT EXISTS idx_contact_tags_account_name ON app.contact_tags USING btree (organization_id, channel_account_id, name);
--> statement-breakpoint
ALTER TABLE app.contact_tags OWNER TO meepzo_be_owner;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app.contact_tags TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
GRANT USAGE, SELECT ON SEQUENCE app.contact_tags_id_seq TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
-- The backfill runs before app.contact_tags turns on row-level security, between NO FORCE and FORCE on
-- the tables it reads (the migrator is RLS-subject; the owner's own read, every policy stays as built).
-- app.contact_bulk_actions is bracketed with them: the linter reads the whole file as one data migration.
ALTER TABLE app.contact_tag_counts NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.channel_accounts NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tenancy.organizations NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.contact_bulk_actions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- A no-op on the new table (row-level security is not on yet); it closes the bracket the FORCE below opens.
ALTER TABLE app.contact_tags NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- WC-3: one gray row per tag in use today, its name as contacts hold it (case kept, L-D42). A name that
-- breaks A1's shape (untrimmed, a comma) is skipped; GET /contact-tags never makes one either.
INSERT INTO app.contact_tags (public_id, organization_id, channel_account_id, name)
SELECT
  'ctag_' || left(replace(gen_random_uuid()::text, '-', ''), 21),
  counts.organization_id,
  counts.channel_account_id,
  counts.tag
FROM app.contact_tag_counts AS counts
WHERE counts.tag = btrim(counts.tag)
  AND position(',' IN counts.tag) = 0
  AND char_length(counts.tag) BETWEEN 1 AND 50
ON CONFLICT (organization_id, channel_account_id, name) DO NOTHING;
--> statement-breakpoint
ALTER TABLE app.contact_tag_counts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.channel_accounts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tenancy.organizations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.contact_bulk_actions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.contact_tags ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.contact_tags FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS contact_tags_tenant_isolation ON app.contact_tags;
--> statement-breakpoint
CREATE POLICY contact_tags_tenant_isolation ON app.contact_tags
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (
    organization_id = (
      SELECT organizations.id FROM tenancy.organizations
      WHERE organizations.public_id = (SELECT current_setting('app.current_organization_public_id', true))
    )
  )
  WITH CHECK (
    organization_id = (
      SELECT organizations.id FROM tenancy.organizations
      WHERE organizations.public_id = (SELECT current_setting('app.current_organization_public_id', true))
    )
  );
--> statement-breakpoint
-- CG6: the rename_tag action's second tag, set only for it; rename_tag joins the action list.
ALTER TABLE app.contact_bulk_actions
  ADD COLUMN IF NOT EXISTS target_tag VARCHAR(50),
  DROP CONSTRAINT IF EXISTS chk_contact_bulk_actions_action,
  ADD CONSTRAINT chk_contact_bulk_actions_action CHECK (action IN ('add_tag', 'remove_tag', 'pause_automations', 'resume_automations', 'rename_tag')),
  DROP CONSTRAINT IF EXISTS chk_contact_bulk_actions_target_tag,
  ADD CONSTRAINT chk_contact_bulk_actions_target_tag CHECK ((target_tag IS NULL) = (action <> 'rename_tag') AND (target_tag IS NULL OR char_length(target_tag) BETWEEN 1 AND 50));

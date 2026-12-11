-- Migration: tenancy_permission_contact_export
-- Created: 2026-12-09T13:43:18.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-audience-2026-12-09-fqns, ROUTE row R11 (routes-final § 1.D.3, CE2, CEC10, AU-D18): the contact
-- CSV export's code `contact:export` (POST /app/contact-exports, GET /app/contact-exports/{contact_export_id}),
-- held by Owner and Admin; Editor and Viewer get nothing.
--
--   tenancy.permissions        + the catalog row (the permission catalog seed writes the same row;
--                                ON CONFLICT keeps whichever came first).
--   tenancy.role_permissions   + the code for every live role that holds `contact:delete` (Owner and
--                                Admin by default; a custom role with the same reach).
--
-- Idempotent: both inserts are ON CONFLICT DO NOTHING. The default-role reconcile
-- (`reconcileDefaultTeamRoles`, every deploy after the migrations) grants the same code from
-- `APP_PERMISSION_DEFAULT_TEAM_GRANTS`. The grant reads and writes FORCE RLS tables, so it sits
-- between NO FORCE and FORCE ROW LEVEL SECURITY.

ALTER TABLE tenancy.permissions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tenancy.roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tenancy.role_permissions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
INSERT INTO tenancy.permissions (code, name, category)
VALUES ('contact:export', 'Export Contacts', 'contacts')
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO tenancy.role_permissions (role_id, permission_code)
SELECT granted.role_id, 'contact:export'
FROM tenancy.role_permissions AS granted
JOIN tenancy.roles AS roles ON roles.id = granted.role_id
WHERE roles.deleted_at IS NULL
  AND granted.permission_code = 'contact:delete'
ON CONFLICT (role_id, permission_code) DO NOTHING;
--> statement-breakpoint
ALTER TABLE tenancy.permissions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tenancy.roles FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tenancy.role_permissions FORCE ROW LEVEL SECURITY;

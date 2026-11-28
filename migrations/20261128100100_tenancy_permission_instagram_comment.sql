-- Migration: tenancy_permission_instagram_comment
-- Created: 2026-11-28T10:01:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-instagram-engage-2026-11-26-suzw, ROUTE row R3 (routes-final § 1.4, IC6, E-D5): the comment
-- inbox's write code `instagram-comment:manage` (reply, hide, unhide, delete — routes 176–179), held
-- by Owner, Admin and Editor; the reads keep `instagram-account:read`.
--
--   tenancy.permissions        + the catalog row (the permission catalog seed writes the same row;
--                                ON CONFLICT keeps whichever came first).
--   tenancy.role_permissions   + the code for every live role that holds `contact:update` (Owner,
--                                Admin and Editor by default; a custom role with the same reach).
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
VALUES ('instagram-comment:manage', 'Manage Instagram Comments', 'instagram')
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO tenancy.role_permissions (role_id, permission_code)
SELECT granted.role_id, 'instagram-comment:manage'
FROM tenancy.role_permissions AS granted
JOIN tenancy.roles AS roles ON roles.id = granted.role_id
WHERE roles.deleted_at IS NULL
  AND granted.permission_code = 'contact:update'
ON CONFLICT (role_id, permission_code) DO NOTHING;
--> statement-breakpoint
ALTER TABLE tenancy.permissions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tenancy.roles FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tenancy.role_permissions FORCE ROW LEVEL SECURITY;

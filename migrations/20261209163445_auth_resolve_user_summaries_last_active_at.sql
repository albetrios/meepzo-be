-- Migration: auth_resolve_user_summaries_last_active_at
-- Created: 2026-12-09T16:34:45.923Z
-- Reference: docs/reference/data/migrations.md
--
-- Last seen (iteration change-billing-and-team-2026-12-09-uajd, routes-final § 5 MB1, D12): every
-- membership's embedded `user` carries `last_active_at`, which `POST /auth/refresh` now writes (at
-- most once per 5 minutes). No table change — the column exists. `auth.users` is FORCE RLS behind
-- the owner policy, so a member cannot read another user's row; the member list reads the summary
-- through `auth.resolve_user_summaries_by_ids` (20260620000000), which now also returns the time.
--
-- The return type changes, so the function is dropped and created again in this one transaction.
-- The previous release names the columns it reads and keeps working while this file applies. It
-- stays owned by the migration role, like every resolver (docs/reference/security/rls-architecture.md
-- — SECURITY DEFINER nuance), and EXECUTE goes to the two runtime roles only (20261010135529).

DROP FUNCTION IF EXISTS auth.resolve_user_summaries_by_ids (BIGINT[]);
--> statement-breakpoint

CREATE OR REPLACE FUNCTION auth.resolve_user_summaries_by_ids (
  user_ids_param BIGINT[]
) RETURNS TABLE (
  id BIGINT,
  public_id TEXT,
  email TEXT,
  first_name TEXT,
  last_name TEXT,
  avatar_url TEXT,
  last_active_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = auth, public
AS $$
  -- No deleted_at filter (mirrors auth.resolve_user_public_ids_by_ids): a membership references its
  -- user by internal id and must always resolve, even if the user was soft-deleted. Only the columns
  -- the members table shows — no password hash, status or other auth.users internals.
  SELECT
    id,
    public_id::text,
    email::text,
    first_name::text,
    last_name::text,
    avatar_url::text,
    last_active_at
  FROM auth.users
  WHERE id = ANY (user_ids_param);
$$;
--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION auth.resolve_user_summaries_by_ids (BIGINT[]) FROM PUBLIC;
--> statement-breakpoint

GRANT EXECUTE ON FUNCTION auth.resolve_user_summaries_by_ids (BIGINT[]) TO meepzo_be_app, meepzo_be_maintenance;

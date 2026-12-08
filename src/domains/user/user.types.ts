import type { UserGoal } from './user.constants.js';
import type { users } from './user.schema.js';

/**
 * Drizzle-inferred select row from `auth.users` — the canonical record used by auth, billing,
 * and offboarding flows (includes `deleted_at` and the four retired password columns —
 * `password_hash`, `failed_login_count`, `account_locked_until`, `last_password_change_at` — kept
 * in the table until a follow-up drops them, no longer read or written).
 */
export type UserAuthRecord = typeof users.$inferSelect;

/** Public user shape used inside the user domain (excludes credential fields from {@link UserAuthRecord}). */
export interface User {
  id: number;
  public_id: string;
  email: string;
  email_hash: string;
  is_email_verified: boolean;
  first_name: string | null;
  last_name: string | null;
  job_title: string | null;
  avatar_url: string | null;
  status: string;
  created_at: Date;
  updated_at: Date;
}

/** API response shape for user endpoints; `id` is the public id and timestamps are ISO-8601 strings. */
export interface UserOutput {
  id: string;
  email: string;
  is_email_verified: boolean;
  is_mfa_enabled: boolean;
  first_name: string | null;
  last_name: string | null;
  job_title: string | null;
  /** Onboarding's Instagram handle — no `@`, lower case; `null` when skipped (UN3). */
  instagram_handle: string | null;
  /** Onboarding's goal — `capture_leads` · `drive_sales` · `grow_community`; `null` when skipped (UN3). */
  goal: UserGoal | null;
  avatar_url: string | null;
  /** The status dot the team sees — `online`, `busy` or `away` (`PUT /users/me/presence`). */
  presence: string;
  status: string;
  /**
   * Whether the caller has finished the onboarding wizard. Drives the frontend's
   * post-login routing: `false` sends every fresh user (personal or team) through
   * onboarding once; `true` goes straight to the dashboard.
   */
  onboarding_completed: boolean;
  created_at: string;
  updated_at: string;
  /**
   * The caller's personal organization id (`org_…`) — the "Personal" entry in the workspace
   * switcher. Null when personal organizations are disabled (team-only deployment). Self
   * projection only.
   */
  personal_organization_id?: string | null;
}

import { sql } from 'drizzle-orm';
import { getRequestDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import type { PostgresDatabaseHandle } from '@/infrastructure/database/utils/database-handle.types.js';

/**
 * Postgres advisory-lock namespaces (`classid`) for per-scope resource-creation quotas (audit-#8).
 *
 * @remarks
 * Each value is a distinct ASCII tag so the two-key `pg_advisory_xact_lock(classid, objid)` form
 * keeps every resource type in its own lock space (and never collides with single-key advisory
 * locks like the migration runner). The `objid` is a positive int4 hash of the scope id — the
 * owning user for the owned-organization cap, the organization for the per-organization caps. Only
 * stability matters (the same scope must always map to the same lock).
 */
export const RESOURCE_QUOTA_LOCK_NAMESPACE = {
  /** Owned-TEAM-organization cap, keyed by owner user id. ASCII `OWNO`. */
  OWNED_ORGANIZATION: 0x4f_57_4e_4f,
  /** Organization API-key cap, keyed by organization id. ASCII `APIK`. */
  ORGANIZATION_API_KEY: 0x41_50_49_4b,
  /** Custom member-role cap, keyed by organization id. ASCII `ROLE`. */
  MEMBER_ROLE: 0x52_4f_4c_45,
  /** Plan seat cap on member-add, keyed by organization id. ASCII `SEAT`. */
  MEMBERSHIP_SEAT: 0x53_45_41_54,
  /** Organization notification-policy cap, keyed by organization id. ASCII `NPOL`. */
  ORGANIZATION_NOTIFICATION_POLICY: 0x4e_50_4f_4c,
  /** Organization webhook cap, keyed by organization id. ASCII `WHKS`. */
  WEBHOOK: 0x57_48_4b_53,
  /** Per-user WebAuthn-credential cap, keyed by user id. ASCII `WBAN`. */
  WEBAUTHN_CREDENTIAL: 0x57_42_41_4e,
  /** Per-user concurrent active-session cap, keyed by user id. ASCII `SESN`. */
  AUTH_SESSION: 0x53_45_53_4e,
  /** Per-user live trusted-device cap (`TRUSTED_DEVICES_MAX`), keyed by user id. ASCII `TDEV`. */
  TRUSTED_DEVICE: 0x54_44_45_56,
  /** Per-organization pending membership-invitation cap, keyed by organization id. ASCII `INVT`. */
  MEMBERSHIP_INVITATION: 0x49_4e_56_54,
  /**
   * Per-organization staff-number assignment, keyed by organization id. ASCII `STAF`. Taken by the
   * `tenancy.fn_assign_membership_staff_number()` trigger, not from TypeScript — listed here so no
   * other resource reuses the lock space.
   */
  MEMBERSHIP_STAFF_NUMBER: 0x53_54_41_46,
  /**
   * Per-organization "next post" window check and link, keyed by organization id. ASCII `ANXP`.
   * Not a quota: an automation save's overlap check and its write, and the linking of a new post,
   * run under it, so two saves never both pass the check (launch routes-final § 3 AU9, AU15).
   */
  AUTOMATION_NEXT_POST: 0x41_4e_58_50,
  /**
   * Per-organization channel account limit, keyed by organization id. ASCII `CHAP`. The pick of
   * a channel connection (feat-instagram-dm-sending routes-final § 1 MC7) counts the organization's
   * not-revoked accounts and connects the picks under it, so two first connects never both pass
   * the plan's `channel_accounts_max` (plan:L3553); route 11 takes it too (CA9, ROUTE row R5).
   */
  CHANNEL_ACCOUNT_LIMIT: 0x43_48_41_50,
  /**
   * Per-channel-account past-comments read, keyed by `<organization id>:<channel account id>`.
   * ASCII `ABFR`. Not a quota: the read job's start takes it, so one read at a time runs per account
   * (feat-instagram-dm-sending routes-final § 4.C AU32, ROUTE row R41).
   */
  AUTOMATION_BACKFILL_READ: 0x41_42_46_52,
  /**
   * Per-organization message month limit, keyed by organization id. ASCII `MMON`. Not a quota of
   * rows: the send claim takes it only when the month's count is within the organization's send
   * lanes of the plan's `message_month_limit`, then locks every lane and re-reads, so parallel
   * accounts never push the month over its limit (feat-instagram-dm-sending SN8, the hard cap of
   * owner 2026-11-26 superseding D34's soft cap).
   */
  MESSAGE_MONTH_LIMIT: 0x4d_4d_4f_4e,
  /**
   * Per Instagram webhook event key, keyed by `<organization id>:<channel account id>:<event key>`.
   * ASCII `IWEK`. Not a quota: the store function's nearby-day look and its key insert run under
   * it, so two writers of one event around UTC midnight never both pass the look
   * (fix-dm-engine-hardening WH7, F35).
   */
  INSTAGRAM_WEBHOOK_EVENT_KEY: 0x49_57_45_4b,
  /**
   * Per-channel-account contact property cap (`CONTACT_PROPERTIES_MAX_PER_CHANNEL_ACCOUNT`), keyed
   * by `<organization id>:<channel account id>`. ASCII `CPRP`. The add counts the account's
   * properties and inserts under it, so two concurrent adds never both pass the cap
   * (feat-audience routes-final § 1.B CP1, ROUTE row R7).
   */
  CONTACT_PROPERTY: 0x43_50_52_50,
} as const;

/**
 * Takes a transaction-scoped advisory lock that serializes resource-creation quota checks for one
 * scope (audit-#8).
 *
 * @remarks
 * - **Algorithm:** `pg_advisory_xact_lock(namespace, objid)` on the request-scoped connection; the
 *   lock auto-releases at COMMIT/ROLLBACK. MUST be acquired inside the same transaction as the
 *   subsequent `count(...) >= cap` check and the insert (e.g. within `withAppDatabaseContext`).
 *   The `objid` is `hashtextextended(key) & 0x7fffffff` — a stable positive int4 hash of the scope
 *   id (or a composite text key such as `<organization id>:<date>`), so `bigserial` keys beyond int4's 2.1B max can never overflow the int4 `objid` (B-1). A hash
 *   collision only causes harmless extra contention; the count is still independently scope-filtered.
 * - **Failure modes:** blocks until the lock is granted; no application-level timeout (the
 *   surrounding statement timeout bounds it).
 * - **Side effects:** holds a Postgres advisory lock for the remainder of the transaction.
 * - **Notes:** a worker passes its pinned `databaseHandle` (it has no request database). Closes the count-then-insert race where concurrent create requests each pass the
 *   same pre-check before any row is inserted and overshoot the configured cap.
 */
export async function acquireResourceQuotaLock({
  namespace,
  key,
  databaseHandle,
}: {
  namespace: number;
  key: number | string;
  /** A worker's pinned handle; the request's database otherwise. */
  databaseHandle?: PostgresDatabaseHandle;
}): Promise<void> {
  await (databaseHandle ?? getRequestDatabase()).execute(
    sql`SELECT pg_advisory_xact_lock(${namespace}::int, (hashtextextended(${key}::text, 0) & 2147483647::bigint)::int)`,
  );
}

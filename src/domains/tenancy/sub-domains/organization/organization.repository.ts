import { MEMBERSHIP_STATUS } from '@/domains/tenancy/sub-domains/membership/membership.constants.js';
import {
  getTableColumns,
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
  lt,
  ne,
  type SQL,
} from 'drizzle-orm';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { buildContainsLikePattern, finishKeysetPage } from '@/shared/utils/http/list-query.util.js';
import { databaseNowTimestamp } from '@/shared/utils/infrastructure/database-timestamp.util.js';
import {
  getContextFreeDatabase,
  getRequestDatabase,
  assertWorkerDatabaseContext,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import { alias } from 'drizzle-orm/pg-core';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { memberships } from '@/domains/tenancy/sub-domains/membership/membership.schema.js';
import { users as authUsers } from '@/domains/user/user.schema.js';
import { user_settings } from '@/domains/user/sub-domains/user-settings/user-settings.schema.js';
import {
  RESOURCE_QUOTA_LOCK_NAMESPACE,
  acquireResourceQuotaLock,
} from '@/infrastructure/database/resource-quota-lock.util.js';
import {
  buildAscendingCreatedAtIdCursorCondition,
  cursorTimestampSelection,
  parseListCursor,
} from '@/shared/utils/http/pagination.util.js';
import type { Organization } from './organization.types.js';
import type { OrganizationLogoColor } from './organization.constants.js';
import { ACTIVE_ORGANIZATION_STATUS } from './organization-capability.js';

/**
 * Normalizes a `db.execute()` result into rows (node-postgres returns a `{ rows }` envelope; a bare
 * array is accepted too) for the SECURITY DEFINER `auth.*` resolvers.
 */
function extractResolverRows<T>(result: unknown): T[] {
  return (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as T[];
}

/**
 * The tile colour a name gets (TN8), as the SQL an insert writes:
 * `tenancy.fn_organization_logo_color(name)` — the one definition of the rule (the first 32 bits of
 * the SHA-256 of the lower-cased name, mod 5, over `ORGANIZATION_LOGO_COLORS`), shared with the
 * migration's backfill and the `trg_organizations_logo_color` fill, so one name always gets one
 * colour whoever writes the row.
 */
export function organizationLogoColorFromName(name: string): SQL<OrganizationLogoColor> {
  return sql<OrganizationLogoColor>`tenancy.fn_organization_logo_color(${name})`;
}

/**
 * SQL condition: the organization is `ACTIVE`, or `user_id` owns it — the organizations a user may
 * switch into and keep on refresh (B2-3). A suspended or archived organization stays reachable
 * for its owner alone, who holds only what reactivating it takes
 * (`INACTIVE_ORGANIZATION_OWNER_PERMISSION_CODES`).
 */
function usableOrganizationFor(user_id: number): SQL | undefined {
  return or(
    eq(organizations.status, ACTIVE_ORGANIZATION_STATUS),
    eq(organizations.owner_user_id, user_id),
  );
}

interface OrganizationListPagination {
  after?: string;
  limit: number;
  /** The chooser's name search (route 132, UN5). */
  q?: string;
}

/** The caller's main role in one organization — {@link OrganizationRepository.resolveMainRolesForUser}. */
export interface OrganizationMainRoleRow {
  organization_id: number;
  role_public_id: string;
  role_name: string;
}

/**
 * Drizzle data-access for the `tenancy.organizations` table. Honours
 * soft-delete (`deleted_at IS NULL`) on every read; supports cursor-based
 * listings (global and per-user via memberships join), slug + Stripe customer
 * lookups, owner transfer, and soft-delete. Organizations are inserted by
 * `provisionOrganizationWithOwner`, in the new organization's own context.
 */
export class OrganizationRepository {
  /**
   * Resolve `auth.users.public_id` → internal id via the `auth.resolve_user_id_by_public_id`
   * SECURITY DEFINER resolver rather than a direct `auth.users` SELECT.
   *
   * @remarks
   * `auth.users` is FORCE RLS and its only policy is
   * `public_id = app.current_user_public_id OR app.global_admin`. Most callers here run inside
   * `withAppDatabaseContext`, which sets ONLY `app.current_organization_public_id` — so a
   * direct SELECT matched no row and returned `null`, silently nulling the
   * `created_by_user_id` / `updated_by_user_id` attribution it feeds. The resolver carries the
   * identical `deleted_at IS NULL` predicate, so behaviour is unchanged where RLS already
   * allowed the read.
   */
  async resolveUserIdByPublicId(public_id: string | undefined): Promise<number | null> {
    if (!public_id) return null;
    const result = await getContextFreeDatabase().execute<{ id: string | number | null }>(
      sql`SELECT auth.resolve_user_id_by_public_id(${public_id}) AS id`,
    );
    const rawId = extractResolverRows<{ id: string | number | null }>(result)[0]?.id ?? null;
    return rawId === null ? null : Number(rawId);
  }

  /**
   * Resolve an internal user id → `auth.users.public_id` via the `auth.resolve_user_by_internal_id`
   * SECURITY DEFINER resolver rather than a direct `auth.users` SELECT.
   *
   * @remarks
   * Same FORCE RLS rationale as {@link OrganizationRepository.resolveUserIdByPublicId}. This
   * direction is the more damaging one: `MembershipService.invalidatePermissionsForMembership`
   * guards on the result, so a `null` silently SKIPPED the permission-cache purge on role change,
   * member removal, and bulk suspend — leaving revoked permissions live for the remainder of the
   * cache TTL. The resolver carries the identical `deleted_at IS NULL` predicate.
   */
  async resolveUserPublicIdByInternalId(user_id: number): Promise<string | null> {
    const result = await getContextFreeDatabase().execute<{ public_id: string | null }>(
      sql`SELECT public_id FROM auth.resolve_user_by_internal_id(${user_id})`,
    );
    return extractResolverRows<{ public_id: string | null }>(result)[0]?.public_id ?? null;
  }

  /**
   * Batch-resolve internal user ids → public ids in ONE statement.
   *
   * @remarks
   * Same FORCE RLS rationale as {@link OrganizationRepository.resolveUserPublicIdByInternalId},
   * which this replaces wherever a caller holds a whole set of ids. The single-id version is
   * still correct for a single id; the problem is calling it in a loop, which
   * `MembershipService` did once per suspended member while fitting an organization to a
   * downgraded seat ceiling — an unbounded count, one round trip each.
   *
   * `auth.resolve_user_public_ids_by_ids` is the batch sibling and carries the identical
   * `deleted_at IS NULL` predicate, so an id with no active user is simply absent from the
   * map — the same signal `null` gave. `audit.repository.ts` resolves audit-row actors the
   * same way. Empty input returns an empty map without a round trip.
   */
  async resolveUserPublicIdsByInternalIds(
    user_ids: readonly number[],
  ): Promise<Map<number, string>> {
    if (user_ids.length === 0) return new Map();
    const userIdValues = sql.join(
      user_ids.map((user_id) => sql`${user_id}`),
      sql`, `,
    );
    const result = await getContextFreeDatabase().execute(
      sql`SELECT id, public_id FROM auth.resolve_user_public_ids_by_ids(ARRAY[${userIdValues}]::bigint[])`,
    );
    const rows = extractResolverRows<{ id: number | string; public_id: string }>(result);
    return new Map(rows.map((row) => [Number(row.id), row.public_id]));
  }

  /**
   * The display names of a batch of users by internal id, through the `auth.resolve_user_summaries_by_ids`
   * SECURITY DEFINER resolver — `auth.users` is FORCE RLS (each person sees only their own row), so a
   * plain join under an organization context answers NULL for every other member. The same resolver
   * `MembershipRepository.resolveUserSummariesByInternalIds` reads; an id with no active user is
   * absent from the map. Empty input returns an empty map without a round trip.
   */
  async resolveUserNamesByInternalIds(
    user_ids: readonly number[],
  ): Promise<Map<number, { first_name: string | null; last_name: string | null }>> {
    const uniqueIds = [...new Set(user_ids)];
    if (uniqueIds.length === 0) return new Map();
    const userIdValues = sql.join(
      uniqueIds.map((user_id) => sql`${user_id}`),
      sql`, `,
    );
    const result = await getContextFreeDatabase().execute(
      sql`SELECT id, first_name, last_name FROM auth.resolve_user_summaries_by_ids(ARRAY[${userIdValues}]::bigint[])`,
    );
    const rows = extractResolverRows<{
      id: number | string;
      first_name: string | null;
      last_name: string | null;
    }>(result);
    return new Map(
      rows.map((row) => [Number(row.id), { first_name: row.first_name, last_name: row.last_name }]),
    );
  }

  async findById(identifier: number): Promise<Organization | null> {
    const rows = await getRequestDatabase()
      .select()
      .from(organizations)
      .where(and(eq(organizations.id, identifier), isNull(organizations.deleted_at)))
      .limit(1);
    return (rows[0] ?? null) as Organization | null;
  }

  async findByPublicId(public_id: string): Promise<Organization | null> {
    const rows = await getRequestDatabase()
      .select()
      .from(organizations)
      .where(and(eq(organizations.public_id, public_id), isNull(organizations.deleted_at)))
      .limit(1);
    return (rows[0] ?? null) as Organization | null;
  }

  async findBySlug(slug: string): Promise<Organization | null> {
    const rows = await getRequestDatabase()
      .select()
      .from(organizations)
      .where(and(eq(organizations.slug, slug), isNull(organizations.deleted_at)))
      .limit(1);
    return (rows[0] ?? null) as Organization | null;
  }

  async findAllForUser(user_public_id: string, pagination: OrganizationListPagination) {
    const { after, limit, q } = pagination;
    // The caller's internal id, resolved INSIDE this query rather than by a preceding round trip.
    // `auth.resolve_user_id_by_public_id` is STABLE, so Postgres evaluates it once per statement;
    // an unknown or soft-deleted user resolves to NULL, both comparisons below fail, and the page
    // comes back empty — the same answer the separate lookup produced with an early return.
    const userId = sql<number>`auth.resolve_user_id_by_public_id(${user_public_id})`;
    const cursorCondition = buildAscendingCreatedAtIdCursorCondition({
      createdAtColumn: organizations.created_at,
      idColumn: organizations.id,
      cursor: parseListCursor(after),
    });
    // Perf: the page is driven from the user's own organization ids — the ACTIVE memberships
    // (idx_memberships_user_status) UNION the owned organizations (idx_organizations_owner) — joined
    // to `organizations` by primary key and sorted: a few rows, whatever the tenant count. The
    // previous `owner = $1 OR id IN (memberships)` could not become a semi-join, so the planner
    // walked `idx_organizations_created_id_active` across EVERY organization and evaluated the RLS
    // policy's SECURITY DEFINER function on each (2,203 rows walked, 2,197 discarded, 39.9 ms at 2.2k
    // organizations; 1.7 ms now). The access set is unchanged.
    const ownedOrganizations = alias(organizations, 'owned_organizations');
    const accessibleOrganizationIds = getRequestDatabase()
      .select({ organizationId: memberships.organization_id })
      .from(memberships)
      .where(
        and(
          eq(memberships.user_id, userId),
          eq(memberships.status, MEMBERSHIP_STATUS.ACTIVE),
          isNull(memberships.deleted_at),
        ),
      )
      .union(
        getRequestDatabase()
          .select({ organizationId: ownedOrganizations.id })
          .from(ownedOrganizations)
          .where(eq(ownedOrganizations.owner_user_id, userId)),
      );
    // The chooser (route 132, UN5): the personal organization is never listed; `q` matches the name.
    const accessWhere = and(
      isNull(organizations.deleted_at),
      eq(organizations.type, 'TEAM'),
      q === undefined ? undefined : ilike(organizations.name, buildContainsLikePattern(q)),
      cursorCondition,
      inArray(organizations.id, accessibleOrganizationIds),
    );
    const rows = await getRequestDatabase()
      .select({
        ...getTableColumns(organizations),
        cursor_created_at: cursorTimestampSelection(organizations.created_at),
      })
      .from(organizations)
      .where(accessWhere)
      .orderBy(asc(organizations.created_at), asc(organizations.id))
      .limit(limit + 1);
    return finishKeysetPage({ rows, args: { limit } });
  }

  /**
   * The caller's MAIN role in each of the given organizations where they hold an active membership
   * (the chooser's `role`, route 132, UN5). `tenancy.roles` is behind the organization-only policy, so
   * the user-context read goes through the SECURITY DEFINER `tenancy.resolve_main_roles_for_user`,
   * which answers only the caller's own active memberships.
   */
  async resolveMainRolesForUser(
    user_public_id: string,
    organization_ids: readonly number[],
  ): Promise<OrganizationMainRoleRow[]> {
    if (organization_ids.length === 0) return [];
    const organizationIdValues = sql.join(
      organization_ids.map((organization_id) => sql`${organization_id}`),
      sql`, `,
    );
    const result = await getRequestDatabase().execute(
      sql`SELECT organization_id, role_public_id, role_name FROM tenancy.resolve_main_roles_for_user(${user_public_id}, ARRAY[${organizationIdValues}]::bigint[])`,
    );
    const rows = extractResolverRows<{
      organization_id: number | string;
      role_public_id: string;
      role_name: string;
    }>(result);
    return rows.map((row) => ({
      organization_id: Number(row.organization_id),
      role_public_id: row.role_public_id,
      role_name: row.role_name,
    }));
  }

  /**
   * The organization, if this user may see it — otherwise `null`.
   *
   * @remarks
   * Returns the row and checks owner/active membership in one RLS-scoped query.
   * The explicit user predicate remains necessary when an organization-scoped
   * caller can see the row through the tenant policy. No permission is cached.
   */
  async userCanAccessOrganization(
    user_public_id: string,
    organization_public_id: string,
  ): Promise<Organization | null> {
    const rows = await getRequestDatabase()
      .select(getTableColumns(organizations))
      .from(organizations)
      .innerJoin(authUsers, eq(authUsers.public_id, user_public_id))
      .where(
        and(
          eq(organizations.public_id, organization_public_id),
          isNull(organizations.deleted_at),
          or(
            and(eq(organizations.owner_user_id, authUsers.id), isNull(authUsers.deleted_at)),
            sql`EXISTS (SELECT 1 FROM ${memberships} WHERE ${memberships.organization_id} = ${organizations.id} AND ${memberships.user_id} = ${authUsers.id} AND ${memberships.status} = ${MEMBERSHIP_STATUS.ACTIVE} AND ${memberships.deleted_at} IS NULL)`,
          ),
        ),
      )
      .limit(1);
    return (rows[0] ?? null) as Organization | null;
  }

  /**
   * The same access rule against an organization the caller already holds.
   *
   * @remarks
   * For a caller that reached the row another way — `getBySlug` looks it up by slug —
   * the public-id variant above would re-read the identical row. This is the shared
   * half of that check, so neither path pays for a lookup it has already done.
   */
  async userCanAccessLoadedOrganization(
    user_public_id: string,
    organization: Organization,
  ): Promise<boolean> {
    const userId = await this.resolveUserIdByPublicId(user_public_id);
    if (userId !== null && organization.owner_user_id === userId) {
      return true;
    }
    return this.userHasActiveMembership(user_public_id, organization.public_id);
  }

  async userHasActiveMembership(
    user_public_id: string,
    organization_public_id: string,
  ): Promise<boolean> {
    const rows = await getRequestDatabase()
      .select({ id: memberships.id })
      .from(memberships)
      .innerJoin(authUsers, eq(memberships.user_id, authUsers.id))
      .innerJoin(organizations, eq(memberships.organization_id, organizations.id))
      .where(
        and(
          eq(authUsers.public_id, user_public_id),
          eq(organizations.public_id, organization_public_id),
          eq(memberships.status, MEMBERSHIP_STATUS.ACTIVE),
          isNull(memberships.deleted_at),
          isNull(organizations.deleted_at),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  /**
   * Resolve the login-default organization `public_id` for a user among their ACTIVE memberships
   * in active organizations: with {@link preferTeamOrganizations}, the pinned organization
   * (`auth.user_settings.default_organization_id`, chosen by the user), else the remembered one
   * (`auth.users.last_active_organization_id`, the last one switched to), else the
   * most-recently-joined TEAM, else the PERSONAL organization; without it, the PERSONAL
   * organization first, then the pinned, the remembered and the most recent join. PERSONAL rows
   * take part only when {@link includePersonalOrganizations}. Returns `null` when the user has no
   * eligible active membership. One indexed memberships → organizations join plus the caller's
   * own `auth.users` and `auth.user_settings` rows (visible under the verified user context the
   * caller runs in).
   */
  async findDefaultActiveOrganizationPublicId(
    user_id: number,
    includePersonalOrganizations: boolean,
    preferTeamOrganizations: boolean,
  ): Promise<string | null> {
    // `IS NOT DISTINCT FROM`, not `=`: with nothing pinned or remembered `=` yields NULL, which
    // DESC sorts first — every row would tie with "the chosen one" and the order would fall to
    // joined_at only by luck of the tie-break.
    const isPinned = sql`(${organizations.id} IS NOT DISTINCT FROM ${user_settings.default_organization_id})`;
    const isRemembered = sql`(${organizations.id} IS NOT DISTINCT FROM ${authUsers.last_active_organization_id})`;
    const isPersonal = sql`(${organizations.type} = 'PERSONAL')`;
    const rows = await getRequestDatabase()
      .select({ public_id: organizations.public_id })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.organization_id))
      // LEFT, not INNER: should the caller's own rows ever be hidden by their RLS policies (or no
      // settings row exist yet), nothing counts as pinned or remembered and the default degrades
      // to the newest membership — never to none.
      .leftJoin(authUsers, eq(authUsers.id, memberships.user_id))
      .leftJoin(user_settings, eq(user_settings.user_id, memberships.user_id))
      .where(
        and(
          eq(memberships.user_id, user_id),
          eq(memberships.status, MEMBERSHIP_STATUS.ACTIVE),
          // B2-4: a removed member's row keeps `status = active` — only a live one counts.
          isNull(memberships.deleted_at),
          isNull(organizations.deleted_at),
          eq(organizations.status, ACTIVE_ORGANIZATION_STATUS),
          includePersonalOrganizations ? undefined : sql`${organizations.type} <> 'PERSONAL'`,
        ),
      )
      .orderBy(
        preferTeamOrganizations ? asc(isPersonal) : desc(isPersonal),
        desc(isPinned),
        desc(isRemembered),
        desc(memberships.joined_at),
      )
      .limit(1);
    return rows[0]?.public_id ?? null;
  }

  /**
   * Confirm the user holds a live ACTIVE membership in the given non-deleted organization — one
   * that is `ACTIVE`, or that the user owns (the way back into a suspended one, B2-3) — and return
   * its `public_id`, or `null` when there is none — the gate for `switch-to-organization`.
   * Constrained to the caller's own `user_id`.
   */
  async findActiveMembershipOrganizationPublicId(
    user_id: number,
    organization_public_id: string,
  ): Promise<string | null> {
    const rows = await getRequestDatabase()
      .select({ public_id: organizations.public_id })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.organization_id))
      .where(
        and(
          eq(memberships.user_id, user_id),
          eq(memberships.status, MEMBERSHIP_STATUS.ACTIVE),
          // B2-4: a removed member's row keeps `status = active` — only a live one counts.
          isNull(memberships.deleted_at),
          eq(organizations.public_id, organization_public_id),
          isNull(organizations.deleted_at),
          usableOrganizationFor(user_id),
        ),
      )
      .limit(1);
    return rows[0]?.public_id ?? null;
  }

  /**
   * Resolve the user's own PERSONAL organization `public_id` — the `switch-to-personal` target —
   * or `null` when the user has no personal organization. Constrained to `owner_user_id`.
   */
  async findPersonalOrganizationPublicId(owner_user_id: number): Promise<string | null> {
    const rows = await getRequestDatabase()
      .select({ public_id: organizations.public_id })
      .from(organizations)
      .where(
        and(
          eq(organizations.owner_user_id, owner_user_id),
          eq(organizations.type, 'PERSONAL'),
          isNull(organizations.deleted_at),
        ),
      )
      .limit(1);
    return rows[0]?.public_id ?? null;
  }

  /**
   * Confirm the user holds a live ACTIVE membership in the given non-deleted organization — one
   * that is `ACTIVE`, or that the user owns (B2-3) — and return its internal `id`, `public_id` and
   * `type`, or `null` when no such membership exists. Used when the caller needs the internal id (e.g. persisting it on the session row at
   * switch time — audit-#3) or the type (a pinned default organization must be a TEAM). Constrained to
   * the caller's own `user_id`.
   */
  async findActiveMembershipOrganizationByPublicId(
    user_id: number,
    organization_public_id: string,
  ): Promise<{ id: number; public_id: string; type: string } | null> {
    const rows = await getRequestDatabase()
      .select({
        id: organizations.id,
        public_id: organizations.public_id,
        type: organizations.type,
      })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.organization_id))
      .where(
        and(
          eq(memberships.user_id, user_id),
          eq(memberships.status, MEMBERSHIP_STATUS.ACTIVE),
          // B2-4: a removed member's row keeps `status = active` — only a live one counts.
          isNull(memberships.deleted_at),
          eq(organizations.public_id, organization_public_id),
          isNull(organizations.deleted_at),
          usableOrganizationFor(user_id),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /**
   * Confirm the user holds a live ACTIVE membership in the organization identified by its internal
   * `id` — `ACTIVE`, or owned by the user (B2-3) — and return the org's `public_id`, or `null` —
   * refresh-time revalidation of the organization persisted on a session (audit-#3). Constrained
   * to the caller's own `user_id`.
   */
  async findActiveMembershipOrganizationPublicIdByInternalId(
    user_id: number,
    organization_id: number,
  ): Promise<string | null> {
    const rows = await getRequestDatabase()
      .select({ public_id: organizations.public_id })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.organization_id))
      .where(
        and(
          eq(memberships.user_id, user_id),
          eq(memberships.status, MEMBERSHIP_STATUS.ACTIVE),
          // B2-4: a removed member's row keeps `status = active` — only a live one counts.
          isNull(memberships.deleted_at),
          eq(organizations.id, organization_id),
          isNull(organizations.deleted_at),
          usableOrganizationFor(user_id),
        ),
      )
      .limit(1);
    return rows[0]?.public_id ?? null;
  }

  /**
   * Resolve the user's own PERSONAL organization `id` and `public_id` — the `switch-to-personal`
   * target — or `null` when the user has no personal organization. Returns both identifiers so
   * callers that need to persist the internal id on the session row (audit-#3) avoid a second
   * query. Constrained to `owner_user_id`.
   */
  async findPersonalOrganization(
    owner_user_id: number,
  ): Promise<{ id: number; public_id: string } | null> {
    const rows = await getRequestDatabase()
      .select({ id: organizations.id, public_id: organizations.public_id })
      .from(organizations)
      .where(
        and(
          eq(organizations.owner_user_id, owner_user_id),
          eq(organizations.type, 'PERSONAL'),
          isNull(organizations.deleted_at),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  async update(
    public_id: string,
    data: {
      name?: string;
      logo_color?: OrganizationLogoColor;
      status?: string;
      logo_url?: string | null;
      timezone?: string;
    },
    updated_by_user_id: number | null,
  ): Promise<Organization | null> {
    const rows = await getRequestDatabase()
      .update(organizations)
      .set({
        ...data,
        updated_at: databaseNowTimestamp,
        updated_by_user_id: updated_by_user_id ?? undefined,
      })
      .where(and(eq(organizations.public_id, public_id), isNull(organizations.deleted_at)))
      .returning();
    return (rows[0] ?? null) as Organization | null;
  }

  async updateOwner(public_id: string, owner_user_id: number): Promise<Organization | null> {
    const rows = await getRequestDatabase()
      .update(organizations)
      .set({
        owner_user_id,
        updated_at: databaseNowTimestamp,
      })
      .where(
        and(
          eq(organizations.public_id, public_id),
          isNull(organizations.deleted_at),
          // Atomic guard against the transfer-ownership TOCTOU: only hand ownership to a user who
          // is STILL an active member at write time. If a concurrent request suspends or removes
          // the prospective owner between the caller's status pre-check and this update, the EXISTS
          // fails, the UPDATE matches zero rows, and the caller surfaces a clean conflict — so the
          // organization can never end up owned by a suspended/removed member.
          sql`EXISTS (
            SELECT 1 FROM ${memberships}
            WHERE ${memberships.user_id} = ${owner_user_id}
              AND ${memberships.organization_id} = ${organizations.id}
              AND ${memberships.status} = ${MEMBERSHIP_STATUS.ACTIVE}
              AND ${memberships.deleted_at} IS NULL
          )`,
        ),
      )
      .returning();
    return (rows[0] ?? null) as Organization | null;
  }

  /**
   * Counts the active (not soft-deleted) **TEAM** organizations owned by a user
   * (route-audit-#2 follow-up). Used to block deleting a user who still owns team
   * organizations (require ownership transfer first).
   *
   * @remarks PERSONAL organizations are excluded: every user owns exactly one, and it
   * cascade-deletes with the account — counting it would make account deletion impossible.
   */
  async countActiveOwnedByUser(owner_user_id: number): Promise<number> {
    const rows = await getRequestDatabase()
      .select({ value: sql<number>`count(*)::int` })
      .from(organizations)
      .where(
        and(
          eq(organizations.owner_user_id, owner_user_id),
          eq(organizations.type, 'TEAM'),
          isNull(organizations.deleted_at),
        ),
      );
    return rows[0]?.value ?? 0;
  }

  /**
   * audit-#8: transaction-scoped advisory lock serializing the owned-TEAM-organization creation
   * quota check + insert for one owner, so concurrent creates cannot both pass the count and
   * overshoot `MAX_TEAM_ORGANIZATIONS_PER_OWNER`. Keyed by the owner user id; call inside the
   * create transaction before {@link countActiveOwnedByUser}.
   */
  async acquireOwnedOrganizationQuotaLock(owner_user_id: number): Promise<void> {
    await acquireResourceQuotaLock({
      namespace: RESOURCE_QUOTA_LOCK_NAMESPACE.OWNED_ORGANIZATION,
      key: owner_user_id,
    });
  }

  async updateStripeCustomerId(
    organization_id: number,
    stripe_customer_id: string,
  ): Promise<Organization | null> {
    // sec-new-D1: include isNull(deleted_at) so a soft-deleted organization's
    // stripe_customer_id cannot be clobbered by a Stripe webhook that still
    // references the old customer id (returns null → caller treats it as a no-op).
    const rows = await getRequestDatabase()
      .update(organizations)
      .set({
        stripe_customer_id,
        updated_at: databaseNowTimestamp,
      })
      .where(and(eq(organizations.id, organization_id), isNull(organizations.deleted_at)))
      .returning();
    return (rows[0] ?? null) as Organization | null;
  }

  async findByStripeCustomerId(stripe_customer_id: string): Promise<Organization | null> {
    const rows = await getRequestDatabase()
      .select()
      .from(organizations)
      .where(
        and(
          eq(organizations.stripe_customer_id, stripe_customer_id),
          isNull(organizations.deleted_at),
        ),
      )
      .limit(1);
    return (rows[0] ?? null) as Organization | null;
  }

  async markDeletionStarted(public_id: string): Promise<Organization | null> {
    const rows = await getRequestDatabase()
      .update(organizations)
      .set({ deletion_started_at: databaseNowTimestamp, updated_at: databaseNowTimestamp })
      .where(and(eq(organizations.public_id, public_id), isNull(organizations.deleted_at)))
      .returning();
    return (rows[0] ?? null) as Organization | null;
  }

  async softDelete(public_id: string): Promise<Organization | null> {
    const rows = await getRequestDatabase()
      .update(organizations)
      .set({ deleted_at: databaseNowTimestamp, updated_at: databaseNowTimestamp })
      .where(
        and(
          eq(organizations.public_id, public_id),
          isNull(organizations.deleted_at),
          isNotNull(organizations.deletion_started_at),
        ),
      )
      .returning();
    return (rows[0] ?? null) as Organization | null;
  }
}

/**
 * TEAM organizations whose offboarding started before `startedBefore` and never finished (a crash
 * mid-teardown) — the offboarding reconcile's read, across tenants (retention maintenance context).
 */
export async function findOrganizationsStuckInOffboarding(
  databaseHandle: WorkerDatabaseHandle,
  options: { startedBefore: Date; limit: number },
): Promise<Array<{ public_id: string }>> {
  assertWorkerDatabaseContext(['global_retention_cleanup']);
  return databaseHandle
    .select({ public_id: organizations.public_id })
    .from(organizations)
    .where(
      and(
        isNotNull(organizations.deletion_started_at),
        isNull(organizations.deleted_at),
        lt(organizations.deletion_started_at, options.startedBefore),
        ne(organizations.type, 'PERSONAL'),
      ),
    )
    .limit(options.limit);
}

/**
 * The public ids of every live TEAM organization, oldest first — the default-team-roles
 * reconcile's read (`reconcileDefaultTeamRoles`, launch IA2), across tenants under the retention
 * maintenance context (read only; each organization is then written in its own scope).
 */
export async function listLiveTeamOrganizationPublicIds(
  databaseHandle: WorkerDatabaseHandle,
): Promise<string[]> {
  assertWorkerDatabaseContext(['global_retention_cleanup']);
  const rows = await databaseHandle
    .select({ public_id: organizations.public_id })
    .from(organizations)
    .where(and(eq(organizations.type, 'TEAM'), isNull(organizations.deleted_at)))
    .orderBy(asc(organizations.id));
  return rows.map((row) => row.public_id);
}

import { ForbiddenError } from '@/shared/errors/index.js';
import type { AuthorizationService } from './authorization.service.js';
import type { PermissionRepository } from './permission.repository.js';

/**
 * Ensures the caller holds every permission code they attempt to assign to a role or API key.
 *
 * @remarks
 * Prevents privilege escalation where a user with `role:update` or `api-key:manage` grants
 * permissions they do not themselves possess (e.g. `organization:delete`, `subscription:manage`).
 *
 * Callers MUST pass the FULL set of codes being added AND removed (the union with the role's
 * existing permission set), not just the new request body. The PUT-role-permissions service
 * does this composition (sec-T2): an empty-array PUT is a *removal* of every currently-held
 * code, and the guard must verify the caller holds them all. Passing only the new set lets
 * a `role:update` holder downgrade roles they themselves could not have created.
 *
 * The codes a caller may grant (catalog ∩ held, read fresh) come from
 * {@link resolveGrantablePermissionCodes}.
 */
export async function assertCallerCanGrantPermissionCodes(options: {
  authorizationService: AuthorizationService;
  permissionRepository: PermissionRepository;
  callerUserPublicId: string | undefined;
  organizationPublicId: string;
  requestedPermissionCodes: string[];
}): Promise<void> {
  if (options.requestedPermissionCodes.length === 0) {
    // No codes being added or removed (caller-supplied empty body against an already-empty
    // role, or every code in the new set already present). Nothing to authorize. Note: this
    // is NOT the "wipe a populated role" case — callers in that path pass the role's current
    // permission set in the union and never reach this branch. See sec-T2.
    return;
  }

  // An API-key principal has no acting user, so there is no held-permission set to check it
  // against — it can never be authorized to assign permissions to a role or API key. Fail closed
  // against privilege escalation (preserves the pre-union behavior where an empty-userId key
  // resolved to an empty caller-permission set and was denied any non-empty grant).
  if (!options.callerUserPublicId) {
    throw new ForbiddenError('errors:cannotGrantPermissionNotHeld');
  }

  const grantablePermissionCodes = new Set(
    await resolveGrantablePermissionCodes({
      authorizationService: options.authorizationService,
      permissionRepository: options.permissionRepository,
      callerUserPublicId: options.callerUserPublicId,
      organizationPublicId: options.organizationPublicId,
    }),
  );

  for (const permissionCode of options.requestedPermissionCodes) {
    if (!grantablePermissionCodes.has(permissionCode)) {
      throw new ForbiddenError('errors:cannotGrantPermissionNotHeld');
    }
  }
}

/**
 * The permission codes a user may grant in the organization right now: the permission catalog
 * limited to the codes the user holds there, sorted.
 *
 * @remarks
 * - **Algorithm:** reads the catalog (`PermissionRepository.findAll`, never the catalog memo), then
 *   the user's held codes straight from the database — sec-r5-L3: never the 5-minute Redis cache,
 *   so a code revoked from the user seconds ago is not still grantable during the stale window —
 *   and keeps the held codes that are in the catalog, sorted and without repeats.
 * - **Failure modes:** database errors surface to the caller.
 * - **Notes:** the one source of "what this user may grant": {@link assertCallerCanGrantPermissionCodes}
 *   checks a requested list against it, and an API key created without `scopes` gets exactly this
 *   list (change-sign-in AK4). The list can be empty; a caller that must never grant nothing
 *   refuses that itself.
 */
export async function resolveGrantablePermissionCodes(options: {
  authorizationService: AuthorizationService;
  permissionRepository: PermissionRepository;
  callerUserPublicId: string;
  organizationPublicId: string;
}): Promise<string[]> {
  const catalogRows = await options.permissionRepository.findAll();
  const knownPermissionCodes = new Set(catalogRows.map((row) => row.code));
  const callerPermissionCodes =
    await options.authorizationService.resolveUserOrganizationPermissionsFromDatabase({
      userPublicId: options.callerUserPublicId,
      organizationPublicId: options.organizationPublicId,
    });
  return [...new Set(callerPermissionCodes)]
    .filter((permissionCode) => knownPermissionCodes.has(permissionCode))
    .sort((left, right) => left.localeCompare(right));
}

/**
 * Ensures the caller holds every permission of the member it is about to suspend, reactivate,
 * re-role or remove — a membership manager acts only on members whose role is a subset of its own.
 *
 * @remarks
 * - **Why:** without it a `membership:manage` holder could suspend or remove an Admin (or anyone
 *   holding permissions they lack), locking out the people above them. The owner is protected
 *   separately and is never reachable here.
 * - **Algorithm:** a user caller's held set is read from the database, not the permission cache
 *   (a just-revoked permission must not still count); an API key's held set is its scopes. A
 *   member with no permissions is reachable by any manager.
 * - **Failure modes:** `ForbiddenError('errors:cannotManageMemberWithPermissionsNotHeld')` when
 *   the member holds a permission the caller does not.
 */
export async function assertCallerHoldsMemberPermissionCodes(options: {
  authorizationService: AuthorizationService;
  callerUserPublicId: string | undefined;
  callerApiKeyScopes: readonly string[] | undefined;
  organizationPublicId: string;
  memberPermissionCodes: readonly string[];
}): Promise<void> {
  if (options.memberPermissionCodes.length === 0) return;
  let held: readonly string[] = options.callerApiKeyScopes ?? [];
  if (options.callerApiKeyScopes === undefined && options.callerUserPublicId) {
    held = await options.authorizationService.resolveUserOrganizationPermissionsFromDatabase({
      userPublicId: options.callerUserPublicId,
      organizationPublicId: options.organizationPublicId,
    });
  }
  const heldSet = new Set(held);
  if (options.memberPermissionCodes.some((permissionCode) => !heldSet.has(permissionCode))) {
    throw new ForbiddenError('errors:cannotManageMemberWithPermissionsNotHeld');
  }
}

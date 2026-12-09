import { describe, expect, it, vi } from 'vitest';
import { ForbiddenError } from '@/shared/errors/index.js';
import {
  assertCallerCanGrantPermissionCodes,
  resolveGrantablePermissionCodes,
} from '@/domains/tenancy/sub-domains/permission/assert-grantable-permissions.util.js';

/** The permission catalog this suite pretends the database holds. */
const CATALOG_CODES = [
  'api-key:manage',
  'api-key:read',
  'organization:delete',
  'organization:read',
];

function buildCollaborators(heldCodes: string[]) {
  const authorizationService = {
    resolveUserOrganizationPermissionsFromDatabase: vi.fn().mockResolvedValue(heldCodes),
  };
  const permissionRepository = {
    findAll: vi.fn().mockResolvedValue(CATALOG_CODES.map((code) => ({ code }))),
  };
  return {
    authorizationService,
    permissionRepository,
    collaborators: {
      authorizationService: authorizationService as never,
      permissionRepository: permissionRepository as never,
    },
  };
}

describe('resolveGrantablePermissionCodes (change-sign-in AK4)', () => {
  it('returns the catalog limited to what the caller holds, sorted and without repeats', async () => {
    const { collaborators, authorizationService } = buildCollaborators([
      'organization:read',
      'api-key:manage',
      'not-in-catalog:anything',
      'api-key:manage',
    ]);

    const grantable = await resolveGrantablePermissionCodes({
      ...collaborators,
      callerUserPublicId: 'usr_caller',
      organizationPublicId: 'org_active',
    });

    expect(grantable).toEqual(['api-key:manage', 'organization:read']);
    // Read straight from the database, never the five-minute permission cache (sec-r5-L3).
    expect(
      authorizationService.resolveUserOrganizationPermissionsFromDatabase,
    ).toHaveBeenCalledWith({ userPublicId: 'usr_caller', organizationPublicId: 'org_active' });
  });

  it('returns an empty list for a caller who holds nothing in the catalog', async () => {
    const { collaborators } = buildCollaborators(['not-in-catalog:anything']);

    await expect(
      resolveGrantablePermissionCodes({
        ...collaborators,
        callerUserPublicId: 'usr_caller',
        organizationPublicId: 'org_active',
      }),
    ).resolves.toEqual([]);
  });
});

describe('assertCallerCanGrantPermissionCodes over the grantable set', () => {
  it('passes a request fully inside the grantable set', async () => {
    const { collaborators } = buildCollaborators(['api-key:read', 'organization:read']);

    await expect(
      assertCallerCanGrantPermissionCodes({
        ...collaborators,
        callerUserPublicId: 'usr_caller',
        organizationPublicId: 'org_active',
        requestedPermissionCodes: ['organization:read'],
      }),
    ).resolves.toBeUndefined();
  });

  it('refuses a held code missing from the catalog and a catalog code the caller lacks', async () => {
    const { collaborators } = buildCollaborators(['organization:read', 'invented:code']);

    for (const requested of ['invented:code', 'organization:delete']) {
      await expect(
        assertCallerCanGrantPermissionCodes({
          ...collaborators,
          callerUserPublicId: 'usr_caller',
          organizationPublicId: 'org_active',
          requestedPermissionCodes: [requested],
        }),
      ).rejects.toBeInstanceOf(ForbiddenError);
    }
  });

  it('refuses a caller with no acting user (an API key) without reading anything', async () => {
    const { collaborators, permissionRepository } = buildCollaborators(['organization:read']);

    await expect(
      assertCallerCanGrantPermissionCodes({
        ...collaborators,
        callerUserPublicId: undefined,
        organizationPublicId: 'org_active',
        requestedPermissionCodes: ['organization:read'],
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(permissionRepository.findAll).not.toHaveBeenCalled();
  });
});

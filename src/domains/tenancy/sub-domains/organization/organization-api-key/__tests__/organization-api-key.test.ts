import { randomUUID } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createTestApp } from '@/tests/helpers/test-app.js';
import {
  injectAuthenticated,
  injectUnauthenticated,
} from '@/tests/helpers/test-http-inject.helper.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { generateTestToken, generateTestTokenAndSession } from '@/tests/helpers/test-auth.js';
import { seedRecentStepUpForTestUser } from '@/tests/helpers/test-step-up.helper.js';
import {
  seedPermissions,
  createRoleWithPermissions,
  createMembership,
} from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { TENANCY_PERMISSIONS } from '@/domains/tenancy/tenancy.permissions.js';
import type { StepUpFactor } from '@/shared/utils/auth/recent-step-up.util.js';
import enErrors from '@/shared/locales/en/errors.json' with { type: 'json' };
import type { FastifyInstance } from 'fastify';

const TENANCY_PERMISSION_CODES = Object.values(TENANCY_PERMISSIONS);

type ErrorBody = { error: { reason?: string; detail?: string } };
type ApiKeyWithSecretBody = {
  data: { api_key: { id: string; scopes: string[] }; raw_key: string };
};

/** Permissions needed to create API keys whose scopes include `api-key:read`. */
const API_KEY_MANAGER_WITH_READ_GRANT = [
  TENANCY_PERMISSIONS.API_KEY_MANAGE,
  TENANCY_PERMISSIONS.API_KEY_READ,
];

describe('Tenancy Organization API Key Sub-Domain — Integration', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    const { app: testApplication } = await createTestApp();
    app = testApplication;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedPermissions(TENANCY_PERMISSION_CODES);
  });

  /**
   * A member holding `permissionCodes`, signed in on one session. `stepUpFactor` opens that
   * session's re-sign-in window with the factor (`undefined` leaves it closed).
   */
  async function createOrganizationContext({
    permissionCodes,
    stepUpFactor,
  }: {
    permissionCodes: string[];
    stepUpFactor: StepUpFactor | undefined;
  }) {
    const uniqueSuffix = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const user = await createTestUser({ email: `api-key-${uniqueSuffix}@test.com` });
    const organization = await createTestOrganization({ ownerUserId: user.id });
    const role = await createRoleWithPermissions({
      organizationId: organization.id,
      permissionCodes,
    });
    await createMembership({
      userId: user.id,
      organizationId: organization.id,
      roleId: role.id,
    });
    // Flat tenancy routes resolve the organization from the JWT `org` claim.
    const { token, sessionPublicId } = await generateTestTokenAndSession({
      userId: user.public_id,
      organizationPublicId: organization.public_id,
    });
    if (stepUpFactor) {
      await seedRecentStepUpForTestUser(user.public_id, sessionPublicId, stepUpFactor);
    }
    return { user, organization, role, token, sessionPublicId };
  }

  /** A member holding `permissionCodes`, with a strong re-sign-in (`mfa`) on this session — create and rotate need one (AK1). */
  async function createAuthorizedOrganizationContext(permissionCodes: string[]) {
    return createOrganizationContext({ permissionCodes, stepUpFactor: 'mfa' });
  }

  const API_KEYS_COLLECTION_PATH = '/api/v1/tenancy/organization/api-keys';

  function apiKeysResourcePath(apiKeyPublicId: string) {
    return `/api/v1/tenancy/organization/api-keys/${apiKeyPublicId}`;
  }

  async function expectApiKeyNotFound(apiKeyPublicId: string, token: string): Promise<void> {
    await expect
      .poll(
        async () => {
          const response = await injectAuthenticated(app, {
            url: apiKeysResourcePath(apiKeyPublicId),
            token,
          });
          return response.statusCode;
        },
        { timeout: 3000, interval: 25 },
      )
      .toBe(404);
  }

  describe('GET /api/v1/tenancy/organization/api-keys', () => {
    it('should return 401 without authentication', async () => {
      const response = await injectUnauthenticated(app, {
        url: API_KEYS_COLLECTION_PATH,
      });
      expect(response.statusCode).toBe(401);
    });

    it('should return 403 without api key read permission', async () => {
      const { token } = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.API_KEY_MANAGE,
      ]);

      const response = await injectAuthenticated(app, {
        url: API_KEYS_COLLECTION_PATH,
        token,
      });
      expect(response.statusCode).toBe(403);
    });

    it('should return api keys with read permission', async () => {
      const { token } = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.API_KEY_READ,
        TENANCY_PERMISSIONS.API_KEY_MANAGE,
      ]);

      const response = await injectAuthenticated(app, {
        url: API_KEYS_COLLECTION_PATH,
        token,
      });
      expect(response.statusCode).toBe(200);
      const body = response.json() as { data: unknown };
      expect(Array.isArray(body.data)).toBe(true);
    });
  });

  describe('GET /api/v1/tenancy/organization/api-keys/:api_key_id', () => {
    it('should return 401 without authentication', async () => {
      const response = await injectUnauthenticated(app, {
        url: apiKeysResourcePath('some-key-id'),
      });
      expect(response.statusCode).toBe(401);
    });

    it('should return 403 without api key read permission', async () => {
      const { token } = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.API_KEY_MANAGE,
      ]);

      const response = await injectAuthenticated(app, {
        url: apiKeysResourcePath('some-key-id'),
        token,
      });
      expect(response.statusCode).toBe(403);
    });

    it('should return 404 for non-existent api key', async () => {
      const { token } = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.API_KEY_READ,
        TENANCY_PERMISSIONS.API_KEY_MANAGE,
      ]);

      const response = await injectAuthenticated(app, {
        url: apiKeysResourcePath('key_yyyyyyyyyyyyyyyyyyyyy'),
        token,
      });
      expect(response.statusCode).toBe(404);
    });

    it('should return api key by public id', async () => {
      const { token } = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.API_KEY_READ,
        TENANCY_PERMISSIONS.API_KEY_MANAGE,
      ]);

      const created = await injectAuthenticated(app, {
        method: 'POST',
        url: API_KEYS_COLLECTION_PATH,
        token,
        payload: { name: 'Listing Test Key', scopes: ['api-key:read'], expires_in_days: 365 },
      });
      expect(created.statusCode).toBe(200);
      const createdBody = created.json() as { data: { api_key: { id: string } } };
      const apiKeyPublicId = createdBody.data.api_key.id;

      const response = await injectAuthenticated(app, {
        url: apiKeysResourcePath(apiKeyPublicId),
        token,
      });
      expect(response.statusCode).toBe(200);
      const body = response.json() as { data: { id: string; name: string } };
      expect(body.data).toHaveProperty('id', apiKeyPublicId);
      expect(body.data).toHaveProperty('name', 'Listing Test Key');
    });
  });

  describe('POST /api/v1/tenancy/organization/api-keys', () => {
    it('should return 401 without authentication', async () => {
      const response = await injectUnauthenticated(app, {
        method: 'POST',
        url: API_KEYS_COLLECTION_PATH,
        payload: { name: 'Test' },
      });
      expect(response.statusCode).toBe(401);
    });

    it('should return 403 without api key manage permission', async () => {
      const { token } = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.API_KEY_READ,
      ]);

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: API_KEYS_COLLECTION_PATH,
        token,
        payload: { name: 'Test', scopes: ['organization:read'] },
      });
      expect(response.statusCode).toBe(403);
    });

    it('should return 400 when name is missing', async () => {
      const { token } = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.API_KEY_MANAGE,
      ]);

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: API_KEYS_COLLECTION_PATH,
        token,
        payload: {},
      });
      expect(response.statusCode).toBe(400);
    });

    it('should return 400 when name is empty', async () => {
      const { token } = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.API_KEY_MANAGE,
      ]);

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: API_KEYS_COLLECTION_PATH,
        token,
        payload: { name: '' },
      });
      expect(response.statusCode).toBe(400);
    });

    it('should return 400 when body contains unknown keys', async () => {
      const { token } = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.API_KEY_MANAGE,
      ]);

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: API_KEYS_COLLECTION_PATH,
        token,
        payload: { name: 'Valid Key', unexpected: true },
      });
      expect(response.statusCode).toBe(400);
    });

    it('should create api key when manage permission is granted', async () => {
      const { token } = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.API_KEY_MANAGE,
      ]);

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: API_KEYS_COLLECTION_PATH,
        token,
        payload: { name: 'New Key', scopes: ['api-key:manage'], expires_in_days: 30 },
      });
      expect(response.statusCode).toBe(200);
      const body = response.json() as {
        data: { api_key: { name: string }; raw_key: string };
      };
      expect(body.data.api_key).toHaveProperty('name', 'New Key');
      expect(body.data.raw_key).toMatch(/^ak_/);
    });
  });

  describe('PATCH /api/v1/tenancy/organization/api-keys/:api_key_id', () => {
    it('should return 401 without authentication', async () => {
      const response = await injectUnauthenticated(app, {
        method: 'PATCH',
        url: apiKeysResourcePath('some-key-id'),
        payload: { name: 'Renamed' },
      });
      expect(response.statusCode).toBe(401);
    });

    it('should return 403 without api key manage permission', async () => {
      const managerContext = await createAuthorizedOrganizationContext(
        API_KEY_MANAGER_WITH_READ_GRANT,
      );
      const createResponse = await injectAuthenticated(app, {
        method: 'POST',
        url: API_KEYS_COLLECTION_PATH,
        token: managerContext.token,
        payload: { name: 'Owned By Manager', scopes: ['api-key:read'] },
      });
      expect(createResponse.statusCode).toBe(200);
      const createBody = createResponse.json() as { data: { api_key: { id: string } } };
      const apiKeyPublicId = createBody.data.api_key.id;

      const readOnlyUser = await createTestUser({
        email: 'api-key-read-only-patch@test.com',
      });
      const readOnlyRole = await createRoleWithPermissions({
        organizationId: managerContext.organization.id,
        permissionCodes: [TENANCY_PERMISSIONS.API_KEY_READ],
      });
      await createMembership({
        userId: readOnlyUser.id,
        organizationId: managerContext.organization.id,
        roleId: readOnlyRole.id,
      });
      const readOnlyToken = await generateTestToken({
        userId: readOnlyUser.public_id,
        organizationPublicId: managerContext.organization.public_id,
      });

      const patchResponse = await injectAuthenticated(app, {
        method: 'PATCH',
        url: apiKeysResourcePath(apiKeyPublicId),
        token: readOnlyToken,
        payload: { name: 'Should Fail' },
      });
      expect(patchResponse.statusCode).toBe(403);
    });

    it('should return 400 when status value is invalid', async () => {
      const { token } = await createAuthorizedOrganizationContext(API_KEY_MANAGER_WITH_READ_GRANT);

      const createResponse = await injectAuthenticated(app, {
        method: 'POST',
        url: API_KEYS_COLLECTION_PATH,
        token,
        payload: { name: 'Patch Status Key', scopes: ['api-key:read'] },
      });
      expect(createResponse.statusCode).toBe(200);
      const createBody = createResponse.json() as { data: { api_key: { id: string } } };
      const apiKeyPublicId = createBody.data.api_key.id;

      const response = await injectAuthenticated(app, {
        method: 'PATCH',
        url: apiKeysResourcePath(apiKeyPublicId),
        token,
        payload: { status: 'INVALID_STATUS' },
      });
      expect(response.statusCode).toBe(400);
    });

    it('should update api key with manage permission', async () => {
      const { token } = await createAuthorizedOrganizationContext(API_KEY_MANAGER_WITH_READ_GRANT);

      const createResponse = await injectAuthenticated(app, {
        method: 'POST',
        url: API_KEYS_COLLECTION_PATH,
        token,
        payload: { name: 'Before Rename', scopes: ['api-key:read'] },
      });
      expect(createResponse.statusCode).toBe(200);
      const createBody = createResponse.json() as { data: { api_key: { id: string } } };
      const apiKeyPublicId = createBody.data.api_key.id;

      const patchResponse = await injectAuthenticated(app, {
        method: 'PATCH',
        url: apiKeysResourcePath(apiKeyPublicId),
        token,
        payload: { name: 'After Rename', status: 'REVOKED' },
      });
      expect(patchResponse.statusCode).toBe(200);
      const patchBody = patchResponse.json() as { data: { name: string; status: string } };
      expect(patchBody.data.name).toBe('After Rename');
      expect(patchBody.data.status).toBe('REVOKED');
    });
  });

  describe('DELETE /api/v1/tenancy/organization/api-keys/:api_key_id', () => {
    it('should return 401 without authentication', async () => {
      const response = await injectUnauthenticated(app, {
        method: 'DELETE',
        url: apiKeysResourcePath('some-key-id'),
      });
      expect(response.statusCode).toBe(401);
    });

    it('should return 403 without api key manage permission', async () => {
      const managerContext = await createAuthorizedOrganizationContext(
        API_KEY_MANAGER_WITH_READ_GRANT,
      );
      const createResponse = await injectAuthenticated(app, {
        method: 'POST',
        url: API_KEYS_COLLECTION_PATH,
        token: managerContext.token,
        payload: { name: 'Deletion Target', scopes: ['api-key:read'] },
      });
      expect(createResponse.statusCode).toBe(200);
      const createBody = createResponse.json() as { data: { api_key: { id: string } } };
      const apiKeyPublicId = createBody.data.api_key.id;

      const readOnlyUser = await createTestUser({
        email: 'api-key-read-only-delete@test.com',
      });
      const readOnlyRole = await createRoleWithPermissions({
        organizationId: managerContext.organization.id,
        permissionCodes: [TENANCY_PERMISSIONS.API_KEY_READ],
      });
      await createMembership({
        userId: readOnlyUser.id,
        organizationId: managerContext.organization.id,
        roleId: readOnlyRole.id,
      });
      const readOnlyToken = await generateTestToken({
        userId: readOnlyUser.public_id,
        organizationPublicId: managerContext.organization.public_id,
      });

      const deleteResponse = await injectAuthenticated(app, {
        method: 'DELETE',
        url: apiKeysResourcePath(apiKeyPublicId),
        token: readOnlyToken,
      });
      expect(deleteResponse.statusCode).toBe(403);
    });

    it('should return 404 when api key does not exist', async () => {
      const { token } = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.API_KEY_MANAGE,
      ]);

      const response = await injectAuthenticated(app, {
        method: 'DELETE',
        url: apiKeysResourcePath('key_yyyyyyyyyyyyyyyyyyyyy'),
        token,
      });
      expect(response.statusCode).toBe(404);
    });

    it('should delete api key when manage permission is granted', async () => {
      const { token } = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.API_KEY_READ,
        TENANCY_PERMISSIONS.API_KEY_MANAGE,
      ]);

      const createResponse = await injectAuthenticated(app, {
        method: 'POST',
        url: API_KEYS_COLLECTION_PATH,
        token,
        payload: { name: 'To Delete', scopes: ['api-key:read'] },
      });
      expect(createResponse.statusCode).toBe(200);
      const createBody = createResponse.json() as { data: { api_key: { id: string } } };
      const apiKeyPublicId = createBody.data.api_key.id;

      const deleteResponse = await injectAuthenticated(app, {
        method: 'DELETE',
        url: apiKeysResourcePath(apiKeyPublicId),
        token,
      });
      expect(deleteResponse.statusCode).toBe(204);

      const listAfterDelete = await injectAuthenticated(app, {
        url: API_KEYS_COLLECTION_PATH,
        token,
      });
      expect(listAfterDelete.statusCode).toBe(200);
      const listBody = listAfterDelete.json() as { data: Array<{ id: string }> };
      const listedIds = listBody.data.map((row) => row.id);
      expect(listedIds).not.toContain(apiKeyPublicId);

      await expectApiKeyNotFound(apiKeyPublicId, token);
    });
  });

  describe('POST /api/v1/tenancy/organization/api-keys/:api_key_id/rotate', () => {
    it('should return 401 without authentication', async () => {
      const response = await injectUnauthenticated(app, {
        method: 'POST',
        url: `${apiKeysResourcePath('some-key-id')}/rotate`,
      });
      expect(response.statusCode).toBe(401);
    });

    it('should return 403 without api key manage permission', async () => {
      const managerContext = await createAuthorizedOrganizationContext(
        API_KEY_MANAGER_WITH_READ_GRANT,
      );
      const createResponse = await injectAuthenticated(app, {
        method: 'POST',
        url: API_KEYS_COLLECTION_PATH,
        token: managerContext.token,
        payload: { name: 'Rotate Protected', scopes: ['api-key:read'] },
      });
      expect(createResponse.statusCode).toBe(200);
      const createBody = createResponse.json() as { data: { api_key: { id: string } } };
      const apiKeyPublicId = createBody.data.api_key.id;

      const readOnlyUser = await createTestUser({
        email: 'api-key-read-only-rotate@test.com',
      });
      const readOnlyRole = await createRoleWithPermissions({
        organizationId: managerContext.organization.id,
        permissionCodes: [TENANCY_PERMISSIONS.API_KEY_READ],
      });
      await createMembership({
        userId: readOnlyUser.id,
        organizationId: managerContext.organization.id,
        roleId: readOnlyRole.id,
      });
      const readOnlyToken = await generateTestToken({
        userId: readOnlyUser.public_id,
        organizationPublicId: managerContext.organization.public_id,
      });

      const rotateResponse = await injectAuthenticated(app, {
        method: 'POST',
        url: `${apiKeysResourcePath(apiKeyPublicId)}/rotate`,
        token: readOnlyToken,
      });
      expect(rotateResponse.statusCode).toBe(403);
    });

    it('should return 404 when api key does not exist', async () => {
      const { token } = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.API_KEY_MANAGE,
      ]);

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: `${apiKeysResourcePath('key_yyyyyyyyyyyyyyyyyyyyy')}/rotate`,
        token,
      });
      expect(response.statusCode).toBe(404);
    });

    it('should rotate api key and return raw key payload', async () => {
      const { token } = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.API_KEY_READ,
        TENANCY_PERMISSIONS.API_KEY_MANAGE,
      ]);

      const createResponse = await injectAuthenticated(app, {
        method: 'POST',
        url: API_KEYS_COLLECTION_PATH,
        token,
        payload: { name: 'Rotation Source', scopes: ['api-key:read'] },
      });
      expect(createResponse.statusCode).toBe(200);
      const createBody = createResponse.json() as {
        data: { raw_key: string; api_key: { id: string } };
      };
      const firstRawKey = createBody.data.raw_key;
      const apiKeyPublicIdBeforeRotation = createBody.data.api_key.id;

      const rotateResponse = await injectAuthenticated(app, {
        method: 'POST',
        url: `${apiKeysResourcePath(apiKeyPublicIdBeforeRotation)}/rotate`,
        token,
      });
      expect(rotateResponse.statusCode).toBe(200);
      const rotateBody = rotateResponse.json() as {
        data: { raw_key: string; api_key: { id: string; name: string } };
      };
      expect(rotateBody.data.raw_key).toMatch(/^ak_/);
      expect(rotateBody.data.raw_key).not.toBe(firstRawKey);
      expect(rotateBody.data.api_key.name).toBe('Rotation Source');

      const apiKeyPublicIdAfterRotation = rotateBody.data.api_key.id;
      expect(apiKeyPublicIdAfterRotation).not.toBe(apiKeyPublicIdBeforeRotation);

      const listAfterRotate = await injectAuthenticated(app, {
        url: API_KEYS_COLLECTION_PATH,
        token,
      });
      expect(listAfterRotate.statusCode).toBe(200);
      const listBody = listAfterRotate.json() as { data: Array<{ id: string }> };
      const listedIdsAfterRotate = listBody.data.map((row) => row.id);
      expect(listedIdsAfterRotate).not.toContain(apiKeyPublicIdBeforeRotation);
      expect(listedIdsAfterRotate).toContain(apiKeyPublicIdAfterRotation);

      await expectApiKeyNotFound(apiKeyPublicIdBeforeRotation, token);

      const rotatedKeyLookup = await injectAuthenticated(app, {
        url: apiKeysResourcePath(apiKeyPublicIdAfterRotation),
        token,
      });
      expect(rotatedKeyLookup.statusCode).toBe(200);
    });

    it('rejects concurrent rotations of the same key: one replacement, rest 4xx, no 5xx', async () => {
      const { token } = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.API_KEY_READ,
        TENANCY_PERMISSIONS.API_KEY_MANAGE,
      ]);

      const createResponse = await injectAuthenticated(app, {
        method: 'POST',
        url: API_KEYS_COLLECTION_PATH,
        token,
        payload: { name: 'Concurrent Rotation Source', scopes: ['api-key:read'] },
      });
      expect(createResponse.statusCode).toBe(200);
      const apiKeyPublicId = (createResponse.json() as { data: { api_key: { id: string } } }).data
        .api_key.id;

      const rotateOnce = () =>
        injectAuthenticated(app, {
          method: 'POST',
          url: `${apiKeysResourcePath(apiKeyPublicId)}/rotate`,
          token,
        }).then((response) => response.statusCode);

      // A single rotate must yield exactly one replacement. Without the atomic soft-delete guard,
      // all four requests find the live key, all soft-delete it, and all mint a replacement — four
      // keys for one rotation. With the guard, exactly one wins; the losers are a 4xx (404 if the
      // key was already retired by the time they look it up, 409 if they lose the soft-delete race
      // — both are timing-dependent, so we assert the invariant, not the exact split).
      const statuses = await Promise.all([rotateOnce(), rotateOnce(), rotateOnce(), rotateOnce()]);
      expect(statuses.filter((status) => status >= 500)).toHaveLength(0);
      expect(statuses.filter((status) => status === 200)).toHaveLength(1);
      expect(statuses.filter((status) => status >= 400 && status < 500)).toHaveLength(3);

      // Exactly one active key remains (the single replacement); the original is retired. Without
      // the guard this list would hold four replacements.
      const listAfter = await injectAuthenticated(app, {
        url: API_KEYS_COLLECTION_PATH,
        token,
      });
      expect(listAfter.statusCode).toBe(200);
      const activeKeys = (listAfter.json() as { data: Array<{ id: string }> }).data;
      expect(activeKeys).toHaveLength(1);
      expect(activeKeys[0]?.id).not.toBe(apiKeyPublicId);
    });
  });

  // change-sign-in § 6 (AC-9): creating or rotating a key needs a strong re-sign-in on this session.
  describe('strong re-sign-in on create and rotate (AK1–AK3)', () => {
    /** The refusal every strong route gives: the strongStepUpRequired detail and no `reason`. */
    function expectStrongStepUpRefusal(response: { statusCode: number; body: string }) {
      expect(response.statusCode, response.body).toBe(403);
      const error = (JSON.parse(response.body) as ErrorBody).error;
      expect(['errors:strongStepUpRequired', enErrors.strongStepUpRequired]).toContain(
        error.detail,
      );
      expect(error.reason).toBeUndefined();
    }

    it('refuses a create without any re-sign-in (403 strongStepUpRequired, no reason)', async () => {
      const { token } = await createOrganizationContext({
        permissionCodes: [TENANCY_PERMISSIONS.API_KEY_MANAGE],
        stepUpFactor: undefined,
      });

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: API_KEYS_COLLECTION_PATH,
        token,
        payload: { name: 'No Re-sign-in', scopes: ['api-key:manage'] },
      });
      expectStrongStepUpRefusal(response);
    });

    it.each(['provisional_mfa', 'provisional_passkey'] as const)(
      'refuses a create under a weak %s window',
      async (stepUpFactor) => {
        const { token } = await createOrganizationContext({
          permissionCodes: [TENANCY_PERMISSIONS.API_KEY_MANAGE],
          stepUpFactor,
        });

        const response = await injectAuthenticated(app, {
          method: 'POST',
          url: API_KEYS_COLLECTION_PATH,
          token,
          payload: { name: 'Weak Re-sign-in', scopes: ['api-key:manage'] },
        });
        expectStrongStepUpRefusal(response);
      },
    );

    it.each(['mfa', 'passkey', 'email_code'] as const)(
      'creates as before under a strong %s window',
      async (stepUpFactor) => {
        const { token } = await createOrganizationContext({
          permissionCodes: [TENANCY_PERMISSIONS.API_KEY_MANAGE],
          stepUpFactor,
        });

        const response = await injectAuthenticated(app, {
          method: 'POST',
          url: API_KEYS_COLLECTION_PATH,
          token,
          payload: { name: 'Strong Re-sign-in', scopes: ['api-key:manage'] },
        });
        expect(response.statusCode, response.body).toBe(200);
        const body = response.json() as ApiKeyWithSecretBody;
        expect(body.data.raw_key).toMatch(/^ak_/);
        expect(body.data.api_key.scopes).toEqual(['api-key:manage']);
      },
    );

    it('answers missing_permission before asking for a re-sign-in', async () => {
      const { token } = await createOrganizationContext({
        permissionCodes: [TENANCY_PERMISSIONS.API_KEY_READ],
        stepUpFactor: undefined,
      });

      const create = await injectAuthenticated(app, {
        method: 'POST',
        url: API_KEYS_COLLECTION_PATH,
        token,
        payload: { name: 'No Permission', scopes: ['api-key:read'] },
      });
      const rotate = await injectAuthenticated(app, {
        method: 'POST',
        url: `${apiKeysResourcePath('key_yyyyyyyyyyyyyyyyyyyyy')}/rotate`,
        token,
      });
      for (const response of [create, rotate]) {
        expect(response.statusCode, response.body).toBe(403);
        expect((response.json() as ErrorBody).error.reason).toBe('missing_permission');
      }
    });

    it('keeps the same X-Idempotency-Key usable after a refused re-sign-in', async () => {
      const { user, token, sessionPublicId } = await createOrganizationContext({
        permissionCodes: [TENANCY_PERMISSIONS.API_KEY_MANAGE],
        stepUpFactor: undefined,
      });
      const idempotencyKey = `api-key-retry-${randomUUID()}`;
      const createWithKey = () =>
        injectAuthenticated(app, {
          method: 'POST',
          url: API_KEYS_COLLECTION_PATH,
          token,
          headers: { 'x-idempotency-key': idempotencyKey },
          payload: { name: 'Retried Key', scopes: ['api-key:manage'] },
        });

      expectStrongStepUpRefusal(await createWithKey());

      await seedRecentStepUpForTestUser(user.public_id, sessionPublicId, 'mfa');
      const retried = await createWithKey();
      expect(retried.statusCode, retried.body).toBe(200);
      expect(retried.headers['x-idempotency-replay']).toBeUndefined();
      expect((retried.json() as ApiKeyWithSecretBody).data.raw_key).toMatch(/^ak_/);
    });

    it('refuses a rotate without a re-sign-in or under a weak window; a strong one rotates', async () => {
      const owner = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.API_KEY_READ,
        TENANCY_PERMISSIONS.API_KEY_MANAGE,
      ]);
      const created = await injectAuthenticated(app, {
        method: 'POST',
        url: API_KEYS_COLLECTION_PATH,
        token: owner.token,
        payload: { name: 'Rotate Target', scopes: ['api-key:read'] },
      });
      expect(created.statusCode, created.body).toBe(200);
      const { api_key: apiKey, raw_key: firstRawKey } = (created.json() as ApiKeyWithSecretBody)
        .data;

      // A second session of the same person: the window is per session, and this one has none yet.
      const other = await generateTestTokenAndSession({
        userId: owner.user.public_id,
        organizationPublicId: owner.organization.public_id,
      });
      const rotate = () =>
        injectAuthenticated(app, {
          method: 'POST',
          url: `${apiKeysResourcePath(apiKey.id)}/rotate`,
          token: other.token,
        });

      expectStrongStepUpRefusal(await rotate());
      await seedRecentStepUpForTestUser(
        owner.user.public_id,
        other.sessionPublicId,
        'provisional_passkey',
      );
      expectStrongStepUpRefusal(await rotate());

      await seedRecentStepUpForTestUser(owner.user.public_id, other.sessionPublicId, 'passkey');
      const rotated = await rotate();
      expect(rotated.statusCode, rotated.body).toBe(200);
      const rotatedBody = (rotated.json() as ApiKeyWithSecretBody).data;
      expect(rotatedBody.raw_key).not.toBe(firstRawKey);
      // Rotation keeps the old key's scopes (AK6).
      expect(rotatedBody.api_key.scopes).toEqual(['api-key:read']);
    });

    it('refuses an API-key caller on create and rotate with 401, even holding api-key:manage', async () => {
      const { token } = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.API_KEY_READ,
        TENANCY_PERMISSIONS.API_KEY_MANAGE,
      ]);
      const managerKey = await injectAuthenticated(app, {
        method: 'POST',
        url: API_KEYS_COLLECTION_PATH,
        token,
        payload: {
          name: 'Manager Key',
          scopes: [TENANCY_PERMISSIONS.API_KEY_READ, TENANCY_PERMISSIONS.API_KEY_MANAGE],
        },
      });
      expect(managerKey.statusCode, managerKey.body).toBe(200);
      const { api_key: apiKey, raw_key: rawKey } = (managerKey.json() as ApiKeyWithSecretBody).data;

      const create = await app.inject({
        method: 'POST',
        url: API_KEYS_COLLECTION_PATH,
        headers: { 'x-api-key': rawKey, 'x-idempotency-key': `api-key-caller-${randomUUID()}` },
        payload: { name: 'Minted By A Key', scopes: [TENANCY_PERMISSIONS.API_KEY_READ] },
      });
      expect(create.statusCode, create.body).toBe(401);

      const rotate = await app.inject({
        method: 'POST',
        url: `${apiKeysResourcePath(apiKey.id)}/rotate`,
        headers: { 'x-api-key': rawKey },
      });
      expect(rotate.statusCode, rotate.body).toBe(401);
    });
  });

  // change-sign-in § 6 (AC-10): `scopes` left out → everything the creator may grant now.
  describe('default scopes on create (AK4, AK5)', () => {
    async function createWithoutScopes(token: string) {
      return injectAuthenticated(app, {
        method: 'POST',
        url: API_KEYS_COLLECTION_PATH,
        token,
        payload: { name: 'Default Scopes Key' },
      });
    }

    it('gives a creator holding every tenancy permission exactly those codes, and returns them', async () => {
      const { token } = await createAuthorizedOrganizationContext(TENANCY_PERMISSION_CODES);

      const response = await createWithoutScopes(token);
      expect(response.statusCode, response.body).toBe(200);
      const { api_key: apiKey } = (response.json() as ApiKeyWithSecretBody).data;
      const expectedScopes = [...new Set(TENANCY_PERMISSION_CODES)].sort((left, right) =>
        left.localeCompare(right),
      );
      expect(apiKey.scopes).toEqual(expectedScopes);

      // What was stored is what was returned: the read route serves the stored codes.
      const stored = await injectAuthenticated(app, { url: apiKeysResourcePath(apiKey.id), token });
      expect(stored.statusCode).toBe(200);
      expect((stored.json() as { data: { scopes: string[] } }).data.scopes).toEqual(expectedScopes);
    });

    it('gives a narrower role only what it holds — never a code the creator lacks', async () => {
      const heldCodes = [
        TENANCY_PERMISSIONS.API_KEY_MANAGE,
        TENANCY_PERMISSIONS.API_KEY_READ,
        TENANCY_PERMISSIONS.ORGANIZATION_READ,
      ];
      const { token } = await createAuthorizedOrganizationContext(heldCodes);

      const response = await createWithoutScopes(token);
      expect(response.statusCode, response.body).toBe(200);
      const { api_key: apiKey } = (response.json() as ApiKeyWithSecretBody).data;
      expect(apiKey.scopes).toEqual(
        [...heldCodes].sort((left, right) => left.localeCompare(right)),
      );
      expect(apiKey.scopes).not.toContain(TENANCY_PERMISSIONS.ORGANIZATION_DELETE);
    });

    it.each([
      ['an empty list', []],
      ['null', null],
    ])('refuses scopes sent as %s (400)', async (_label, scopes) => {
      const { token } = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.API_KEY_MANAGE,
      ]);

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: API_KEYS_COLLECTION_PATH,
        token,
        payload: { name: 'Invalid Scopes', scopes },
      });
      expect(response.statusCode, response.body).toBe(400);
    });

    it('returns scopes on every API-key answer (list, get, update, rotate)', async () => {
      const { token } = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.API_KEY_READ,
        TENANCY_PERMISSIONS.API_KEY_MANAGE,
      ]);
      const created = await injectAuthenticated(app, {
        method: 'POST',
        url: API_KEYS_COLLECTION_PATH,
        token,
        payload: { name: 'Scoped Key', scopes: ['api-key:read'] },
      });
      expect(created.statusCode, created.body).toBe(200);
      const apiKeyPublicId = (created.json() as ApiKeyWithSecretBody).data.api_key.id;

      const listed = await injectAuthenticated(app, { url: API_KEYS_COLLECTION_PATH, token });
      expect((listed.json() as { data: Array<{ scopes: string[] }> }).data[0]?.scopes).toEqual([
        'api-key:read',
      ]);
      const updated = await injectAuthenticated(app, {
        method: 'PATCH',
        url: apiKeysResourcePath(apiKeyPublicId),
        token,
        payload: { name: 'Scoped Key Renamed' },
      });
      expect((updated.json() as { data: { scopes: string[] } }).data.scopes).toEqual([
        'api-key:read',
      ]);
      const rotated = await injectAuthenticated(app, {
        method: 'POST',
        url: `${apiKeysResourcePath(apiKeyPublicId)}/rotate`,
        token,
      });
      expect(rotated.statusCode, rotated.body).toBe(200);
      expect((rotated.json() as ApiKeyWithSecretBody).data.api_key.scopes).toEqual([
        'api-key:read',
      ]);
    });
  });
});

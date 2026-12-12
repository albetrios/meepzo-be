import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RegisteredRouteCapture } from '@/app.js';
import {
  createMembership,
  createRoleWithPermissions,
  seedPermissions,
} from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { TENANCY_PERMISSIONS } from '@/domains/tenancy/tenancy.permissions.js';
import { GLOBAL_ROLES } from '@/shared/constants/index.js';
import enErrors from '@/shared/locales/en/errors.json' with { type: 'json' };
import { requireStrongRecentStepUpPreHandler } from '@/shared/middlewares/core/recent-step-up.middleware.js';
import type { StepUpFactor } from '@/shared/utils/auth/recent-step-up.util.js';
import {
  PARAM_NAME_TO_ENTITY,
  publicIdPlaceholderFor,
} from '@/shared/utils/identity/public-id.util.js';
import { MFA_AUTHENTICATION_METHOD } from '@/shared/utils/security/jwt.util.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { generateTestTokenAndSession, makeTestUserSuperAdmin } from '@/tests/helpers/test-auth.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  injectAuthenticated,
  type InjectHttpResult,
} from '@/tests/helpers/test-http-inject.helper.js';
import { seedRecentStepUpForTestUser } from '@/tests/helpers/test-step-up.helper.js';

/**
 * Who calls a route: what the route asks for BEFORE the strong re-sign-in gate, so the gate is
 * what decides — a signed-in person (the `/auth/me` routes), a member holding `api-key:manage`
 * in the token's organization (permission first, then the gate — AK1), or the platform admin on
 * a session that proved 2FA (`requireRole` first, then the gate — A-2).
 */
type StrongRouteCaller = 'person' | 'apiKeyManager' | 'platformAdmin';

/** A caller signed in on one session, with its email (the email-change body reuses it). */
type SignedInCaller = {
  userPublicId: string;
  email: string;
  token: string;
  sessionPublicId: string;
};

/** One route behind `requireStrongRecentStepUpPreHandler`, with the cheapest request it accepts. */
type StrongRoute = {
  method: 'POST' | 'DELETE';
  /** The registered pattern after the API prefix; each `:param` gets a placeholder public id. */
  path: string;
  caller: StrongRouteCaller;
  /** The smallest valid body — the schema runs before the preHandler gates, so it must pass. */
  body?: (caller: SignedInCaller) => Record<string, unknown>;
  /** `req` in the `I` column of `docs/routes.txt`. */
  idempotencyRequired?: true;
  /**
   * An answer of the route's own outside {@link PAST_THE_GATE_STATUSES}, pinned by the route's
   * own suite — accepted past the gate only with its own detail.
   */
  ownRefusal?: { status: number; detailKey: keyof typeof enErrors };
};

/**
 * Every strong route (change-sign-in K3). Past the gate each answers for its own reasons — the
 * comment says which; the matrix asserts the gate only.
 */
const STRONG_STEP_UP_ROUTES: readonly StrongRoute[] = [
  // 409 mfa_not_enabled — the person has no authenticator app.
  { method: 'POST', path: '/auth/me/mfa/recovery-codes', caller: 'person', body: () => ({}) },
  // 401 mfaMethodNotFound — an unknown 2FA method is a 401, not a 404 (anti-enumeration, pinned
  // in `auth-mfa.integration.test.ts`).
  {
    method: 'DELETE',
    path: '/auth/me/mfa/:mfa_method_id',
    caller: 'person',
    ownRefusal: { status: 401, detailKey: 'mfaMethodNotFound' },
  },
  // 404 — no such passkey, sign-in way, session or trusted device.
  { method: 'DELETE', path: '/auth/me/webauthn/credentials/:credential_id', caller: 'person' },
  { method: 'DELETE', path: '/auth/me/auth-methods/:auth_method_id', caller: 'person' },
  { method: 'DELETE', path: '/auth/me/sessions/:session_id', caller: 'person' },
  { method: 'DELETE', path: '/auth/me/trusted-devices/:trusted_device_id', caller: 'person' },
  // 204 — no other session to end.
  { method: 'DELETE', path: '/auth/me/sessions', caller: 'person' },
  // 400 email_unchanged — the person's current address.
  {
    method: 'POST',
    path: '/auth/me/email-change',
    caller: 'person',
    body: (caller) => ({ email: caller.email }),
  },
  // 200 — the key is created.
  {
    method: 'POST',
    path: '/tenancy/organization/api-keys',
    caller: 'apiKeyManager',
    body: () => ({ name: 'Strong Gate Matrix', scopes: [TENANCY_PERMISSIONS.API_KEY_MANAGE] }),
    idempotencyRequired: true,
  },
  // 404 — no such key.
  {
    method: 'POST',
    path: '/tenancy/organization/api-keys/:api_key_id/rotate',
    caller: 'apiKeyManager',
  },
  // 404 — no such user.
  { method: 'DELETE', path: '/users/:user_id', caller: 'platformAdmin' },
  { method: 'POST', path: '/users/:user_id/suspend', caller: 'platformAdmin' },
];

/** The weak factors (K1): enough to enroll, never to pass the strong gate. */
const WEAK_STEP_UP_FACTORS: readonly StepUpFactor[] = ['provisional_mfa', 'provisional_passkey'];

/** The strong factors (K1, AT15). */
const STRONG_STEP_UP_FACTORS: readonly StepUpFactor[] = ['mfa', 'email_code', 'passkey'];

/** What a route may answer once past the gate, for its own reasons — never 401, 403 or 5xx. */
const PAST_THE_GATE_STATUSES: readonly number[] = [200, 204, 400, 404, 409, 422];

type ErrorEnvelope = { error?: { code?: string; detail?: string; reason?: string } };

/** `METHOD /api/v1/path` — the form the registered routes are compared in. */
function routeKey(route: { method: string; url: string }): string {
  return `${route.method} ${route.url}`;
}

/** The route's final `preHandler` list, as Fastify built it (after every `onRoute` hook). */
function listPreHandlers(route: RegisteredRouteCapture): unknown[] {
  return [route.routeOptions.preHandler ?? []].flat();
}

/** The inject URL: the API prefix, and a placeholder public id for every `:param`. */
function materializePath(path: string): string {
  return testApiPath(
    path.replace(/:([a-z_]+)/g, (_match, parameterName: string) => {
      const entity = PARAM_NAME_TO_ENTITY[parameterName as keyof typeof PARAM_NAME_TO_ENTITY];
      if (!entity) throw new Error(`No public-id entity for the :${parameterName} parameter`);
      return publicIdPlaceholderFor(entity);
    }),
  );
}

/** The refusal of the strong gate: 403 `errors:strongStepUpRequired`, with no `reason` field. */
function expectStrongStepUpRefusal(response: InjectHttpResult): void {
  expect(response.statusCode, response.body).toBe(403);
  const error = (response.json() as ErrorEnvelope).error;
  expect(error?.code).toBe('forbidden');
  expect(['errors:strongStepUpRequired', enErrors.strongStepUpRequired]).toContain(error?.detail);
  expect(error).not.toHaveProperty('reason');
}

/** The gate let the request through: not its refusal, and an answer of the route's own. */
function expectPastTheGate({
  response,
  route,
}: {
  response: InjectHttpResult;
  route: StrongRoute;
}): void {
  const error = (response.json() as ErrorEnvelope | undefined)?.error;
  expect(['errors:strongStepUpRequired', enErrors.strongStepUpRequired]).not.toContain(
    error?.detail,
  );
  const { ownRefusal } = route;
  if (ownRefusal && response.statusCode === ownRefusal.status) {
    const { detailKey } = ownRefusal;
    expect([`errors:${detailKey}`, enErrors[detailKey]]).toContain(error?.detail);
    return;
  }
  expect(PAST_THE_GATE_STATUSES, response.body).toContain(response.statusCode);
}

/**
 * The strong re-sign-in gate matrix (change-sign-in K3, AC-19): on EVERY route behind
 * `requireStrongRecentStepUpPreHandler`, no window and a weak window are refused the same way and
 * every strong factor passes — and the route list is the live one, so a new strong route cannot
 * be left out.
 */
describe('Security: strong re-sign-in gate matrix', () => {
  let app: FastifyInstance;
  let registeredRoutes: RegisteredRouteCapture[] = [];

  beforeAll(async () => {
    const testApp = await createTestApp();
    app = testApp.app;
    registeredRoutes = testApp.registeredRoutes;
    await cleanupDatabase();
    await seedPermissions(Object.values(TENANCY_PERMISSIONS));
  });

  afterAll(async () => {
    await app.close();
  });

  /** A fresh caller of `kind`, signed in on one session that has no re-sign-in window yet. */
  async function signInCaller(kind: StrongRouteCaller): Promise<SignedInCaller> {
    const email = `strong-gate-${randomUUID()}@test.com`;
    const user = await createTestUser({ email });
    if (kind === 'platformAdmin') {
      await makeTestUserSuperAdmin(user.public_id);
      const session = await generateTestTokenAndSession({
        userId: user.public_id,
        role: GLOBAL_ROLES.SUPER_ADMIN,
        authenticationMethods: [MFA_AUTHENTICATION_METHOD],
      });
      return { userPublicId: user.public_id, email, ...session };
    }
    if (kind === 'apiKeyManager') {
      const organization = await createTestOrganization({ ownerUserId: user.id });
      const role = await createRoleWithPermissions({
        organizationId: organization.id,
        permissionCodes: [TENANCY_PERMISSIONS.API_KEY_MANAGE],
      });
      await createMembership({ userId: user.id, organizationId: organization.id, roleId: role.id });
      const session = await generateTestTokenAndSession({
        userId: user.public_id,
        organizationPublicId: organization.public_id,
      });
      return { userPublicId: user.public_id, email, ...session };
    }
    const session = await generateTestTokenAndSession({ userId: user.public_id });
    return { userPublicId: user.public_id, email, ...session };
  }

  /** Signs the route's caller in, opens a window with `factor` (none when `undefined`), calls the route. */
  async function callRoute({
    route,
    factor,
  }: {
    route: StrongRoute;
    factor: StepUpFactor | undefined;
  }): Promise<InjectHttpResult> {
    const caller = await signInCaller(route.caller);
    if (factor) {
      await seedRecentStepUpForTestUser(caller.userPublicId, caller.sessionPublicId, factor);
    }
    return injectAuthenticated(app, {
      method: route.method,
      url: materializePath(route.path),
      token: caller.token,
      ...(route.idempotencyRequired
        ? { headers: { 'x-idempotency-key': `strong-gate-${randomUUID()}` } }
        : {}),
      ...(route.body ? { payload: route.body(caller) } : {}),
    });
  }

  it('lists exactly the routes registered behind requireStrongRecentStepUpPreHandler', () => {
    const gatedRouteKeys = registeredRoutes
      .filter((route) => listPreHandlers(route).includes(requireStrongRecentStepUpPreHandler))
      .map(routeKey)
      .sort();
    const matrixRouteKeys = STRONG_STEP_UP_ROUTES.map((route) =>
      routeKey({ method: route.method, url: testApiPath(route.path) }),
    ).sort();

    expect(matrixRouteKeys).toEqual(gatedRouteKeys);
  });

  describe.each(STRONG_STEP_UP_ROUTES)('$method $path', (route) => {
    it('refuses a session without a re-sign-in window (403 strongStepUpRequired, no reason)', async () => {
      expectStrongStepUpRefusal(await callRoute({ route, factor: undefined }));
    });

    it.each(WEAK_STEP_UP_FACTORS)('refuses a weak %s window the same way', async (factor) => {
      expectStrongStepUpRefusal(await callRoute({ route, factor }));
    });

    it.each(STRONG_STEP_UP_FACTORS)('lets a strong %s window through', async (factor) => {
      expectPastTheGate({ response: await callRoute({ route, factor }), route });
    });
  });
});

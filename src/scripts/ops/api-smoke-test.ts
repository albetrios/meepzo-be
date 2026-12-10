/**
 * Full-domain API smoke tests against a running server with full seed.
 * Verifies each domain's key routes respond (not 5xx) with demo credentials.
 *
 * Requires: docker compose up -d, pnpm db:migrate, pnpm db:seed:full,
 *           pnpm dev + pnpm dev:worker
 *
 * Usage: pnpm test:api-smoke
 * Env: BASE_URL (default http://localhost:3000), DEMO_EMAIL. Signs in by email code (passwords are
 * off, P84), so the server must run with TEST_MODE — send-code then echoes the code.
 */
import '@/shared/config/load-env-files.js';
import { decodeJwt } from 'jose';
import { GLOBAL_ROLES } from '@/shared/constants/roles.constants.js';
import { omitUndefined } from '@/shared/utils/validation/omit-undefined.util.js';
import {
  loadRouteRegistryFromCatalog,
  type RouteEntry,
} from '@/tests/helpers/route-catalog-registry.js';
import {
  loadRouteSuccessStatusMap,
  routeSuccessStatusKey,
} from '@/tests/helpers/route-success-status.helper.js';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const API_PREFIX = '/api/v1';
const EMAIL = process.env.DEMO_EMAIL ?? 'demo@example.com';

/** Acceptable HTTP statuses (route reachable, auth/validation handled). */
type ExpectedStatus = number | number[];

interface RouteProbe {
  name: string;
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  authenticated?: boolean;
  needsOrganization?: boolean;
  expectedStatus: ExpectedStatus;
  body?: unknown;
}

interface SmokeContext {
  accessToken?: string;
  organizationId?: string;
  planId?: string;
  roleId?: string;
}

const smokeContext: SmokeContext = {};

function assertStatus({
  actual,
  expected,
  detail,
}: {
  actual: number;
  expected: ExpectedStatus;
  detail: string;
}): void {
  const allowed = Array.isArray(expected) ? expected : [expected];
  if (!allowed.includes(actual)) {
    throw new Error(`${detail}: expected ${allowed.join('|')}, got ${actual}`);
  }
}

async function requestJson({
  path,
  options = {},
}: {
  path: string;
  options?: (RequestInit & { expectedStatus?: ExpectedStatus }) | undefined;
}): Promise<{ status: number; body: unknown }> {
  const { expectedStatus, ...fetchOptions } = options;
  const response = await fetch(`${BASE_URL}${path}`, fetchOptions);
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = text;
    }
  }
  if (expectedStatus !== undefined) {
    // assertStatus already rejects any status outside the allowed list, so an
    // explicitly expected status (e.g. a documented typed 501) is not re-flagged.
    assertStatus({
      actual: response.status,
      expected: expectedStatus,
      detail: `${fetchOptions.method ?? 'GET'} ${path}`,
    });
  } else if (response.status >= 500) {
    throw new Error(`${path}: server error ${response.status} — ${text.slice(0, 200)}`);
  }
  return { status: response.status, body };
}

function authHeaders(includeOrganization = false): Record<string, string> {
  const token = requireToken();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };
  if (includeOrganization) {
  }
  return headers;
}

function requireToken(): string {
  if (!smokeContext.accessToken) {
    throw new Error('access token not set — login must run first');
  }
  return smokeContext.accessToken;
}

/**
 * Whether the smoke user holds the global super-admin role, read from the access token's `role`
 * claim — the claim `requireRole` checks on the audit-log route. A stack started by
 * `pnpm dashboards:up` promotes the demo user (Bull Board signs in as it); a deployed smoke user is
 * a regular user.
 */
function isSmokeUserSuperAdmin(): boolean {
  return decodeJwt(requireToken()).role === GLOBAL_ROLES.SUPER_ADMIN;
}

function requireOrganizationId(): string {
  if (!smokeContext.organizationId) {
    throw new Error('organization id not set — list organizations must run first');
  }
  return smokeContext.organizationId;
}

function organizationPath(suffix: string): string {
  return `${API_PREFIX}/tenancy/organization${suffix}`;
}

function billingPath(suffix: string): string {
  return `${API_PREFIX}/billing${suffix}`;
}

function notifyPath(suffix: string): string {
  return `${API_PREFIX}/notify${suffix}`;
}

/**
 * Dev-only CAPTCHA bypass, sent on every request so the public auth forms (login, email send-code)
 * reach their real handling when the API enforces CAPTCHA locally (`pnpm setup:local
 * --with-captcha`, which also sets CAPTCHA_BYPASS_ALLOWED=true) — without it the wrong-code
 * probe would pass on a CAPTCHA 401 instead of the code check. Ignored when CAPTCHA is off or
 * the bypass is not allowed, and production refuses it.
 */
const CAPTCHA_BYPASS_HEADERS = { 'X-Captcha-Bypass': 'true' } as const;

async function runProbe(probe: RouteProbe): Promise<void> {
  const method = probe.method ?? 'GET';
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...CAPTCHA_BYPASS_HEADERS,
    ...(probe.body ? { 'Content-Type': 'application/json' } : {}),
  };
  const useAuthentication = probe.authenticated === true || probe.needsOrganization === true;
  if (useAuthentication) {
    Object.assign(headers, authHeaders(probe.needsOrganization === true));
  }

  await requestJson({
    path: probe.path,
    options: omitUndefined({
      method,
      headers,
      body: probe.body !== undefined ? JSON.stringify(probe.body) : undefined,
      expectedStatus: probe.expectedStatus,
    }),
  });
}

async function setupLogin(): Promise<void> {
  const { body: sentBody } = await requestJson({
    path: `${API_PREFIX}/auth/email/send-code`,
    options: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...CAPTCHA_BYPASS_HEADERS },
      body: JSON.stringify({ email: EMAIL }),
      expectedStatus: 200,
    },
  });
  const code = (sentBody as { data?: { debug_verification_code?: string } }).data
    ?.debug_verification_code;
  if (!code) {
    throw new Error('login: send-code echoed no code — the server needs TEST_MODE');
  }
  const { body } = await requestJson({
    path: `${API_PREFIX}/auth/email/login`,
    options: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...CAPTCHA_BYPASS_HEADERS },
      body: JSON.stringify({ email: EMAIL, code }),
      expectedStatus: 200,
    },
  });
  const payload = body as { data?: { access_token?: string } };
  if (!payload.data?.access_token) {
    throw new Error('login: missing access_token — run pnpm db:seed:full');
  }
  smokeContext.accessToken = payload.data.access_token;
}

async function setupOrganization(): Promise<void> {
  // The caller's organizations are listed under `/users/me` — `/tenancy/organizations` is
  // create-only (POST) since the active organization moved to the singular resource.
  const { body } = await requestJson({
    path: `${API_PREFIX}/users/me/organizations`,
    options: {
      headers: authHeaders(false),
      expectedStatus: 200,
    },
  });
  const payload = body as { data?: Array<{ id?: string; slug?: string }> };
  const organizations = payload.data ?? [];
  if (organizations.length === 0) {
    throw new Error('organizations: empty — run pnpm db:seed:full');
  }
  const demoOrganization =
    organizations.find((organization) => organization.slug === 'demo-org') ?? organizations[0];
  if (!demoOrganization?.id) {
    throw new Error('organizations: missing public id');
  }
  smokeContext.organizationId = demoOrganization.id;

  // Post-flatten, the ACTIVE organization rides the signed `org` JWT claim — the
  // The X-Organization-Id header was removed. Login mints a token scoped to the
  // demo user's PERSONAL organization, where the webhook:read probe legitimately 403s — webhooks
  // are a TEAM surface, so no personal owner holds that code. (Billing reads and audit-log reads
  // do NOT need the switch: an owner carries subscription:read and audit-log:read into a personal
  // workspace.) Switch to the demo TEAM organization and adopt the re-scoped token, exactly as a
  // real client does.
  const switchResponse = await requestJson({
    path: `${API_PREFIX}/auth/switch-to-organization`,
    options: {
      method: 'POST',
      headers: { ...authHeaders(false), 'Content-Type': 'application/json' },
      body: JSON.stringify({ organization_id: demoOrganization.id }),
      expectedStatus: 200,
    },
  });
  const switchPayload = switchResponse.body as { data?: { access_token?: string } };
  if (!switchPayload.data?.access_token) {
    throw new Error('switch-to-organization: missing access_token');
  }
  smokeContext.accessToken = switchPayload.data.access_token;
}

async function setupPlanAndRoleIds(): Promise<void> {
  const plansResponse = await requestJson({
    path: `${API_PREFIX}/billing/plans`,
    options: {
      headers: authHeaders(true),
      expectedStatus: 200,
    },
  });
  const plansBody = plansResponse.body as { data?: Array<{ id?: string }> };
  const planId = plansBody.data?.[0]?.id;
  if (planId !== undefined) {
    smokeContext.planId = planId;
  }

  const rolesResponse = await requestJson({
    path: `${API_PREFIX}/tenancy/organization/roles`,
    options: {
      headers: authHeaders(true),
      expectedStatus: 200,
    },
  });
  const rolesBody = rolesResponse.body as { data?: Array<{ id?: string }> };
  const roleId = rolesBody.data?.[0]?.id;
  if (roleId !== undefined) {
    smokeContext.roleId = roleId;
  }
}

/** Routes grouped by domain — GET-heavy probes that should not 5xx with seeded demo user. */
function buildDomainProbes(): RouteProbe[] {
  const planId = () => smokeContext.planId ?? 'missing-plan-id';
  const roleId = () => smokeContext.roleId ?? 'missing-role-id';

  const probes = [
    // ── Public ────────────────────────────────────────────────────────
    {
      name: 'POST /api/v1/auth/email/login (wrong code)',
      method: 'POST',
      path: `${API_PREFIX}/auth/email/login`,
      expectedStatus: [401, 429],
      body: { email: 'smoke-wrong-code@example.com', code: '000000' },
    },
    {
      name: 'POST /api/v1/auth/logout (public, no session)',
      method: 'POST',
      path: `${API_PREFIX}/auth/logout`,
      expectedStatus: [200, 204, 401],
    },
    {
      name: 'POST /api/v1/auth/email/send-code',
      method: 'POST',
      path: `${API_PREFIX}/auth/email/send-code`,
      expectedStatus: 200,
      body: { email: EMAIL },
    },

    // ── Auth (authenticated) ─────────────────────────────────────────
    {
      name: 'GET /api/v1/tenancy/permissions',
      path: `${API_PREFIX}/tenancy/permissions`,
      authenticated: true,
      expectedStatus: 200,
    },
    {
      name: 'GET /api/v1/auth/me/sessions',
      path: `${API_PREFIX}/auth/me/sessions`,
      authenticated: true,
      expectedStatus: 200,
    },
    {
      name: 'GET /api/v1/auth/oauth/providers',
      path: `${API_PREFIX}/auth/oauth/providers`,
      authenticated: true,
      expectedStatus: 200,
    },

    // ── User ──────────────────────────────────────────────────────────
    {
      name: 'GET /api/v1/users/me',
      path: `${API_PREFIX}/users/me`,
      authenticated: true,
      expectedStatus: 200,
    },
    {
      name: 'GET /api/v1/users/me/settings',
      path: `${API_PREFIX}/users/me/settings`,
      authenticated: true,
      expectedStatus: 200,
    },
    {
      name: 'GET /api/v1/users/me/notification-preferences',
      path: `${API_PREFIX}/users/me/notification-preferences`,
      authenticated: true,
      expectedStatus: 200,
    },

    {
      name: 'GET /api/v1/users/me/organizations',
      path: `${API_PREFIX}/users/me/organizations`,
      authenticated: true,
      expectedStatus: 200,
    },

    // ── Tenancy ───────────────────────────────────────────────────────
    {
      name: 'GET /api/v1/tenancy/organization',
      path: () => `${API_PREFIX}/tenancy/organization`,
      authenticated: true,
      needsOrganization: true,
      expectedStatus: 200,
    },
    {
      name: 'GET /api/v1/tenancy/organizations/by-slug/demo-org',
      path: () => `${API_PREFIX}/tenancy/organizations/by-slug/demo-org`,
      authenticated: true,
      needsOrganization: true,
      expectedStatus: 200,
    },
    {
      name: 'GET /api/v1/tenancy/organization/settings',
      path: () => organizationPath('/settings'),
      needsOrganization: true,
      expectedStatus: 200,
    },
    {
      name: 'GET /api/v1/tenancy/organization/roles',
      path: () => organizationPath('/roles'),
      needsOrganization: true,
      expectedStatus: 200,
    },
    {
      name: 'GET /api/v1/tenancy/organization/roles/:role_id',
      path: () => organizationPath(`/roles/${roleId()}`),
      needsOrganization: true,
      expectedStatus: [200, 404],
    },
    {
      name: 'GET /api/v1/tenancy/organization/roles/:role_id/permissions',
      path: () => organizationPath(`/roles/${roleId()}/permissions`),
      needsOrganization: true,
      expectedStatus: [200, 404],
    },
    {
      name: 'GET /api/v1/tenancy/organization/memberships',
      path: () => organizationPath('/memberships'),
      needsOrganization: true,
      expectedStatus: 200,
    },
    {
      name: 'GET /api/v1/tenancy/organization/api-keys',
      path: () => organizationPath('/api-keys'),
      needsOrganization: true,
      expectedStatus: 200,
    },
    {
      name: 'GET /api/v1/tenancy/organization/notification-policies',
      path: () => organizationPath('/notification-policies'),
      needsOrganization: true,
      expectedStatus: 200,
    },
    {
      name: 'GET /api/v1/tenancy/organization/audit-logs',
      path: () => organizationPath('/audit-logs'),
      needsOrganization: true,
      expectedStatus: 200,
    },

    // ── Billing ───────────────────────────────────────────────────────
    {
      name: 'GET /api/v1/billing/plans',
      path: `${API_PREFIX}/billing/plans`,
      authenticated: true,
      expectedStatus: 200,
    },
    {
      name: 'GET /api/v1/billing/plans/:plan_id',
      path: () => `${API_PREFIX}/billing/plans/${planId()}`,
      authenticated: true,
      needsOrganization: true,
      expectedStatus: [200, 404],
    },
    {
      name: 'GET /api/v1/billing/subscriptions',
      path: () => billingPath('/subscriptions'),
      needsOrganization: true,
      expectedStatus: 200,
    },
    // ── Notify ────────────────────────────────────────────────────────
    {
      name: 'GET /api/v1/notify/notifications',
      path: `${API_PREFIX}/notify/notifications`,
      authenticated: true,
      expectedStatus: 200,
    },
    {
      name: 'GET /api/v1/notify/notifications/unread-count',
      path: `${API_PREFIX}/notify/notifications/unread-count`,
      needsOrganization: true,
      expectedStatus: [200, 403],
    },
    {
      name: 'GET /api/v1/notify/webhooks',
      path: () => notifyPath('/webhooks'),
      needsOrganization: true,
      expectedStatus: 200,
    },
    {
      name: 'GET /api/v1/notify/webhook-events',
      path: () => notifyPath('/webhook-events'),
      needsOrganization: true,
      expectedStatus: 200,
    },

    // ── Audit (global role — 200 for a super admin, 403 for anyone else) ─
    {
      name: 'GET /api/v1/audit/logs (global admin only)',
      path: `${API_PREFIX}/audit/logs`,
      authenticated: true,
      expectedStatus: isSmokeUserSuperAdmin() ? 200 : 403,
    },

    // ── Upload ────────────────────────────────────────────────────────
    {
      name: 'POST /api/v1/uploads (no token)',
      method: 'POST',
      path: `${API_PREFIX}/uploads`,
      expectedStatus: 401,
      body: {},
    },

    // ── Unauthorized ──────────────────────────────────────────────────
    {
      name: 'GET /api/v1/users/me (no token)',
      path: `${API_PREFIX}/users/me`,
      expectedStatus: 401,
    },
    {
      name: 'PATCH /api/v1/users/me/settings (no token)',
      method: 'PATCH',
      path: `${API_PREFIX}/users/me/settings`,
      expectedStatus: 401,
      body: { locale: 'en' },
    },
  ];

  return probes.map((probe) => ({
    ...probe,
    path: typeof probe.path === 'function' ? probe.path() : probe.path,
  })) as RouteProbe[];
}

const healthProbes: RouteProbe[] = [
  {
    name: 'GET /readyz',
    path: '/readyz',
    expectedStatus: 200,
  },
];

/**
 * Per-route expected-status overrides for the catalog GET sweep, where the
 * generic tolerance is wrong for a documented reason. Keep minimal.
 */
const SWEEP_EXPECTED_OVERRIDES: Record<string, number[]> = {
  // 403 for a non-admin smoke user; 404 when ENABLE_MCP_SERVER=false in the target env; 406 when
  // the smoke user is a super_admin (GLOBAL_ADMIN_EMAILS): past the role check, the streamable-HTTP
  // transport refuses a GET that does not accept `text/event-stream`, which this sweep never sends.
  'GET /api/v1/mcp': [403, 404, 406],
};

import {
  PARAM_NAME_TO_ENTITY,
  publicIdPlaceholderFor,
} from '@/shared/utils/identity/public-id.util.js';
import { parseCommandLine } from '@tooling/setup/common/script.js';

function sweepPlaceholderFor(paramName: string): string {
  // `{payment_method_id}` is Stripe's card id, a non-entity param (feat-instagram-dm-sending P78).
  if (paramName === 'payment_method_id') return 'pm_placeholder';
  // `{instagram_media_id}` is Meta's media id (digits), a non-entity param (feat-instagram-insights N-D12).
  if (paramName === 'instagram_media_id') return '17900000000000001';
  // `{tracked_link_code}` is the public redirect's 12-character code, a non-entity param (A4 TL3).
  if (paramName === 'tracked_link_code') return 'abcdefghijkl';
  const entity = PARAM_NAME_TO_ENTITY[paramName as keyof typeof PARAM_NAME_TO_ENTITY];
  return entity ? publicIdPlaceholderFor(entity) : 'placeholder';
}

function sweepExpectedStatus({
  route,
  declaredStatus,
}: {
  route: RouteEntry;
  declaredStatus: number;
}): number[] {
  const override = SWEEP_EXPECTED_OVERRIDES[routeSuccessStatusKey(route)];
  if (override) {
    return override;
  }
  const hasPathParam = route.path.includes(':');
  if (route.access === 'bearer-token') {
    // Probed without the metrics token on purpose — must reject (401), serve
    // openly when the target env has no scrape token configured, or 404 when
    // the operational endpoint is disabled in that env. Never 5xx.
    return [declaredStatus, 401, 404];
  }
  if (route.access === 'public') {
    return hasPathParam ? [declaredStatus, 400, 404] : [declaredStatus];
  }
  // Authenticated / role / permission reads: the seeded demo user may lack a
  // permission (403); placeholder params resolve to nothing (404) or fail
  // strict param validation (400).
  return hasPathParam ? [declaredStatus, 400, 403, 404] : [declaredStatus, 403];
}

/**
 * Read-only sweep over every GET route in docs/routes.txt: each route must
 * answer with its declared success status or an allowed, documented
 * alternative for this caller — never a 5xx. Mutating routes stay with the
 * curated probes above; a live smoke must not write to a deployed environment.
 */
function buildCatalogReadOnlySweepProbes(organizationId: string): RouteProbe[] {
  const successStatusMap = loadRouteSuccessStatusMap();

  return loadRouteRegistryFromCatalog()
    .filter((route) => route.method === 'GET')
    .map((route) => {
      const declaredStatus = successStatusMap[routeSuccessStatusKey(route)] ?? 200;
      const materializedPath = route.path
        .replace(':organization_id', organizationId)
        .replace(/:([a-zA-Z_]+)/g, (_, name) => sweepPlaceholderFor(name));
      const usesAuthentication = route.access !== 'public' && route.access !== 'bearer-token';
      return {
        name: `sweep: GET ${route.path}`,
        method: 'GET' as const,
        path: materializedPath,
        ...(usesAuthentication ? { authenticated: true, needsOrganization: true } : {}),
        expectedStatus: sweepExpectedStatus({ route, declaredStatus }),
      };
    });
}

async function main(): Promise<void> {
  parseCommandLine({ args: process.argv.slice(2) });
  console.log(`API smoke tests (all domains) → ${BASE_URL}`);
  console.log(`User: ${EMAIL}\n`);

  let passed = 0;
  let failed = 0;
  const failures: string[] = [];

  const runCase = async ({
    label,
    run,
  }: {
    label: string;
    run: () => Promise<void>;
  }): Promise<void> => {
    try {
      await run();
      console.log(`  ✓ ${label}`);
      passed += 1;
    } catch (error) {
      failed += 1;
      const message = error instanceof Error ? error.message : String(error);
      console.error(`  ✗ ${label}: ${message}`);
      failures.push(`${label}: ${message}`);
    }
  };

  for (const probe of healthProbes) {
    await runCase({ label: probe.name, run: () => runProbe(probe) });
  }

  await runCase({ label: 'setup: login', run: setupLogin });
  if (!smokeContext.accessToken) {
    console.error('\nSetup failed — run: pnpm db:seed:full, and start the server with TEST_MODE');
    process.exit(1);
  }

  await runCase({ label: 'setup: organizations', run: setupOrganization });
  await runCase({ label: 'setup: plan and role ids', run: setupPlanAndRoleIds });

  if (!smokeContext.organizationId) {
    console.error('\nSetup failed — demo organization missing after seed');
    process.exit(1);
  }

  const domainProbes = buildDomainProbes();
  for (const probe of domainProbes) {
    await runCase({ label: probe.name, run: () => runProbe(probe) });
  }

  const sweepProbes = buildCatalogReadOnlySweepProbes(requireOrganizationId());
  for (const probe of sweepProbes) {
    await runCase({ label: probe.name, run: () => runProbe(probe) });
  }

  console.log(
    `\n${passed} passed, ${failed} failed (${
      domainProbes.length + sweepProbes.length + healthProbes.length + 3
    } checks)`,
  );

  if (smokeContext.accessToken && smokeContext.organizationId) {
    console.log('\nFor Postman / k6:');
    console.log(`  export TEST_TOKEN="${smokeContext.accessToken}"`);
    console.log(`  export TEST_ORG_ID="${smokeContext.organizationId}"`);
  }

  if (failures.length > 0) {
    console.log('\nFailures:');
    for (const failure of failures) {
      console.log(`  - ${failure}`);
    }
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

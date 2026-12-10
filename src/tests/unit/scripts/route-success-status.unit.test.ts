import { describe, expect, it } from 'vitest';
import { loadRouteRegistryFromCatalog } from '@/tests/helpers/route-catalog-registry.js';
import { buildRouteSmokeCases } from '@/tests/helpers/route-http-coverage.helper.js';
import { METHOD_STATUS_POLICY_EXCEPTIONS } from '@/shared/middlewares/core/method-status-policy.middleware.js';
import {
  getDeclaredSuccessStatus,
  isAllowedSuccessStatus,
  loadRouteSuccessStatusMap,
  routeSuccessStatusKey,
} from '@/tests/helpers/route-success-status.helper.js';

/**
 * Success-status map guard — keeps tooling/openapi/route-catalog/route-success-statuses.json
 * in exact sync with docs/routes.txt and pins known non-200 happy paths.
 */
describe('route success-status map', () => {
  const registry = loadRouteRegistryFromCatalog();
  const successStatusMap = loadRouteSuccessStatusMap();

  it('declares exactly one success status for every catalog route', () => {
    const catalogKeys = new Set(registry.map((route) => routeSuccessStatusKey(route)));
    const mapKeys = new Set(Object.keys(successStatusMap));

    const missing = [...catalogKeys].filter((key) => !mapKeys.has(key));
    const stale = [...mapKeys].filter((key) => !catalogKeys.has(key));

    expect(missing, `Catalog routes missing from map:\n${missing.join('\n')}`).toEqual([]);
    expect(stale, `Stale map entries:\n${stale.join('\n')}`).toEqual([]);
  });

  it('only uses allowed success statuses (200/204, or a named exception)', () => {
    const invalid = Object.entries(successStatusMap).filter(
      ([key, status]) => !isAllowedSuccessStatus({ key, status }),
    );
    expect(invalid, `Invalid statuses: ${JSON.stringify(invalid)}`).toEqual([]);
  });

  it("names exactly two exceptions — Apple's form callback (303, P85) and the tracked-link redirect (302, A4 TL2)", () => {
    expect([...METHOD_STATUS_POLICY_EXCEPTIONS]).toEqual([
      ['POST /api/v1/auth/oauth/apple/callback', 303],
      ['GET /l/:tracked_link_code', 302],
      ['HEAD /l/:tracked_link_code', 302],
    ]);
    expect(successStatusMap['POST /api/v1/auth/oauth/apple/callback']).toBe(303);
    expect(successStatusMap['GET /l/:tracked_link_code']).toBe(302);
    expect(isAllowedSuccessStatus({ key: 'POST /api/v1/auth/logout', status: 303 })).toBe(false);
  });

  it('pins documented happy paths — only DELETE and the named exceptions deviate from 200', () => {
    expect(successStatusMap['POST /api/v1/auth/logout']).toBe(200);
    expect(successStatusMap['DELETE /api/v1/auth/me/sessions']).toBe(204);
    expect(successStatusMap['POST /api/v1/tenancy/organizations']).toBe(200);
    expect(successStatusMap['POST /api/v1/uploads']).toBe(200);
    expect(successStatusMap['POST /api/v1/tenancy/organization/api-keys/:api_key_id/rotate']).toBe(
      200,
    );
    expect(successStatusMap['POST /api/v1/users/me/data-export']).toBe(200);
    // The uniform policy: success is 200 for every method except DELETE (204), and the one named
    // exception (Apple's form callback, 303). No POST is 201.
    const nonStandard = Object.entries(successStatusMap).filter(
      ([key, status]) =>
        status !== 200 &&
        !(key.startsWith('DELETE ') && status === 204) &&
        METHOD_STATUS_POLICY_EXCEPTIONS.get(key) !== status,
    );
    expect(nonStandard, JSON.stringify(nonStandard)).toEqual([]);
  });

  it('pins documented happy paths per the method-status policy', () => {
    expect(successStatusMap['POST /api/v1/auth/email/login']).toBe(200);
    expect(successStatusMap['GET /api/v1/users/me']).toBe(200);
    expect(successStatusMap['GET /readyz']).toBe(200);
  });

  it('buildRouteSmokeCases carries the declared success status for every catalog route', () => {
    for (const route of registry) {
      const smokeCase = buildRouteSmokeCases(route, 'org-public-id-placeholder');
      expect(
        smokeCase.expectSuccess,
        `${route.method} ${route.path} expectSuccess should match the declared map entry`,
      ).toBe(successStatusMap[routeSuccessStatusKey(route)]);
    }
  });

  it('getDeclaredSuccessStatus resolves catalog routes and rejects unknown ones', () => {
    expect(getDeclaredSuccessStatus({ method: 'POST', path: '/api/v1/auth/logout' })).toBe(200);
    expect(() =>
      getDeclaredSuccessStatus({ method: 'GET', path: '/api/v1/does-not-exist' }),
    ).toThrow(/No declared success status/);
  });
});

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { injectAuthenticated } from '@/tests/helpers/test-http-inject.helper.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { generateTestToken } from '@/tests/helpers/test-auth.js';
import { writeSessionPlaceMmdb } from '@/tests/helpers/session-place-mmdb.helper.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { createSessionPlaceLookup } from '@/domains/auth/sub-domains/auth-session/session-place.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';

/** The organization fields these tests read. */
interface OrganizationBody {
  data: { id: string; currency: string };
}

/** An address the fixture file places in India, and one it places in Germany. */
const ADDRESS_IN_INDIA = '203.0.113.7';
const ADDRESS_IN_GERMANY = '198.51.100.7';

/**
 * change-billing-and-team routes-final § 2 (OR1, OR2; D3, D4; AC-3): `POST /tenancy/organizations`
 * fixes the new team's `currency` from the country of the address the request comes from — India →
 * `INR`, anything else or unknown → `USD` — and `GET /tenancy/organization` answers it. The country
 * comes from the IP-to-place lookup the auth session service holds (wired at boot); the India and
 * Germany cases re-wire it to a fixture file and put it back after.
 */
describe('Organization currency — Integration', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    const { app: testApplication } = await createTestApp();
    app = testApplication;
  });

  afterAll(async () => {
    // Back to the boot wiring, for any suite sharing this process.
    app.tenancyDomain.organizationService.wirePlaceLookup(app.authDomain.authSessionService);
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
  });

  /** `POST /tenancy/organizations` from `remoteAddress`, then its `GET /tenancy/organization`. */
  async function createFrom(remoteAddress: string | undefined) {
    const user = await createTestUser();
    const token = await generateTestToken({ userId: user.public_id });
    const created = await app.inject({
      method: 'POST',
      url: testApiPath('/tenancy/organizations'),
      headers: {
        authorization: `Bearer ${token}`,
        'x-idempotency-key': `idem-${randomUUID()}`,
      },
      payload: { name: 'Currency Test Team' },
      ...(remoteAddress !== undefined ? { remoteAddress } : {}),
    });
    expect(created.statusCode, created.body).toBe(200);
    const { data } = created.json() as OrganizationBody;
    const read = await injectAuthenticated(app, {
      method: 'GET',
      url: testApiPath('/tenancy/organization'),
      token: await generateTestToken({ userId: user.public_id, organizationPublicId: data.id }),
    });
    expect(read.statusCode, read.body).toBe(200);
    return { created: data, read: (read.json() as OrganizationBody).data };
  }

  it("wires the auth session service's lookup at boot — the one sign-in uses", () => {
    const organizationService = app.tenancyDomain.organizationService as unknown as {
      placeLookup: unknown;
    };
    expect(organizationService.placeLookup).toBe(app.authDomain.authSessionService);
  });

  it('gives a team created from an address with no place USD (the loopback test address)', async () => {
    const { created, read } = await createFrom(undefined);
    expect(created.currency).toBe('USD');
    expect(read.currency).toBe('USD');
  });

  describe('with an IP-to-place file', () => {
    beforeAll(() => {
      const placeFilePath = writeSessionPlaceMmdb([
        {
          network: '203.0.113.0',
          prefixLength: 24,
          record: { city: { names: { en: 'Mumbai' } }, country: { iso_code: 'IN' } },
        },
        {
          network: '198.51.100.0',
          prefixLength: 24,
          record: { city: { names: { en: 'Berlin' } }, country: { iso_code: 'DE' } },
        },
      ]);
      app.tenancyDomain.organizationService.wirePlaceLookup(
        createSessionPlaceLookup({ databasePath: placeFilePath }),
      );
    });

    afterAll(() => {
      app.tenancyDomain.organizationService.wirePlaceLookup(app.authDomain.authSessionService);
    });

    it('gives a team created from India INR, and the read answers it', async () => {
      const { created, read } = await createFrom(ADDRESS_IN_INDIA);
      expect(created.currency).toBe('INR');
      expect(read.currency).toBe('INR');
    });

    it('gives a team created from another country USD', async () => {
      const { created, read } = await createFrom(ADDRESS_IN_GERMANY);
      expect(created.currency).toBe('USD');
      expect(read.currency).toBe('USD');
    });

    it('refuses a currency in the body (400) — the client never writes it', async () => {
      const user = await createTestUser();
      const token = await generateTestToken({ userId: user.public_id });
      const response = await app.inject({
        method: 'POST',
        url: testApiPath('/tenancy/organizations'),
        headers: {
          authorization: `Bearer ${token}`,
          'x-idempotency-key': `idem-${randomUUID()}`,
        },
        payload: { name: 'Currency Body Team', currency: 'INR' },
        remoteAddress: ADDRESS_IN_GERMANY,
      });
      // The create body is strict: an unknown field is refused, so a client never picks the currency.
      expect(response.statusCode, response.body).toBe(400);
    });
  });
});

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { generate as generateTotpCode } from 'otplib';
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import {
  injectAuthenticated,
  injectUnauthenticated,
} from '@/tests/helpers/test-http-inject.helper.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { generateTestTokenAndSession, signInWithEmailCode } from '@/tests/helpers/test-auth.js';
import { seedRecentStepUpForTestUser } from '@/tests/helpers/test-step-up.helper.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { redisConnection } from '@/infrastructure/cache/redis.client.js';
import {
  createMembership,
  createRoleWithPermissions,
  seedPermissions,
} from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { TENANCY_PERMISSIONS } from '@/domains/tenancy/tenancy.permissions.js';
import { organization_settings } from '@/domains/tenancy/sub-domains/organization/organization-settings/organization-settings.schema.js';
import { sessions } from '@/domains/auth/sub-domains/auth-session/auth-session.schema.js';
import { audit_outbox } from '@/domains/audit/audit-outbox.schema.js';
import { trusted_devices } from '@/domains/auth/sub-domains/auth-trusted-device/auth-trusted-device.schema.js';
import type { TrustedDeviceService } from '@/domains/auth/sub-domains/auth-trusted-device/auth-trusted-device.service.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { TRUSTED_DEVICE_COOKIE_NAME as COOKIE } from '@/domains/auth/auth.http.util.js';
import { TRUSTED_DEVICES_MAX } from '@/domains/auth/sub-domains/auth-trusted-device/auth-trusted-device.constants.js';

/** Codes each TOTP secret has already spent in this file — the server refuses a replayed code. */
const spentTotpCodesBySecret = new Map<string, Set<string>>();

/** A TOTP code the server accepts now that this secret has not spent (current, next, previous window). */
async function unspentTotpCode(secret: string): Promise<string> {
  const spentCodes = spentTotpCodesBySecret.get(secret) ?? new Set<string>();
  spentTotpCodesBySecret.set(secret, spentCodes);
  const nowSeconds = Math.floor(Date.now() / 1000);
  for (const offsetSeconds of [0, 30, -30]) {
    const candidate = await generateTotpCode({ secret, epoch: nowSeconds + offsetSeconds });
    if (!spentCodes.has(candidate)) {
      spentCodes.add(candidate);
      return candidate;
    }
  }
  throw new Error('Every TOTP code in the accepted window is already spent');
}

/** The value of one `Set-Cookie` of the response, or undefined. */
function setCookie(
  headers: { 'set-cookie'?: string | string[] | number | undefined },
  name: string,
): string | undefined {
  const raw = headers['set-cookie'];
  const cookies = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  return cookies.find((cookie) => cookie.startsWith(`${name}=`));
}

/** The error envelope's `reason`, `detail` and extra fields. */
function errorOf(response: { json: () => unknown }) {
  return (
    response.json() as {
      error?: {
        reason?: string;
        detail?: string;
        tries_left?: number;
        retry_after_seconds?: number;
      };
    }
  ).error;
}

/** One device of `GET /auth/me/trusted-devices` (change-sign-in § 3.6). */
interface TrustedDeviceBody {
  id: string;
  browser: string | null;
  device: string | null;
  user_agent: string | null;
  is_current: boolean;
  created_at: string;
  last_used_at: string | null;
  expires_at: string;
}

/**
 * "Trust this device for 30 days" (feat-instagram-dm-sending R32, routes-final § 10.C AT16, AT17;
 * AC-13.8–AC-13.10): route 126's `trust_device`, the skip at sign-in, its limits and early ends.
 */
describe('trusted devices and the 2FA sign-in step (routes 126, 144, 145)', () => {
  let app: FastifyInstance;
  let trustedDeviceService: TrustedDeviceService;

  beforeAll(async () => {
    ({ app } = await createTestApp());
    trustedDeviceService = app.authDomain.trustedDeviceService;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
  });

  /** A person with a settled TOTP factor (enrolled under an MFA window, so not provisional). */
  async function personWithTwoFactor(options: { email?: string } = {}) {
    const user = await createTestUser({
      isEmailVerified: true,
      ...(options.email ? { email: options.email } : {}),
    });
    const { token, sessionPublicId } = await generateTestTokenAndSession({
      userId: user.public_id,
    });
    await seedRecentStepUpForTestUser(user.public_id, sessionPublicId, 'mfa');
    const enroll = await injectAuthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/me/mfa/enroll'),
      token,
      payload: { method_type: 'MFA_TOTP' },
    });
    expect(enroll.statusCode, enroll.body).toBe(200);
    const { secret } = (enroll.json() as { data: { secret: string } }).data;
    const confirm = await injectAuthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/me/mfa/enroll/confirm'),
      token,
      payload: { code: await unspentTotpCode(secret) },
    });
    expect(confirm.statusCode, confirm.body).toBe(200);
    return { user, token, sessionPublicId, secret };
  }

  /** Signs in by email code, sending `trustedDeviceToken` as the cookie when given. */
  function signIn(email: string, trustedDeviceToken?: string) {
    return signInWithEmailCode(app, {
      email,
      ...(trustedDeviceToken ? { headers: { cookie: `${COOKIE}=${trustedDeviceToken}` } } : {}),
    });
  }

  /** Signs in and completes the 2FA step with a right code, ticking "trust this device". */
  async function signInAndTrust(options: { email: string; secret: string }) {
    const first = await signIn(options.email);
    expect(first.statusCode, first.body).toBe(200);
    const { mfa_session_token: mfaSessionToken } = (
      first.json() as { data: { mfa_session_token: string } }
    ).data;
    expect(mfaSessionToken).toBeTypeOf('string');
    const second = await injectUnauthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/mfa/login'),
      payload: {
        mfa_session_token: mfaSessionToken,
        totp_code: await unspentTotpCode(options.secret),
        trust_device: true,
      },
    });
    expect(second.statusCode, second.body).toBe(200);
    const cookie = setCookie(second.headers, COOKIE);
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
    expect(cookie).toMatch(/Max-Age=2592000/);
    const token = String(cookie)
      .split(';')[0]!
      .slice(COOKIE.length + 1);
    return { token };
  }

  /** The person's live devices, as the list route defines them: not revoked and not expired. */
  async function liveTrustedDevices(userId: number) {
    return getOperatorDatabase()
      .select()
      .from(trusted_devices)
      .where(
        and(
          eq(trusted_devices.user_id, userId),
          isNull(trusted_devices.revoked_at),
          gt(trusted_devices.expires_at, new Date()),
        ),
      );
  }

  it('AC-13.8: a trusted browser skips the 2FA code; the session has no proved second factor', async () => {
    const { user, secret } = await personWithTwoFactor();
    const { token } = await signInAndTrust({ email: user.email, secret });

    const [row] = await liveTrustedDevices(user.id);
    expect(row?.public_id).toMatch(/^tdv_[a-z0-9]{21}$/);
    expect(row?.token_hash).not.toBe(token);
    expect(row!.expires_at.getTime() - row!.created_at.getTime()).toBeGreaterThan(29 * 86_400_000);

    const skipped = await signIn(user.email, token);
    expect(skipped.statusCode, skipped.body).toBe(200);
    const data = (skipped.json() as { data: { access_token?: string; mfa_required?: boolean } })
      .data;
    expect(data.mfa_required).toBeUndefined();
    expect(data.access_token).toBeTypeOf('string');

    const [used] = await liveTrustedDevices(user.id);
    expect(used?.last_used_at).not.toBeNull();
    expect(used?.expires_at.getTime()).toBe(row?.expires_at.getTime());

    const newest = await getOperatorDatabase()
      .select({ mfa_verified_at: sessions.mfa_verified_at })
      .from(sessions)
      .where(eq(sessions.user_id, user.id))
      .orderBy(sessions.created_at);
    expect(newest.at(-1)?.mfa_verified_at).toBeNull();

    const audits = await getOperatorDatabase()
      .select({ action: audit_outbox.action })
      .from(audit_outbox)
      .where(eq(audit_outbox.action, 'auth.trusted_device.create'));
    expect(audits).toHaveLength(1);
  });

  it('AC-13.8: a member of an organization that requires 2FA is still asked', async () => {
    await seedPermissions(Object.values(TENANCY_PERMISSIONS));
    const { user, secret } = await personWithTwoFactor();
    const { token } = await signInAndTrust({ email: user.email, secret });

    const owner = await createTestUser();
    const organization = await createTestOrganization({ ownerUserId: owner.id });
    await getOperatorDatabase()
      .insert(organization_settings)
      .values({
        organization_id: organization.id,
        security_policy: { mfa_required: true },
        default_locale: 'en',
      });
    const role = await createRoleWithPermissions({
      organizationId: organization.id,
      permissionCodes: [TENANCY_PERMISSIONS.MEMBERSHIP_READ],
    });
    await createMembership({ userId: user.id, organizationId: organization.id, roleId: role.id });

    const asked = await signIn(user.email, token);
    expect(asked.statusCode, asked.body).toBe(200);
    expect((asked.json() as { data: { mfa_required?: boolean } }).data.mfa_required).toBe(true);
  });

  it('a super_admin is always asked, even on a trusted browser', async () => {
    const adminEmail = (process.env.GLOBAL_ADMIN_EMAILS ?? '').split(',')[0]?.trim() ?? '';
    expect(adminEmail, 'the harness sets GLOBAL_ADMIN_EMAILS').not.toBe('');
    const { user } = await personWithTwoFactor({ email: adminEmail });
    const trusted = await trustedDeviceService.trustDevice({ owner: user, userAgent: 'vitest' });

    const asked = await signIn(user.email, trusted.token);
    expect((asked.json() as { data: { mfa_required?: boolean } }).data.mfa_required).toBe(true);
  });

  it("another person's cookie, an expired row and garbage do nothing", async () => {
    const { user } = await personWithTwoFactor();
    const other = await createTestUser({ isEmailVerified: true });
    const stolen = await trustedDeviceService.trustDevice({ owner: other, userAgent: 'vitest' });
    const expired = await trustedDeviceService.trustDevice({ owner: user, userAgent: 'vitest' });
    await getOperatorDatabase()
      .update(trusted_devices)
      .set({
        created_at: new Date(Date.now() - 40 * 86_400_000),
        expires_at: new Date(Date.now() - 86_400_000),
      })
      .where(eq(trusted_devices.public_id, expired.public_id));

    for (const cookie of [stolen.token, expired.token, 'not-a-trusted-device']) {
      const asked = await signIn(user.email, cookie);
      expect((asked.json() as { data: { mfa_required?: boolean } }).data.mfa_required).toBe(true);
    }
  });

  it('AC-13.9: an 11th trusted device ends the oldest', async () => {
    const user = await createTestUser({ isEmailVerified: true });
    const created: string[] = [];
    for (let index = 0; index <= TRUSTED_DEVICES_MAX; index += 1) {
      const trusted = await trustedDeviceService.trustDevice({ owner: user, userAgent: 'vitest' });
      created.push(trusted.public_id);
      if (index === TRUSTED_DEVICES_MAX) expect(trusted.revoked_public_ids).toEqual([created[0]]);
    }
    const live = await liveTrustedDevices(user.id);
    expect(live).toHaveLength(TRUSTED_DEVICES_MAX);
    expect(live.map((row) => row.public_id)).not.toContain(created[0]);
  });

  it('AC-13.9: removing the last 2FA factor ends every trusted device and clears the cookie', async () => {
    const { user, token, secret } = await personWithTwoFactor();
    const trusted = await signInAndTrust({ email: user.email, secret });
    await trustedDeviceService.trustDevice({ owner: user, userAgent: 'vitest' });
    const list = await injectAuthenticated(app, {
      method: 'GET',
      url: testApiPath('/auth/me/mfa'),
      token,
    });
    const [method] = (list.json() as { data: { id: string }[] }).data;

    const removed = await injectAuthenticated(app, {
      method: 'DELETE',
      url: testApiPath(`/auth/me/mfa/${method!.id}`),
      token,
      headers: { cookie: `${COOKIE}=${trusted.token}` },
    });
    expect(removed.statusCode, removed.body).toBe(204);
    expect(setCookie(removed.headers, COOKIE)).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/);
    expect(await liveTrustedDevices(user.id)).toHaveLength(0);
    const audits = await getOperatorDatabase()
      .select({ metadata: audit_outbox.metadata })
      .from(audit_outbox)
      .where(eq(audit_outbox.action, 'auth.trusted_device.revoke'));
    expect(audits).toHaveLength(1);
    expect(audits[0]?.metadata).toMatchObject({ reason: 'mfa_off' });
  });

  it('AC-13.9: "sign out everywhere else" ends every trusted device but this browser\'s', async () => {
    const { user, token, sessionPublicId } = await personWithTwoFactor();
    const thisBrowser = await trustedDeviceService.trustDevice({ owner: user, userAgent: 'here' });
    const elsewhere = await trustedDeviceService.trustDevice({ owner: user, userAgent: 'there' });
    await seedRecentStepUpForTestUser(user.public_id, sessionPublicId, 'mfa');

    const response = await injectAuthenticated(app, {
      method: 'DELETE',
      url: testApiPath('/auth/me/sessions'),
      token,
      headers: { cookie: `${COOKIE}=${thisBrowser.token}` },
    });
    expect(response.statusCode, response.body).toBe(204);
    const live = await liveTrustedDevices(user.id);
    expect(live.map((row) => row.public_id)).toEqual([thisBrowser.public_id]);
    expect(live.map((row) => row.public_id)).not.toContain(elsewhere.public_id);
  });

  it('an account deleted or suspended ends every trusted device (the revoke-all path)', async () => {
    const user = await createTestUser({ isEmailVerified: true });
    await trustedDeviceService.trustDevice({ owner: user, userAgent: 'vitest' });
    await app.authDomain.authSessionService.revokeAllSessions(user.public_id);
    expect(await liveTrustedDevices(user.id)).toHaveLength(0);
  });

  it('AC-13.10: a wrong code answers the tries left; over the limit it is locked with its wait', async () => {
    const { user } = await personWithTwoFactor();

    async function mfaLoginWith(code: string) {
      const first = await signIn(user.email);
      const { mfa_session_token: mfaSessionToken } = (
        first.json() as { data: { mfa_session_token: string } }
      ).data;
      return injectUnauthenticated(app, {
        method: 'POST',
        url: testApiPath('/auth/mfa/login'),
        payload: { mfa_session_token: mfaSessionToken, totp_code: code },
      });
    }

    const wrong = await mfaLoginWith('000000');
    expect(wrong.statusCode, wrong.body).toBe(401);
    expect(errorOf(wrong)).toMatchObject({ reason: 'mfa_code_wrong', tries_left: 9 });

    // Spend the rest of the 15-minute budget without nine more sign-ins.
    await redisConnection.set(`mfa:verify:fail:login:${user.public_id}`, '10', 'EX', 900);
    const locked = await mfaLoginWith('000000');
    expect(locked.statusCode, locked.body).toBe(429);
    const lockedError = errorOf(locked);
    expect(lockedError?.reason).toBe('mfa_locked');
    expect(lockedError?.retry_after_seconds).toBeGreaterThan(0);
    expect(lockedError?.retry_after_seconds).toBeLessThanOrEqual(900);
  });

  it('an unknown 2FA session token answers 401 mfa_session_invalid', async () => {
    const response = await injectUnauthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/mfa/login'),
      payload: { mfa_session_token: 'forged-or-expired-token', totp_code: '123456' },
    });
    expect(response.statusCode).toBe(401);
    expect(errorOf(response)?.reason).toBe('mfa_session_invalid');
  });

  /**
   * The person's own trusted devices (change-sign-in § 3, routes 10–11; AC-1–AC-3): the live list
   * with `is_current`, and revoking one behind a strong re-sign-in.
   */
  describe('GET /auth/me/trusted-devices and DELETE /auth/me/trusted-devices/{trusted_device_id}', () => {
    /** A signed-in person (a session-bound token) holding a strong re-sign-in window by default. */
    async function signedInPerson(options: { factor?: 'mfa' | 'provisional_mfa' | null } = {}) {
      const user = await createTestUser({ isEmailVerified: true });
      const { token, sessionPublicId } = await generateTestTokenAndSession({
        userId: user.public_id,
      });
      const factor = options.factor === undefined ? 'mfa' : options.factor;
      if (factor) await seedRecentStepUpForTestUser(user.public_id, sessionPublicId, factor);
      return { user, token, sessionPublicId };
    }

    /** Sets a row's `created_at` (and keeps `expires_at` 30 days after it) to order the list. */
    async function backdate(publicId: string, daysAgo: number) {
      const createdAt = new Date(Date.now() - daysAgo * 86_400_000);
      await getOperatorDatabase()
        .update(trusted_devices)
        .set({ created_at: createdAt, expires_at: new Date(createdAt.getTime() + 30 * 86_400_000) })
        .where(eq(trusted_devices.public_id, publicId));
    }

    function listDevices(token: string, trustedDeviceToken?: string) {
      return injectAuthenticated(app, {
        method: 'GET',
        url: testApiPath('/auth/me/trusted-devices'),
        token,
        ...(trustedDeviceToken ? { headers: { cookie: `${COOKIE}=${trustedDeviceToken}` } } : {}),
      });
    }

    function revokeDevice(options: { token: string; id: string; trustedDeviceToken?: string }) {
      return injectAuthenticated(app, {
        method: 'DELETE',
        url: testApiPath(`/auth/me/trusted-devices/${options.id}`),
        token: options.token,
        ...(options.trustedDeviceToken
          ? { headers: { cookie: `${COOKIE}=${options.trustedDeviceToken}` } }
          : {}),
      });
    }

    async function revokeAudits() {
      return getOperatorDatabase()
        .select({ metadata: audit_outbox.metadata })
        .from(audit_outbox)
        .where(eq(audit_outbox.action, 'auth.trusted_device.revoke'));
    }

    it('AC-1: lists only my live devices, newest first, without the hash, IP or place', async () => {
      const { user, token } = await signedInPerson({ factor: null });
      const oldest = await trustedDeviceService.trustDevice({
        owner: user,
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      });
      const newest = await trustedDeviceService.trustDevice({ owner: user, userAgent: undefined });
      const revoked = await trustedDeviceService.trustDevice({ owner: user, userAgent: 'gone' });
      const expired = await trustedDeviceService.trustDevice({ owner: user, userAgent: 'old' });
      const other = await createTestUser({ isEmailVerified: true });
      await trustedDeviceService.trustDevice({ owner: other, userAgent: 'not mine' });
      await backdate(oldest.public_id, 3);
      await backdate(newest.public_id, 1);
      await getOperatorDatabase()
        .update(trusted_devices)
        .set({ revoked_at: new Date() })
        .where(eq(trusted_devices.public_id, revoked.public_id));
      await getOperatorDatabase()
        .update(trusted_devices)
        .set({
          created_at: new Date(Date.now() - 40 * 86_400_000),
          expires_at: new Date(Date.now() - 86_400_000),
        })
        .where(eq(trusted_devices.public_id, expired.public_id));

      const response = await listDevices(token);

      expect(response.statusCode, response.body).toBe(200);
      const devices = (response.json() as { data: TrustedDeviceBody[] }).data;
      expect(devices.map((device) => device.id)).toEqual([newest.public_id, oldest.public_id]);
      expect(Object.keys(devices[0]!).sort()).toEqual(
        [
          'id',
          'browser',
          'device',
          'user_agent',
          'is_current',
          'created_at',
          'last_used_at',
          'expires_at',
        ].sort(),
      );
      expect(devices[1]).toMatchObject({ browser: 'Chrome', device: 'Mac', last_used_at: null });
      expect(devices[0]).toMatchObject({ browser: null, device: null, user_agent: null });
      expect(response.body).not.toContain('token_hash');
      expect(response.body).not.toContain('ip_address');
    });

    it("AC-1: marks this browser's device is_current with its cookie, none without one", async () => {
      const { user, token } = await signedInPerson({ factor: null });
      const here = await trustedDeviceService.trustDevice({ owner: user, userAgent: 'here' });
      const there = await trustedDeviceService.trustDevice({ owner: user, userAgent: 'there' });

      const withCookie = await listDevices(token, here.token);
      expect(withCookie.statusCode, withCookie.body).toBe(200);
      const marked = (withCookie.json() as { data: TrustedDeviceBody[] }).data;
      expect(Object.fromEntries(marked.map((device) => [device.id, device.is_current]))).toEqual({
        [here.public_id]: true,
        [there.public_id]: false,
      });

      const withoutCookie = await listDevices(token);
      const unmarked = (withoutCookie.json() as { data: TrustedDeviceBody[] }).data;
      expect(unmarked.map((device) => device.is_current)).toEqual([false, false]);
    });

    it('a person without trusted devices gets an empty list; no token is a 401', async () => {
      const { token } = await signedInPerson({ factor: null });
      const empty = await listDevices(token);
      expect(empty.statusCode, empty.body).toBe(200);
      expect((empty.json() as { data: unknown[] }).data).toEqual([]);

      const anonymous = await injectUnauthenticated(app, {
        method: 'GET',
        url: testApiPath('/auth/me/trusted-devices'),
      });
      expect(anonymous.statusCode).toBe(401);
    });

    it('AC-2: without a re-sign-in, and with a weak one, revoking is a 403 and the device stays', async () => {
      const { user, token, sessionPublicId } = await signedInPerson({ factor: null });
      const device = await trustedDeviceService.trustDevice({ owner: user, userAgent: 'vitest' });

      const none = await revokeDevice({ token, id: device.public_id });
      expect(none.statusCode, none.body).toBe(403);
      expect(errorOf(none)?.reason).toBeUndefined();

      await seedRecentStepUpForTestUser(user.public_id, sessionPublicId, 'provisional_mfa');
      const weak = await revokeDevice({ token, id: device.public_id });
      expect(weak.statusCode, weak.body).toBe(403);
      expect(errorOf(weak)?.reason).toBeUndefined();

      expect((await liveTrustedDevices(user.id)).map((row) => row.public_id)).toEqual([
        device.public_id,
      ]);
      expect(await revokeAudits()).toHaveLength(0);
    });

    it('AC-2: with a strong re-sign-in it ends the device, audits it, and that browser is asked for 2FA again', async () => {
      const { user, token, sessionPublicId, secret } = await personWithTwoFactor();
      const trusted = await signInAndTrust({ email: user.email, secret });
      const [row] = await liveTrustedDevices(user.id);
      await seedRecentStepUpForTestUser(user.public_id, sessionPublicId, 'mfa');

      const revoked = await revokeDevice({ token, id: row!.public_id });

      expect(revoked.statusCode, revoked.body).toBe(204);
      // Not this browser's device (no cookie sent): no Set-Cookie clears it.
      expect(setCookie(revoked.headers, COOKIE)).toBeUndefined();
      expect(await liveTrustedDevices(user.id)).toHaveLength(0);
      const audits = await revokeAudits();
      expect(audits).toHaveLength(1);
      expect(audits[0]?.metadata).toMatchObject({
        trusted_device_ids: [row!.public_id],
        reason: 'revoked_by_user',
      });

      const asked = await signIn(user.email, trusted.token);
      expect(asked.statusCode, asked.body).toBe(200);
      expect((asked.json() as { data: { mfa_required?: boolean } }).data.mfa_required).toBe(true);

      // TD5: ending the skip does not end sessions — this session still works.
      const stillSignedIn = await listDevices(token);
      expect(stillSignedIn.statusCode, stillSignedIn.body).toBe(200);
    });

    it("AC-3: revoking this browser's own device clears its trusted_device cookie", async () => {
      const { user, token } = await signedInPerson();
      const here = await trustedDeviceService.trustDevice({ owner: user, userAgent: 'here' });

      const revoked = await revokeDevice({
        token,
        id: here.public_id,
        trustedDeviceToken: here.token,
      });

      expect(revoked.statusCode, revoked.body).toBe(204);
      const cleared = setCookie(revoked.headers, COOKIE);
      expect(cleared).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/);
      expect(cleared).toMatch(/Path=\/api\/v1\/auth/);
      expect(await liveTrustedDevices(user.id)).toHaveLength(0);
    });

    it("AC-3: another person's, an unknown, a revoked and an expired device are a 404", async () => {
      const { user, token } = await signedInPerson();
      const other = await createTestUser({ isEmailVerified: true });
      const othersDevice = await trustedDeviceService.trustDevice({ owner: other, userAgent: 'x' });
      const revokedDevice = await trustedDeviceService.trustDevice({ owner: user, userAgent: 'x' });
      const expiredDevice = await trustedDeviceService.trustDevice({ owner: user, userAgent: 'x' });
      await trustedDeviceService.revokeAllForUser({ owner: user });
      const live = await trustedDeviceService.trustDevice({ owner: user, userAgent: 'x' });
      await getOperatorDatabase()
        .update(trusted_devices)
        .set({
          created_at: new Date(Date.now() - 40 * 86_400_000),
          expires_at: new Date(Date.now() - 86_400_000),
          revoked_at: null,
        })
        .where(eq(trusted_devices.public_id, expiredDevice.public_id));

      for (const id of [
        othersDevice.public_id,
        generatePublicId('trustedDevice'),
        revokedDevice.public_id,
        expiredDevice.public_id,
      ]) {
        const refused = await revokeDevice({ token, id });
        expect(refused.statusCode, `${id}: ${refused.body}`).toBe(404);
        expect(errorOf(refused)?.detail).toContain('Trusted device');
      }

      // The other person's device is untouched; my live one too.
      expect((await liveTrustedDevices(other.id)).map((row) => row.public_id)).toEqual([
        othersDevice.public_id,
      ]);
      expect((await liveTrustedDevices(user.id)).map((row) => row.public_id)).toEqual([
        live.public_id,
      ]);

      // Repeating a revoke answers 404 (already revoked), like the session revoke.
      expect((await revokeDevice({ token, id: live.public_id })).statusCode).toBe(204);
      expect((await revokeDevice({ token, id: live.public_id })).statusCode).toBe(404);
    });

    it('a path id that is not a tdv_ id is a 400 naming trusted_device_id', async () => {
      const { token } = await signedInPerson();

      const refused = await revokeDevice({ token, id: generatePublicId('authSession') });

      expect(refused.statusCode, refused.body).toBe(400);
      expect(refused.body).toContain('trusted_device_id');
    });
  });
});

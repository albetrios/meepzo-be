import {
  signInWithEmailCode,
  generateTestToken,
  generateTestTokenAndSession,
} from '@/tests/helpers/test-auth.js';
import { generate as generateTotpCode } from 'otplib';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import {
  injectAuthenticated,
  injectUnauthenticated,
} from '@/tests/helpers/test-http-inject.helper.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { seedRecentStepUpForTestUser } from '@/tests/helpers/test-step-up.helper.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { auth_methods } from '@/domains/auth/sub-domains/auth-method/auth-method.schema.js';
import { mfa_recovery_codes } from '@/domains/auth/sub-domains/auth-mfa/auth-mfa-recovery-code.schema.js';
import { webauthn_credentials } from '@/domains/auth/sub-domains/auth-webauthn/webauthn-credential.schema.js';
import { audit_outbox } from '@/domains/audit/audit-outbox.schema.js';
import { mail_outbox } from '@/infrastructure/mail/mail-outbox.schema.js';
import { redisConnection } from '@/infrastructure/cache/redis.client.js';
import { PROVISIONAL_FACTOR_PERIOD_SECONDS } from '@/shared/constants/security.constants.js';
import type { StepUpFactor } from '@/shared/utils/auth/recent-step-up.util.js';
import { and, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { randomBytes, randomUUID } from 'node:crypto';

/** Codes each TOTP secret has already spent in this file — the server refuses a replayed code. */
const spentTotpCodesBySecret = new Map<string, Set<string>>();

/**
 * A TOTP code the server accepts now (its ±1 window of 30 s steps) that this secret has not spent.
 *
 * @remarks Consumed codes are replay-protected, and a 30 s boundary can pass mid-test, so a fixed
 * offset from "now" can land on a code an earlier request spent. The current window is tried
 * first, then the next (safe if a boundary passes before the request lands), then the previous.
 */
async function unspentTotpCode(secret: string): Promise<string> {
  const spentCodes = spentTotpCodesBySecret.get(secret) ?? new Set<string>();
  spentTotpCodesBySecret.set(secret, spentCodes);
  const nowSeconds = Math.floor(Date.now() / 1000);
  for (const offsetSeconds of [0, 30, -30]) {
    // otplib `epoch` is in SECONDS.
    const candidate = await generateTotpCode({ secret, epoch: nowSeconds + offsetSeconds });
    if (!spentCodes.has(candidate)) {
      spentCodes.add(candidate);
      return candidate;
    }
  }
  throw new Error('Every TOTP code in the accepted window is already spent');
}

describe('MFA Sub-Domain — Integration', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    const { app: testApplication } = await createTestApp();
    app = testApplication;
  });

  afterAll(async () => {
    await app.close();
  });

  /** Opens an email-code step-up window (passwords are off, P84) — send-code echoes the code. */
  async function stepUpByEmailCode({ token, email }: { token: string; email: string }) {
    const sent = await injectUnauthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/email/send-code'),
      payload: { email },
    });
    const code = (sent.json() as { data: { debug_verification_code: string } }).data
      .debug_verification_code;
    return injectAuthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/step-up'),
      token,
      payload: { code },
    });
  }

  beforeEach(async () => {
    await cleanupDatabase();
  });

  describe('POST /api/v1/auth/mfa/login', () => {
    it('should return 400 for missing body', async () => {
      const response = await injectUnauthenticated(app, {
        method: 'POST',
        url: testApiPath('/auth/mfa/login'),
        payload: {},
      });
      expect(response.statusCode).toBe(400);
    });

    // Issue #1 regression: a TOTP code alone (without a valid mfa_session_token
    // minted by the first factor, e.g. POST /auth/email/login) must never mint a
    // session. The session token is unforgeable, so an attacker who only knows a
    // victim's user id and a 6-digit code cannot log in.
    it('should return 401 for a TOTP code without a valid mfa_session_token', async () => {
      const response = await injectUnauthenticated(app, {
        method: 'POST',
        url: testApiPath('/auth/mfa/login'),
        payload: {
          mfa_session_token: 'forged-or-expired-token',
          totp_code: '123456',
        },
      });
      expect(response.statusCode).toBe(401);
    });

    it('should no longer expose the removed public /auth/mfa/challenge route', async () => {
      const response = await injectUnauthenticated(app, {
        method: 'POST',
        url: testApiPath('/auth/mfa/challenge'),
        payload: { user_id: 'any-user', code: '123456' },
      });
      expect(response.statusCode).toBe(404);
    });

    it('returns 401 when a recovery code that already completed a login is replayed', async () => {
      const user = await createTestUser({ isEmailVerified: true });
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
        payload: { code: await generateTotpCode({ secret }) },
      });
      expect(confirm.statusCode, confirm.body).toBe(200);
      const [recoveryCode] = (confirm.json() as { data: { recovery_codes: string[] } }).data
        .recovery_codes;
      expect(recoveryCode).toBeTypeOf('string');

      /** Signs in by email code and spends `recoveryCode` on the MFA challenge it returns. */
      async function completeLoginWithRecoveryCode() {
        const login = await signInWithEmailCode(app, { email: user.email });
        expect(login.statusCode, login.body).toBe(200);
        const { mfa_session_token: mfaSessionToken } = (
          login.json() as { data: { mfa_session_token: string } }
        ).data;
        expect(mfaSessionToken).toBeTypeOf('string');
        return injectUnauthenticated(app, {
          method: 'POST',
          url: testApiPath('/auth/mfa/login'),
          payload: { mfa_session_token: mfaSessionToken, recovery_code: recoveryCode },
        });
      }

      const firstUse = await completeLoginWithRecoveryCode();
      expect(firstUse.statusCode, firstUse.body).toBe(200);
      expect((firstUse.json() as { data: { access_token?: string } }).data.access_token).toBeTypeOf(
        'string',
      );

      // A fresh, valid MFA challenge does not revive a spent recovery code.
      const replay = await completeLoginWithRecoveryCode();
      expect(replay.statusCode, replay.body).toBe(401);
    });
  });

  describe('GET /api/v1/auth/me/mfa', () => {
    it('should return 401 without authentication', async () => {
      const response = await injectUnauthenticated(app, {
        method: 'GET',
        url: testApiPath('/auth/me/mfa'),
      });
      expect(response.statusCode).toBe(401);
    });

    it('should return MFA methods for authenticated user', async () => {
      const user = await createTestUser();
      const token = await generateTestToken({ userId: user.public_id });
      const response = await injectAuthenticated(app, {
        method: 'GET',
        url: testApiPath('/auth/me/mfa'),
        token,
      });
      expect(response.statusCode).toBe(200);
    });
  });

  describe('DELETE /api/v1/auth/me/mfa/:mfa_method_id', () => {
    it('should return 401 without authentication', async () => {
      const response = await injectUnauthenticated(app, {
        method: 'DELETE',
        url: testApiPath('/auth/me/mfa/test-id'),
      });
      expect(response.statusCode).toBe(401);
    });

    it('returns 400 for a malformed method id (route schema, before any lookup)', async () => {
      // The `:mfa_method_id` param is an opaque `am_<21>` public id (route-#10). A malformed
      // value must be refused by the route schema — never reach the service, where it would be
      // an unbounded string used in a lookup.
      const user = await createTestUser({ isEmailVerified: true });
      const { token, sessionPublicId } = await generateTestTokenAndSession({
        userId: user.public_id,
      });
      await seedRecentStepUpForTestUser(user.public_id, sessionPublicId, 'mfa');

      const response = await injectAuthenticated(app, {
        method: 'DELETE',
        url: testApiPath('/auth/me/mfa/not-a-public-id'),
        token,
      });
      expect(response.statusCode, response.body).toBe(400);
    });

    it('refuses a well-formed but unknown method id without revealing whether it exists', async () => {
      // NOTE: unlike the sibling passkey route (which 404s), `deleteMfa` raises
      // UnauthorizedError('errors:mfaMethodNotFound') for a method that is unknown OR owned by
      // someone else, so the observed status is 401. That is an anti-enumeration choice, but it
      // is also an inconsistency with DELETE /auth/me/webauthn/credentials/:credential_id — this
      // case pins today's real behaviour so a future alignment is a deliberate, visible change.
      const user = await createTestUser({ isEmailVerified: true });
      const { token, sessionPublicId } = await generateTestTokenAndSession({
        userId: user.public_id,
      });
      await seedRecentStepUpForTestUser(user.public_id, sessionPublicId, 'mfa');

      const response = await injectAuthenticated(app, {
        method: 'DELETE',
        url: testApiPath(`/auth/me/mfa/${generatePublicId('authMethod')}`),
        token,
      });
      expect(response.statusCode, response.body).toBe(401);
      // Whatever the status, it must never be a success — the caller does not own this method.
      expect(response.statusCode).not.toBe(204);
    });

    it('returns the declared 204 and the method disappears from GET /me/mfa', async () => {
      // The route had exactly ONE case (a 401) and no success assertion, while the service side
      // is well covered. This closes the route half: a real enrolled TOTP method is removed over
      // HTTP, the declared 204 is observed, and the follow-up read proves it is gone.
      const user = await createTestUser({ isEmailVerified: true });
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
        payload: { code: await generateTotpCode({ secret }) },
      });
      expect(confirm.statusCode, confirm.body).toBe(200);

      const enrolled = await injectAuthenticated(app, {
        method: 'GET',
        url: testApiPath('/auth/me/mfa'),
        token,
      });
      const methods = (enrolled.json() as { data: Array<{ id: string }> }).data;
      expect(methods).toHaveLength(1);
      const methodPublicId = methods[0]!.id;

      const response = await injectAuthenticated(app, {
        method: 'DELETE',
        url: testApiPath(`/auth/me/mfa/${methodPublicId}`),
        token,
      });
      expect(response.statusCode, response.body).toBe(204);
      expect(response.body).toBe('');

      const afterDelete = await injectAuthenticated(app, {
        method: 'GET',
        url: testApiPath('/auth/me/mfa'),
        token,
      });
      expect(afterDelete.statusCode).toBe(200);
      expect((afterDelete.json() as { data: unknown[] }).data).toHaveLength(0);

      // With the factor gone, the email code alone signs in again: a real access token, no challenge.
      const login = await signInWithEmailCode(app, { email: user.email });
      expect(login.statusCode, login.body).toBe(200);
      const loginBody = (
        login.json() as { data: { access_token?: string; mfa_required?: boolean } }
      ).data;
      expect(loginBody.access_token).toBeTypeOf('string');
      expect(loginBody.mfa_required).toBeUndefined();
    });
  });

  describe('POST /api/v1/auth/me/mfa/enroll/confirm', () => {
    it('returns 401 without authentication', async () => {
      // The route asserted only its success status. Every other authed route in the domain pins its 401;
      // without it, a registration that dropped `app.authenticate` would let an unauthenticated
      // caller reach the enrollment-confirmation path.
      const response = await injectUnauthenticated(app, {
        method: 'POST',
        url: testApiPath('/auth/me/mfa/enroll/confirm'),
        payload: { code: '123456' },
      });
      expect(response.statusCode, response.body).toBe(401);
    });
  });

  describe('full TOTP ceremony (enroll → confirm → verify → mfa login)', () => {
    it('completes step-up verify and the public mfa login with valid TOTP codes', async () => {
      const user = await createTestUser({ isEmailVerified: true });
      const token = await generateTestToken({ userId: user.public_id });

      const stepUp = await stepUpByEmailCode({ token, email: user.email });
      expect(stepUp.statusCode, stepUp.body).toBe(200);

      const enroll = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/auth/me/mfa/enroll'),
        token,
        payload: { method_type: 'MFA_TOTP' },
      });
      expect(enroll.statusCode, enroll.body).toBe(200);
      const { secret } = (enroll.json() as { data: { secret: string } }).data;
      expect(secret).toBeTypeOf('string');

      const enrollmentCode = await unspentTotpCode(secret);
      const confirm = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/auth/me/mfa/enroll/confirm'),
        token,
        payload: { code: enrollmentCode },
      });
      expect(confirm.statusCode, confirm.body).toBe(200);

      // The accepted enrollment code is spent: confirm has no staged enrollment left to match it,
      // and verify treats it as a replay — both refuse with 401.
      const confirmReplay = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/auth/me/mfa/enroll/confirm'),
        token,
        payload: { code: enrollmentCode },
      });
      expect(confirmReplay.statusCode, confirmReplay.body).toBe(401);
      const verifyReplay = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/auth/me/mfa/verify'),
        token,
        payload: { code: enrollmentCode },
      });
      expect(verifyReplay.statusCode, verifyReplay.body).toBe(401);

      // Authenticated step-up verification with a code the enrollment did not spend.
      const verify = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/auth/me/mfa/verify'),
        token,
        payload: { code: await unspentTotpCode(secret) },
      });
      expect(verify.statusCode, verify.body).toBe(200);

      // Email-code login now returns the MFA challenge envelope instead of a token.
      const login = await signInWithEmailCode(app, { email: user.email });
      expect(login.statusCode, login.body).toBe(200);
      const loginBody = (
        login.json() as { data: { mfa_required?: boolean; mfa_session_token?: string } }
      ).data;
      expect(loginBody.mfa_required).toBe(true);
      expect(loginBody.mfa_session_token).toBeTypeOf('string');

      // Public MFA completion mints the real access token.
      const mfaLogin = await injectUnauthenticated(app, {
        method: 'POST',
        url: testApiPath('/auth/mfa/login'),
        payload: {
          mfa_session_token: loginBody.mfa_session_token,
          totp_code: await unspentTotpCode(secret),
        },
      });
      expect(mfaLogin.statusCode, mfaLogin.body).toBe(200);
      const mfaLoginBody = (mfaLogin.json() as { data: { access_token?: string } }).data;
      expect(mfaLoginBody.access_token).toBeTypeOf('string');
    });
  });

  /**
   * A-1: brief mailbox access to a passwordless account opens an email-code step-up, which can
   * enroll a TOTP factor. That factor must not be a strong step-up factor for 72 hours, and never on
   * the session that enrolled it — otherwise it signs the owner out everywhere and removes their
   * credentials. The owner is emailed about the enrollment.
   */
  describe('a factor enrolled under an email-code window is provisional (A-1)', () => {
    /** Enrolls a TOTP factor for a passwordless user on a session stepped up by email code. */
    async function enrollUnderEmailCodeWindow() {
      const user = await createTestUser({ isEmailVerified: true });
      const { token, sessionPublicId } = await generateTestTokenAndSession({
        userId: user.public_id,
      });
      await seedRecentStepUpForTestUser(user.public_id, sessionPublicId, 'email_code');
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

    async function stepUpWithTotp({ token, code }: { token: string; code: string }) {
      const verify = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/auth/me/mfa/verify'),
        token,
        payload: { code },
      });
      expect(verify.statusCode, verify.body).toBe(200);
    }

    /** `DELETE /auth/me/sessions` — signs out every other session; needs a strong step-up. */
    function signOutEverywhereElse(token: string) {
      return injectAuthenticated(app, {
        method: 'DELETE',
        url: testApiPath('/auth/me/sessions'),
        token,
      });
    }

    async function endProvisionalPeriod(userId: number) {
      await getOperatorDatabase()
        .update(auth_methods)
        .set({ provisional_until: new Date(Date.now() - 1000) })
        .where(and(eq(auth_methods.user_id, userId), isNull(auth_methods.revoked_at)));
    }

    it('records the factor as provisional and emails the owner', async () => {
      const { user, sessionPublicId } = await enrollUnderEmailCodeWindow();

      const [factor] = await getOperatorDatabase()
        .select({
          provisionalUntil: auth_methods.provisional_until,
          enrolledOn: auth_methods.enrolled_on_session_public_id,
        })
        .from(auth_methods)
        .where(and(eq(auth_methods.user_id, user.id), eq(auth_methods.method_type, 'MFA_TOTP')));
      expect(factor?.enrolledOn).toBe(sessionPublicId);
      const provisionalForMilliseconds = (factor?.provisionalUntil?.getTime() ?? 0) - Date.now();
      expect(provisionalForMilliseconds).toBeGreaterThan(
        (PROVISIONAL_FACTOR_PERIOD_SECONDS - 60) * 1000,
      );

      const notices = await getOperatorDatabase()
        .select({ to: mail_outbox.to_addresses, subject: mail_outbox.subject })
        .from(mail_outbox)
        .where(eq(mail_outbox.subject, 'A new sign-in factor was added to your account'));
      expect(notices.map((notice) => notice.to)).toContainEqual([user.email]);
    });

    it('never counts as strong on the session that enrolled it, even after the period', async () => {
      const { user, token, secret } = await enrollUnderEmailCodeWindow();

      await stepUpWithTotp({ token, code: await unspentTotpCode(secret) });
      const whileProvisional = await signOutEverywhereElse(token);
      expect(whileProvisional.statusCode, whileProvisional.body).toBe(403);

      await endProvisionalPeriod(user.id);
      await stepUpWithTotp({ token, code: await unspentTotpCode(secret) });
      const afterPeriod = await signOutEverywhereElse(token);
      expect(afterPeriod.statusCode, afterPeriod.body).toBe(403);
    });

    it('counts as strong on another session once the period has passed', async () => {
      const { user, secret } = await enrollUnderEmailCodeWindow();
      const otherToken = await generateTestToken({ userId: user.public_id });

      await stepUpWithTotp({
        token: otherToken,
        code: await unspentTotpCode(secret),
      });
      const whileProvisional = await signOutEverywhereElse(otherToken);
      expect(whileProvisional.statusCode, whileProvisional.body).toBe(403);

      await endProvisionalPeriod(user.id);
      await stepUpWithTotp({
        token: otherToken,
        code: await unspentTotpCode(secret),
      });
      const afterPeriod = await signOutEverywhereElse(otherToken);
      expect(afterPeriod.statusCode, afterPeriod.body).toBe(204);

      const notices = await getOperatorDatabase()
        .select({ to: mail_outbox.to_addresses })
        .from(mail_outbox)
        .where(eq(mail_outbox.subject, 'Your other sessions were signed out'));
      expect(notices.map((notice) => notice.to)).toContainEqual([user.email]);
    });
  });

  /**
   * change-sign-in R5 — route 12, `POST /auth/me/mfa/recovery-codes` (routes-final § 4, MFC6,
   * AC-16): a strong re-sign-in replaces the codes in place; without an authenticator app it is a
   * 409; the answer is never replayed; the old codes stop working at sign-in.
   */
  describe('POST /api/v1/auth/me/mfa/recovery-codes', () => {
    const recoveryCodesUrl = testApiPath('/auth/me/mfa/recovery-codes');

    type ErrorEnvelope = { error: { code: string; reason?: string; detail?: string } };

    /** A signed-in person (verified email) with a session and, optionally, a seeded window. */
    async function signedInPerson(window?: StepUpFactor) {
      const user = await createTestUser({ isEmailVerified: true });
      const { token, sessionPublicId } = await generateTestTokenAndSession({
        userId: user.public_id,
      });
      if (window) await seedRecentStepUpForTestUser(user.public_id, sessionPublicId, window);
      return { user, token, sessionPublicId };
    }

    /** Enrolls an authenticator app over the API on a settled `mfa` window; returns its codes. */
    async function personWithApp() {
      const person = await signedInPerson('mfa');
      const enroll = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/auth/me/mfa/enroll'),
        token: person.token,
        payload: { method_type: 'MFA_TOTP' },
      });
      expect(enroll.statusCode, enroll.body).toBe(200);
      const { secret } = (enroll.json() as { data: { secret: string } }).data;
      const confirm = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/auth/me/mfa/enroll/confirm'),
        token: person.token,
        payload: { code: await unspentTotpCode(secret) },
      });
      expect(confirm.statusCode, confirm.body).toBe(200);
      const { recovery_codes: enrollmentCodes } = (
        confirm.json() as { data: { recovery_codes: string[] } }
      ).data;
      return { ...person, secret, enrollmentCodes };
    }

    function replaceCodes(options: {
      token: string;
      payload?: unknown;
      headers?: Record<string, string>;
    }) {
      return injectAuthenticated(app, {
        method: 'POST',
        url: recoveryCodesUrl,
        token: options.token,
        payload: options.payload ?? {},
        ...(options.headers ? { headers: options.headers } : {}),
      });
    }

    /** Signs in by email code and answers the 2FA challenge with `recoveryCode`. */
    async function signInWithRecoveryCode(options: { email: string; recoveryCode: string }) {
      const login = await signInWithEmailCode(app, { email: options.email });
      expect(login.statusCode, login.body).toBe(200);
      const { mfa_session_token: mfaSessionToken } = (
        login.json() as { data: { mfa_session_token: string } }
      ).data;
      expect(mfaSessionToken).toBeTypeOf('string');
      return injectUnauthenticated(app, {
        method: 'POST',
        url: testApiPath('/auth/mfa/login'),
        payload: { mfa_session_token: mfaSessionToken, recovery_code: options.recoveryCode },
      });
    }

    it('returns 401 without authentication', async () => {
      const response = await injectUnauthenticated(app, {
        method: 'POST',
        url: recoveryCodesUrl,
        payload: {},
      });
      expect(response.statusCode, response.body).toBe(401);
    });

    it('returns 403 without a re-sign-in on this session', async () => {
      // The enrolling session holds a strong window; another session of the same person holds none.
      const { user } = await personWithApp();
      const otherToken = await generateTestToken({ userId: user.public_id });
      const response = await replaceCodes({ token: otherToken });
      expect(response.statusCode, response.body).toBe(403);
      const { error } = response.json() as ErrorEnvelope;
      expect(error.detail).toBeTypeOf('string');
      expect(error.reason).toBeUndefined();
    });

    it.each(['provisional_mfa', 'provisional_passkey'] as const)(
      'returns 403 on a weak %s window (K3)',
      async (window) => {
        const { user, sessionPublicId, token } = await personWithApp();
        await seedRecentStepUpForTestUser(user.public_id, sessionPublicId, window);
        const response = await replaceCodes({ token });
        expect(response.statusCode, response.body).toBe(403);
        expect((response.json() as ErrorEnvelope).error.reason).toBeUndefined();
      },
    );

    it('returns 409 mfa_not_enabled without an authenticator app — a passkey alone does not count', async () => {
      const { user, token } = await signedInPerson('email_code');
      await getOperatorDatabase()
        .insert(webauthn_credentials)
        .values({
          public_id: generatePublicId('webauthnCredential'),
          user_id: user.id,
          credential_id: randomBytes(32).toString('base64url'),
          public_key: randomBytes(32).toString('base64url'),
          transports: ['internal'],
        });

      const response = await replaceCodes({ token });
      expect(response.statusCode, response.body).toBe(409);
      expect((response.json() as ErrorEnvelope).error.reason).toBe('mfa_not_enabled');

      // Nothing written: no recovery code, no audit row, no email.
      const codes = await getOperatorDatabase()
        .select({ id: mfa_recovery_codes.id })
        .from(mfa_recovery_codes)
        .where(eq(mfa_recovery_codes.user_id, user.id));
      expect(codes).toHaveLength(0);
      const audits = await getOperatorDatabase()
        .select({ id: audit_outbox.id })
        .from(audit_outbox)
        .where(eq(audit_outbox.action, 'auth.mfa.recovery_codes_regenerate'));
      expect(audits).toHaveLength(0);
    });

    it('returns 400 for any body field and for a missing body (the route schema wants {})', async () => {
      const { token } = await personWithApp();
      const response = await replaceCodes({ token, payload: { count: 5 } });
      expect(response.statusCode, response.body).toBe(400);
      const missingBody = await injectAuthenticated(app, {
        method: 'POST',
        url: recoveryCodesUrl,
        token,
      });
      expect(missingBody.statusCode, missingBody.body).toBe(400);
    });

    it('replaces the codes: 10 new ones, no-store, the old ones fail at sign-in, the new ones pass, one email and one audit row', async () => {
      const { user, token, enrollmentCodes } = await personWithApp();

      const response = await replaceCodes({ token });
      expect(response.statusCode, response.body).toBe(200);
      expect(String(response.headers['cache-control'])).toContain('no-store');
      const { recovery_codes: newCodes } = (
        response.json() as { data: { recovery_codes: string[] } }
      ).data;
      expect(newCodes).toHaveLength(10);
      expect(new Set(newCodes).size).toBe(10);
      for (const code of newCodes) expect(code).toMatch(/^[A-Z2-9]{12}$/);
      expect(newCodes.some((code) => enrollmentCodes.includes(code))).toBe(false);

      // Exactly 10 live codes remain; the enrollment's are marked used, not deleted.
      const liveCodes = await getOperatorDatabase()
        .select({ id: mfa_recovery_codes.id })
        .from(mfa_recovery_codes)
        .where(and(eq(mfa_recovery_codes.user_id, user.id), isNull(mfa_recovery_codes.used_at)));
      expect(liveCodes).toHaveLength(10);
      const allCodes = await getOperatorDatabase()
        .select({ id: mfa_recovery_codes.id })
        .from(mfa_recovery_codes)
        .where(eq(mfa_recovery_codes.user_id, user.id));
      expect(allCodes).toHaveLength(20);

      const notices = await getOperatorDatabase()
        .select({ to: mail_outbox.to_addresses, html: mail_outbox.html })
        .from(mail_outbox)
        .where(eq(mail_outbox.subject, 'Your two-factor recovery codes were replaced'));
      expect(notices).toHaveLength(1);
      expect(notices[0]?.to).toEqual([user.email]);
      // The email never carries a code.
      for (const code of newCodes) expect(notices[0]?.html).not.toContain(code);

      const audits = await getOperatorDatabase()
        .select({
          actor: audit_outbox.actor_user_public_id,
          severity: audit_outbox.severity,
          metadata: audit_outbox.metadata,
        })
        .from(audit_outbox)
        .where(eq(audit_outbox.action, 'auth.mfa.recovery_codes_regenerate'));
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({ actor: user.public_id, severity: 'WARNING' });
      expect(audits[0]?.metadata).toMatchObject({
        mfa_method_id: expect.stringMatching(/^am_[a-z0-9]{21}$/),
      });
      for (const code of newCodes) expect(JSON.stringify(audits[0])).not.toContain(code);

      // An old code stops working at sign-in; a new one passes.
      const withOldCode = await signInWithRecoveryCode({
        email: user.email,
        recoveryCode: enrollmentCodes[0]!,
      });
      expect(withOldCode.statusCode, withOldCode.body).toBe(401);
      const withNewCode = await signInWithRecoveryCode({
        email: user.email,
        recoveryCode: newCodes[0]!,
      });
      expect(withNewCode.statusCode, withNewCode.body).toBe(200);
    });

    it('never replays the answer: the same X-Idempotency-Key twice gives two different sets (MF4)', async () => {
      const { user, token } = await personWithApp();
      const idempotencyKey = `idem-${randomUUID()}`;

      const first = await replaceCodes({
        token,
        headers: { 'x-idempotency-key': idempotencyKey },
      });
      expect(first.statusCode, first.body).toBe(200);
      const second = await replaceCodes({
        token,
        headers: { 'x-idempotency-key': idempotencyKey },
      });
      expect(second.statusCode, second.body).toBe(200);
      expect(second.headers['x-idempotency-replay']).toBeUndefined();

      const firstCodes = (first.json() as { data: { recovery_codes: string[] } }).data
        .recovery_codes;
      const secondCodes = (second.json() as { data: { recovery_codes: string[] } }).data
        .recovery_codes;
      expect(secondCodes.some((code) => firstCodes.includes(code))).toBe(false);

      // The first set stopped working when the second was made.
      const withFirstSet = await signInWithRecoveryCode({
        email: user.email,
        recoveryCode: firstCodes[0]!,
      });
      expect(withFirstSet.statusCode, withFirstSet.body).toBe(401);
    });

    it('a person whose only app is still provisional passes the strong gate with an email code', async () => {
      // §4.10: no settled 2FA, so the email-code window is strong (AT15).
      const { user, token, sessionPublicId } = await signedInPerson('email_code');
      const enroll = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/auth/me/mfa/enroll'),
        token,
        payload: { method_type: 'MFA_TOTP' },
      });
      const { secret } = (enroll.json() as { data: { secret: string } }).data;
      const confirm = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/auth/me/mfa/enroll/confirm'),
        token,
        payload: { code: await unspentTotpCode(secret) },
      });
      expect(confirm.statusCode, confirm.body).toBe(200);
      await seedRecentStepUpForTestUser(user.public_id, sessionPublicId, 'email_code');

      const response = await replaceCodes({ token });
      expect(response.statusCode, response.body).toBe(200);
    });
  });

  /**
   * D-F1 (K2, AC-20 — the authenticator-app half): an app added during a weak re-sign-in is not
   * settled for 72 hours, and always on the session that added it. Before R5 only an email-code
   * window marked it, so a 72-hour provisional factor could turn into a settled one in minutes.
   */
  describe('D-F1: an app enrolled under a not-settled window is provisional (AC-20)', () => {
    /** Inits and confirms an authenticator app on `token`'s session; returns its secret. */
    async function enrollApp(token: string): Promise<string> {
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
      return secret;
    }

    /** The live app's two "not settled" marks. */
    async function liveAppMarks(userId: number) {
      const [row] = await getOperatorDatabase()
        .select({
          provisionalUntil: auth_methods.provisional_until,
          enrolledOn: auth_methods.enrolled_on_session_public_id,
        })
        .from(auth_methods)
        .where(
          and(
            eq(auth_methods.user_id, userId),
            eq(auth_methods.method_type, 'MFA_TOTP'),
            isNull(auth_methods.revoked_at),
          ),
        );
      return row;
    }

    async function verifyTotp(options: { token: string; code: string }) {
      const verify = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/auth/me/mfa/verify'),
        token: options.token,
        payload: { code: options.code },
      });
      expect(verify.statusCode, verify.body).toBe(200);
    }

    it('regression: app A under email_code → re-sign-in with A (provisional_mfa) → app B is provisional', async () => {
      const user = await createTestUser({ isEmailVerified: true });
      const adding = await generateTestTokenAndSession({ userId: user.public_id });
      await seedRecentStepUpForTestUser(user.public_id, adding.sessionPublicId, 'email_code');

      const secretA = await enrollApp(adding.token);
      await verifyTotp({ token: adding.token, code: await unspentTotpCode(secretA) });
      expect(await redisConnection.get(`step-up:${user.public_id}:${adding.sessionPublicId}`)).toBe(
        'provisional_mfa',
      );

      // App B, added under the weak provisional_mfa window, replaces A — and is not settled.
      const secretB = await enrollApp(adding.token);
      const marks = await liveAppMarks(user.id);
      expect(marks?.enrolledOn).toBe(adding.sessionPublicId);
      const provisionalForMilliseconds = (marks?.provisionalUntil?.getTime() ?? 0) - Date.now();
      expect(provisionalForMilliseconds).toBeGreaterThan(
        (PROVISIONAL_FACTOR_PERIOD_SECONDS - 60) * 1000,
      );

      // On another session B's code opens only a weak window, which cannot sign out everywhere.
      const other = await generateTestTokenAndSession({ userId: user.public_id });
      await verifyTotp({ token: other.token, code: await unspentTotpCode(secretB) });
      expect(await redisConnection.get(`step-up:${user.public_id}:${other.sessionPublicId}`)).toBe(
        'provisional_mfa',
      );
      const signOutEverywhereElse = await injectAuthenticated(app, {
        method: 'DELETE',
        url: testApiPath('/auth/me/sessions'),
        token: other.token,
      });
      expect(signOutEverywhereElse.statusCode, signOutEverywhereElse.body).toBe(403);
    });

    it.each(['provisional_mfa', 'provisional_passkey'] as const)(
      'an app enrolled under a %s window carries both marks',
      async (window) => {
        const user = await createTestUser({ isEmailVerified: true });
        const { token, sessionPublicId } = await generateTestTokenAndSession({
          userId: user.public_id,
        });
        await seedRecentStepUpForTestUser(user.public_id, sessionPublicId, window);
        await enrollApp(token);
        const marks = await liveAppMarks(user.id);
        expect(marks?.enrolledOn).toBe(sessionPublicId);
        expect(marks?.provisionalUntil).toBeInstanceOf(Date);
      },
    );

    it.each(['mfa', 'passkey'] as const)(
      'an app enrolled under a settled %s window is settled at once',
      async (window) => {
        const user = await createTestUser({ isEmailVerified: true });
        const { token, sessionPublicId } = await generateTestTokenAndSession({
          userId: user.public_id,
        });
        await seedRecentStepUpForTestUser(user.public_id, sessionPublicId, window);
        await enrollApp(token);
        expect(await liveAppMarks(user.id)).toEqual({ provisionalUntil: null, enrolledOn: null });
      },
    );
  });

  describe('pre-hijacking guard: unverified email cannot seed a login factor', () => {
    it('rejects MFA enrollment with 403 for an UNVERIFIED account, even after a valid step-up', async () => {
      // Account pre-hijacking (Trojan-credential variant): an attacker who pre-registers a
      // victim's email holds an UNVERIFIED account. A step-up is
      // a factor they control, so it must NOT let them seed an MFA method — which would survive the
      // victim's account recovery (recovery revokes sessions, not enrolled factors). Email
      // verification is the gate that the pre-registering attacker cannot pass.
      const user = await createTestUser({ isEmailVerified: false });
      const token = await generateTestToken({ userId: user.public_id });

      const stepUp = await stepUpByEmailCode({ token, email: user.email });
      expect(stepUp.statusCode, stepUp.body).toBe(200);

      const enroll = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/auth/me/mfa/enroll'),
        token,
        payload: { method_type: 'MFA_TOTP' },
      });
      expect(enroll.statusCode, enroll.body).toBe(403);
      expect((enroll.json() as { error: { code: string } }).error.code).toBe('forbidden');
    });
  });
});

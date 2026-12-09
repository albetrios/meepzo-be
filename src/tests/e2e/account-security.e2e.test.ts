import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { generate as generateTotpCode } from 'otplib';
import { asc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/server';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  injectAuthenticated,
  injectUnauthenticated,
  type InjectHttpResult,
} from '@/tests/helpers/test-http-inject.helper.js';
import { generateTestTokenAndSession, signInWithEmailCode } from '@/tests/helpers/test-auth.js';
import { seedRecentStepUpForTestUser } from '@/tests/helpers/test-step-up.helper.js';
import { captureNextVerificationCode } from '@/tests/helpers/verification-code.helper.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import {
  createSoftwareAuthenticationResponse,
  createSoftwareRegistrationResponse,
  createSoftwareWebauthnCredential,
  type SoftwareWebauthnCredential,
} from '@/tests/helpers/webauthn-authenticator.helper.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { TRUSTED_DEVICE_COOKIE_NAME } from '@/domains/auth/auth.http.util.js';
import { webauthn_credentials } from '@/domains/auth/sub-domains/auth-webauthn/webauthn-credential.schema.js';
import { audit_outbox } from '@/domains/audit/audit-outbox.schema.js';
import { mail_outbox } from '@/infrastructure/mail/mail-outbox.schema.js';
import enErrors from '@/shared/locales/en/errors.json' with { type: 'json' };
import enMail from '@/shared/locales/en/mail.json' with { type: 'json' };

/** The browser origin the passkey ceremonies run on — the `ALLOWED_ORIGINS` entry from `src/tests/setup.ts`. */
const BROWSER_ORIGIN = 'http://localhost:3000';

/** Browser A — "this browser": Chrome on a Mac. */
const THIS_BROWSER_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** Browser B — "another browser": Firefox on Windows. */
const OTHER_BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';

/** The 72-hour "not settled" period (`PROVISIONAL_FACTOR_PERIOD_SECONDS`), in milliseconds. */
const PROVISIONAL_PERIOD_MILLISECONDS = 72 * 60 * 60 * 1000;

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

type CeremonyOptionsBody<Options> = { data: { options: Options; challenge_token: string } };

/** The error envelope's `reason` and `detail`. */
function errorOf(response: InjectHttpResult) {
  return (response.json() as { error?: { reason?: string; detail?: string } }).error;
}

/** The strong gate's refusal (K3): 403 `errors:strongStepUpRequired`, with no `reason` field. */
function expectStrongStepUpRequired(response: InjectHttpResult): void {
  expect(response.statusCode, response.body).toBe(403);
  expect(errorOf(response)?.reason).toBeUndefined();
  expect(['errors:strongStepUpRequired', enErrors.strongStepUpRequired]).toContain(
    errorOf(response)?.detail,
  );
}

/** One device of `GET /auth/me/trusted-devices` (change-sign-in § 3.6). */
interface TrustedDeviceBody {
  id: string;
  browser: string | null;
  device: string | null;
  is_current: boolean;
}

/** A passkey added over the API: the authenticator's key, its `wac_` id and the user handle. */
type AddedPasskey = {
  credential: SoftwareWebauthnCredential;
  credentialPublicId: string;
  userHandle: string;
};

/** A browser signed in over the API: its session's bearer and its `trusted_device` cookie value. */
type SignedInBrowser = { token: string; trustedDeviceToken: string };

/**
 * The account-security journey of change-sign-in (ROUTE row R8, AC-19 support; routes-final § 2, 3
 * and 5): a person with 2FA and a settled passkey, signed in on two browsers that each trusted
 * themselves, re-signs in with the passkey on this browser, revokes the other browser's trusted
 * device, and moves their sign-in address — every step over the real routes, every new action in
 * the audit trail in order. The negative branch: a passkey not settled yet (K2) opens only a weak
 * window, which the strong gate (K3) refuses.
 */
describe('Cross-domain e2e: account security (passkey re-sign-in → trusted devices → email change)', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
  });

  /** Adds a passkey on `token`'s session, under whatever step-up window it holds (routes 6). */
  async function registerPasskey(token: string): Promise<AddedPasskey> {
    const optionsResponse = await injectAuthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/me/webauthn/register/options'),
      token,
      payload: {},
    });
    expect(optionsResponse.statusCode, optionsResponse.body).toBe(200);
    const registration = (
      optionsResponse.json() as CeremonyOptionsBody<PublicKeyCredentialCreationOptionsJSON>
    ).data;
    const credential = createSoftwareWebauthnCredential();
    const verified = await injectAuthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/me/webauthn/register/verify'),
      token,
      headers: { origin: BROWSER_ORIGIN, 'user-agent': THIS_BROWSER_USER_AGENT },
      payload: {
        challenge_token: registration.challenge_token,
        response: createSoftwareRegistrationResponse({
          credential,
          creationOptions: registration.options,
          origin: BROWSER_ORIGIN,
        }),
      },
    });
    expect(verified.statusCode, verified.body).toBe(200);
    return {
      credential,
      credentialPublicId: (verified.json() as { data: { credential_id: string } }).data
        .credential_id,
      userHandle: registration.options.user.id,
    };
  }

  /** The passkey re-sign-in on `token`'s session: options (route 8), the signed assertion, verify (route 9). */
  async function stepUpWithPasskey(options: {
    token: string;
    passkey: AddedPasskey;
  }): Promise<InjectHttpResult> {
    const optionsResponse = await injectAuthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/me/webauthn/step-up/options'),
      token: options.token,
      payload: {},
    });
    expect(optionsResponse.statusCode, optionsResponse.body).toBe(200);
    const stepUp = (
      optionsResponse.json() as CeremonyOptionsBody<PublicKeyCredentialRequestOptionsJSON>
    ).data;
    return injectAuthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/me/webauthn/step-up/verify'),
      token: options.token,
      headers: { origin: BROWSER_ORIGIN },
      payload: {
        challenge_token: stepUp.challenge_token,
        response: createSoftwareAuthenticationResponse({
          credential: options.passkey.credential,
          requestOptions: stepUp.options,
          origin: BROWSER_ORIGIN,
          userHandle: options.passkey.userHandle,
        }),
      },
    });
  }

  /**
   * A person who turned 2FA on and added a passkey from a setup session: the authenticator app and
   * the passkey are both added under an `mfa` window (seeded, as `step-up-passkey.integration.test.ts`
   * seeds it), so both are settled at once (K2).
   */
  async function personWithTwoFactorAndSettledPasskey() {
    const user = await createTestUser({ isEmailVerified: true });
    const setupSession = await generateTestTokenAndSession({ userId: user.public_id });
    await seedRecentStepUpForTestUser(user.public_id, setupSession.sessionPublicId, 'mfa');
    const enroll = await injectAuthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/me/mfa/enroll'),
      token: setupSession.token,
      payload: { method_type: 'MFA_TOTP' },
    });
    expect(enroll.statusCode, enroll.body).toBe(200);
    const { secret } = (enroll.json() as { data: { secret: string } }).data;
    const confirm = await injectAuthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/me/mfa/enroll/confirm'),
      token: setupSession.token,
      payload: { code: await unspentTotpCode(secret) },
    });
    expect(confirm.statusCode, confirm.body).toBe(200);
    const passkey = await registerPasskey(setupSession.token);
    return { user, secret, setupSession, passkey };
  }

  /** Signs in by email code, then the 2FA code with "trust this device" ticked, from `userAgent`. */
  async function signInAndTrustThisBrowser(options: {
    email: string;
    secret: string;
    userAgent: string;
  }): Promise<SignedInBrowser> {
    const firstFactor = await signInWithEmailCode(app, {
      email: options.email,
      headers: { 'user-agent': options.userAgent },
    });
    expect(firstFactor.statusCode, firstFactor.body).toBe(200);
    const { mfa_session_token: mfaSessionToken } = (
      firstFactor.json() as { data: { mfa_session_token: string } }
    ).data;
    const secondFactor = await injectUnauthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/mfa/login'),
      headers: { 'user-agent': options.userAgent },
      payload: {
        mfa_session_token: mfaSessionToken,
        totp_code: await unspentTotpCode(options.secret),
        trust_device: true,
      },
    });
    expect(secondFactor.statusCode, secondFactor.body).toBe(200);
    const trustedDeviceToken = secondFactor.cookies[TRUSTED_DEVICE_COOKIE_NAME];
    expect(trustedDeviceToken, 'the 2FA sign-in sets the trusted_device cookie').toBeTruthy();
    return {
      token: (secondFactor.json() as { data: { access_token: string } }).data.access_token,
      trustedDeviceToken: trustedDeviceToken ?? '',
    };
  }

  /** `GET /auth/me/trusted-devices` (route 10) from `browser`, its cookie sent. */
  function listTrustedDevices(browser: SignedInBrowser) {
    return injectAuthenticated(app, {
      method: 'GET',
      url: testApiPath('/auth/me/trusted-devices'),
      token: browser.token,
      cookies: { [TRUSTED_DEVICE_COOKIE_NAME]: browser.trustedDeviceToken },
    });
  }

  /** Route 10's answer, expecting a 200. */
  function trustedDevicesOf(response: InjectHttpResult): TrustedDeviceBody[] {
    expect(response.statusCode, response.body).toBe(200);
    return (response.json() as { data: TrustedDeviceBody[] }).data;
  }

  /** `DELETE /auth/me/trusted-devices/{trusted_device_id}` (route 11) from `token`'s session. */
  function revokeTrustedDevice(options: {
    token: string;
    trustedDeviceId: string;
    cookies?: Record<string, string>;
  }) {
    return injectAuthenticated(app, {
      method: 'DELETE',
      url: testApiPath(`/auth/me/trusted-devices/${options.trustedDeviceId}`),
      token: options.token,
      ...(options.cookies ? { cookies: options.cookies } : {}),
    });
  }

  /** `GET /users/me` — the person's profile, or 401 once the session has ended. */
  function readProfile(token: string) {
    return injectAuthenticated(app, { method: 'GET', url: testApiPath('/users/me'), token });
  }

  /** The person's audit rows in the order they were written (operator connection — a fixture read). */
  function auditTrail(userPublicId: string) {
    return getOperatorDatabase()
      .select({
        action: audit_outbox.action,
        severity: audit_outbox.severity,
        metadata: audit_outbox.metadata,
      })
      .from(audit_outbox)
      .where(eq(audit_outbox.actor_user_public_id, userPublicId))
      .orderBy(asc(audit_outbox.id));
  }

  /** Mails recorded in the outbox for `address` (operator connection — a fixture read). */
  function mailsTo(address: string) {
    return getOperatorDatabase()
      .select({ subject: mail_outbox.subject, html: mail_outbox.html })
      .from(mail_outbox)
      .where(sql`${mail_outbox.to_addresses} @> ${JSON.stringify([address])}::jsonb`);
  }

  /** The stored passkey row by its `wac_` id (operator connection — a fixture read). */
  async function storedPasskey(credentialPublicId: string) {
    const [row] = await getOperatorDatabase()
      .select()
      .from(webauthn_credentials)
      .where(eq(webauthn_credentials.public_id, credentialPublicId));
    return row;
  }

  it('re-signs in with a settled passkey, revokes the other browser, moves the address; the trail holds each action in order', async () => {
    // 1. Two factors, both settled: the passkey carries no "not settled" marks (K2).
    const { user, secret, setupSession, passkey } = await personWithTwoFactorAndSettledPasskey();
    expect(await storedPasskey(passkey.credentialPublicId)).toMatchObject({
      provisional_until: null,
      enrolled_on_session_public_id: null,
    });
    // Signed in on two browsers, each trusted for 30 days at its 2FA step.
    const thisBrowser = await signInAndTrustThisBrowser({
      email: user.email,
      secret,
      userAgent: THIS_BROWSER_USER_AGENT,
    });
    const otherBrowser = await signInAndTrustThisBrowser({
      email: user.email,
      secret,
      userAgent: OTHER_BROWSER_USER_AGENT,
    });

    // 3 (first half). Both devices listed, this browser's marked current.
    const listed = trustedDevicesOf(await listTrustedDevices(thisBrowser));
    expect(listed).toHaveLength(2);
    const thisDevice = listed.find((device) => device.is_current);
    const otherDevice = listed.find((device) => !device.is_current);
    expect(thisDevice).toMatchObject({ browser: 'Chrome', device: 'Mac', is_current: true });
    expect(otherDevice).toMatchObject({ browser: 'Firefox', device: 'Windows', is_current: false });

    // Without a re-sign-in on this session the strong gate refuses the revoke (K3).
    const refused = await revokeTrustedDevice({
      token: thisBrowser.token,
      trustedDeviceId: otherDevice!.id,
      cookies: { [TRUSTED_DEVICE_COOKIE_NAME]: thisBrowser.trustedDeviceToken },
    });
    expectStrongStepUpRequired(refused);

    // 2. Passkey re-sign-in on this browser: a settled passkey answers the strong factor.
    const steppedUp = await stepUpWithPasskey({ token: thisBrowser.token, passkey });
    expect(steppedUp.statusCode, steppedUp.body).toBe(200);
    expect((steppedUp.json() as { data: unknown }).data).toEqual({
      stepped_up: true,
      factor: 'passkey',
    });

    // 3. Revoke the other browser's device: 204, and no cookie cleared (it is not this browser's).
    const revoked = await revokeTrustedDevice({
      token: thisBrowser.token,
      trustedDeviceId: otherDevice!.id,
      cookies: { [TRUSTED_DEVICE_COOKIE_NAME]: thisBrowser.trustedDeviceToken },
    });
    expect(revoked.statusCode, revoked.body).toBe(204);
    expect(revoked.cookies[TRUSTED_DEVICE_COOKIE_NAME]).toBeUndefined();
    const afterRevoke = trustedDevicesOf(await listTrustedDevices(thisBrowser));
    expect(afterRevoke.map((device) => [device.id, device.is_current])).toEqual([
      [thisDevice!.id, true],
    ]);

    // 4. Change the email: ask (the passkey window is strong), the code reaches the new address, confirm.
    const previousEmail = user.email;
    const newEmail = `moved-${randomUUID().slice(0, 12)}@example.com`;
    const codePromise = captureNextVerificationCode(newEmail);
    const asked = await injectAuthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/me/email-change'),
      token: thisBrowser.token,
      payload: { email: newEmail },
    });
    expect(asked.statusCode, asked.body).toBe(200);
    expect((asked.json() as { data: { new_email: string } }).data.new_email).toBe(newEmail);
    const code = await codePromise;
    const confirmed = await injectAuthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/me/email-change/confirm'),
      token: thisBrowser.token,
      cookies: { [TRUSTED_DEVICE_COOKIE_NAME]: thisBrowser.trustedDeviceToken },
      payload: { code },
    });
    expect(confirmed.statusCode, confirmed.body).toBe(200);
    expect((confirmed.json() as { data: unknown }).data).toEqual({
      email: newEmail,
      is_email_verified: true,
    });

    // The new address is the account's email; this session still works.
    const profile = await readProfile(thisBrowser.token);
    expect(profile.statusCode, profile.body).toBe(200);
    expect((profile.json() as { data: { email: string } }).data.email).toBe(newEmail);
    // The OLD address is told (EM8), without naming the new one.
    const noticesToPreviousEmail = (await mailsTo(previousEmail)).filter(
      (mail) => mail.subject === enMail.securityNoticeEmailChangedSubject,
    );
    expect(noticesToPreviousEmail).toHaveLength(1);
    expect(noticesToPreviousEmail[0]?.html).not.toContain(newEmail);
    // Every other session ended: the other browser and the setup session answer 401.
    expect((await readProfile(otherBrowser.token)).statusCode).toBe(401);
    expect((await readProfile(setupSession.token)).statusCode).toBe(401);
    // This browser's trusted device stays (EM8, AS-BUILT R6: "every trusted device but this browser's").
    const afterChange = trustedDevicesOf(await listTrustedDevices(thisBrowser));
    expect(afterChange.map((device) => [device.id, device.is_current])).toEqual([
      [thisDevice!.id, true],
    ]);

    // 5. The audit trail: the settled passkey's registration, then the new actions in order. The
    // confirm writes no `auth.trusted_device.revoke` (reason `email_changed`): the other device was
    // already revoked and this browser's stays, so it ended none — an empty list records nothing.
    const trail = await auditTrail(user.public_id);
    const registered = trail.filter((row) => row.action === 'auth.webauthn.register');
    expect(registered.map((row) => row.metadata)).toEqual([
      { credential_id: passkey.credentialPublicId, settled: true },
    ]);
    const actions = trail.map((row) => row.action);
    const stepUpIndex = actions.indexOf('auth.webauthn.step_up');
    expect(stepUpIndex, actions.join(', ')).toBeGreaterThanOrEqual(0);
    const fromStepUp = trail.slice(stepUpIndex);
    expect(fromStepUp.map((row) => row.action)).toEqual([
      'auth.webauthn.step_up',
      'auth.trusted_device.revoke',
      'user.email.change_request',
      'user.email.change',
    ]);
    expect(fromStepUp[0]?.metadata).toEqual({
      factor: 'passkey',
      credential_id: passkey.credentialPublicId,
    });
    expect(fromStepUp[1]?.metadata).toEqual({
      trusted_device_ids: [otherDevice!.id],
      reason: 'revoked_by_user',
    });
    expect(fromStepUp[3]?.severity).toBe('WARNING');
    for (const row of fromStepUp.slice(2)) {
      expect(JSON.stringify(row.metadata)).not.toContain(newEmail);
      expect(JSON.stringify(row.metadata)).not.toContain(previousEmail);
    }
  });

  it('a passkey not settled yet, on the session that added it, opens only a weak window: the device revoke is a 403', async () => {
    const user = await createTestUser({ isEmailVerified: true });
    const { token, sessionPublicId } = await generateTestTokenAndSession({
      userId: user.public_id,
    });
    // The person's only passkey, added under an email-code window: not settled for 72 hours, and
    // never on this session (K2).
    await seedRecentStepUpForTestUser(user.public_id, sessionPublicId, 'email_code');
    const passkey = await registerPasskey(token);
    const stored = await storedPasskey(passkey.credentialPublicId);
    expect(stored?.enrolled_on_session_public_id).toBe(sessionPublicId);
    expect(stored?.provisional_until?.getTime() ?? 0).toBeGreaterThan(
      Date.now() + PROVISIONAL_PERIOD_MILLISECONDS - 60_000,
    );

    // The passkey re-sign-in replaces the session's (strong) email-code window with a weak one.
    const steppedUp = await stepUpWithPasskey({ token, passkey });
    expect(steppedUp.statusCode, steppedUp.body).toBe(200);
    expect((steppedUp.json() as { data: unknown }).data).toEqual({
      stepped_up: true,
      factor: 'provisional_passkey',
    });

    // A person without 2FA holds no trusted device (§ 3.10), so the id names none: the strong gate
    // refuses before the lookup that would answer 404.
    const refused = await revokeTrustedDevice({
      token,
      trustedDeviceId: generatePublicId('trustedDevice'),
    });
    expectStrongStepUpRequired(refused);
  });
});

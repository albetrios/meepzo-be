import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/server';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import {
  injectAuthenticated,
  injectUnauthenticated,
  type InjectHttpResult,
} from '@/tests/helpers/test-http-inject.helper.js';
import { waitForResponseSettlement } from '@/tests/helpers/response-settlement.helper.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { generateTestTokenAndSession, signInWithEmailCode } from '@/tests/helpers/test-auth.js';
import { seedRecentStepUpForTestUser } from '@/tests/helpers/test-step-up.helper.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import {
  createSoftwareAuthenticationResponse,
  createSoftwareRegistrationResponse,
  createSoftwareWebauthnCredential,
  type SoftwareWebauthnCredential,
} from '@/tests/helpers/webauthn-authenticator.helper.js';
import { redisConnection } from '@/infrastructure/cache/redis.client.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import type { StepUpFactor } from '@/shared/utils/auth/recent-step-up.util.js';
import { webauthn_credentials } from '@/domains/auth/sub-domains/auth-webauthn/webauthn-credential.schema.js';
import { sessions } from '@/domains/auth/sub-domains/auth-session/auth-session.schema.js';
import enErrors from '@/shared/locales/en/errors.json' with { type: 'json' };

/** The browser origin the passkey ceremonies run on — the `ALLOWED_ORIGINS` entry from `src/tests/setup.ts`. */
const BROWSER_ORIGIN = 'http://localhost:3000';

/** Chrome on macOS — the default name of a passkey added from it is "Chrome on Mac" (PK2). */
const CHROME_ON_MAC_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** A browser token without any device token — the default name is the browser alone (PK2). */
const CHROME_WITHOUT_DEVICE_USER_AGENT = 'Chrome/131.0.0.0';

/** The 72-hour "not settled" period (`PROVISIONAL_FACTOR_PERIOD_SECONDS`), in milliseconds. */
const PROVISIONAL_PERIOD_MILLISECONDS = 72 * 60 * 60 * 1000;

/** The fields of the Passkey object (routes 5, 7) — never key material nor the "not settled" marks (PK12). */
const PASSKEY_OBJECT_FIELDS = [
  'backed_up',
  'created_at',
  'device_type',
  'id',
  'last_used_at',
  'name',
  'transports',
];

type CeremonyOptionsBody<Options> = { data: { options: Options; challenge_token: string } };

type ErrorEnvelope = {
  error?: { reason?: string; detail?: string; errors?: Array<{ field: string }> };
};

/** The response parts a test reads, shared by the inject helpers and a raw `app.inject`. */
type ReadableResponse = Pick<InjectHttpResult, 'statusCode' | 'body' | 'json'>;

/** The error envelope's `reason`, `detail` and field errors. */
function errorOf(response: ReadableResponse) {
  return (response.json() as ErrorEnvelope).error;
}

/** The session's step-up window key (`step-up:<user>:<session>`, `recent-step-up.util.ts`). */
function stepUpWindowKey(options: { userPublicId: string; sessionPublicId: string }): string {
  return `step-up:${options.userPublicId}:${options.sessionPublicId}`;
}

/** The access token's claims, read the way the organization-MFA suite reads `amr`. */
function accessTokenClaims(accessToken: string): { amr?: string[] } {
  return JSON.parse(Buffer.from(accessToken.split('.')[1] ?? '', 'base64url').toString('utf8'));
}

/**
 * The passkey re-sign-in (change-sign-in R3, routes-final § 2, PKC12): routes 5–9 under
 * `/auth/me/webauthn`, with a software P-256 authenticator producing real attestations and
 * assertions — the acceptance rows of the brief: a settled passkey opens a strong window, a passkey
 * added under an email-code window only a weak one, a sign-in or another session's challenge never
 * re-signs in, a passkey is not 2FA, the rename and the newest-first, named list.
 */
describe('Passkey re-sign-in (routes 5–9)', () => {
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

  type SignedInPerson = {
    user: Awaited<ReturnType<typeof createTestUser>>;
    token: string;
    sessionPublicId: string;
  };

  /** A passkey added over the API: the authenticator's key, its `wac_` id and the user handle. */
  type AddedPasskey = {
    credential: SoftwareWebauthnCredential;
    credentialPublicId: string;
    userHandle: string;
  };

  /** A signed-in person with a verified email and no 2FA. */
  async function signedInPerson(): Promise<SignedInPerson> {
    const user = await createTestUser({ isEmailVerified: true });
    const signedIn = await generateTestTokenAndSession({ userId: user.public_id });
    return { user, ...signedIn };
  }

  /** Removes the session's step-up window, so only a later re-sign-in can open one. */
  async function clearStepUpWindow(person: SignedInPerson): Promise<void> {
    await redisConnection.del(
      stepUpWindowKey({
        userPublicId: person.user.public_id,
        sessionPublicId: person.sessionPublicId,
      }),
    );
  }

  /** The session's step-up window factor, or `null` when it has none. */
  function readStepUpWindow(person: SignedInPerson): Promise<string | null> {
    return redisConnection.get(
      stepUpWindowKey({
        userPublicId: person.user.public_id,
        sessionPublicId: person.sessionPublicId,
      }),
    );
  }

  /**
   * Sends the register-verify request (route 6). `userAgent: null` sends no `User-Agent` at all:
   * light-my-request adds `lightMyRequest` unless the header is explicitly `undefined`, which the
   * inject helpers' string headers cannot express.
   */
  async function submitRegistration(options: {
    token: string;
    payload: Record<string, unknown>;
    userAgent: string | null;
  }): Promise<ReadableResponse> {
    if (options.userAgent === null) {
      const response = await app.inject({
        method: 'POST',
        url: testApiPath('/auth/me/webauthn/register/verify'),
        headers: {
          authorization: `Bearer ${options.token}`,
          origin: BROWSER_ORIGIN,
          'user-agent': undefined,
        },
        payload: options.payload,
      });
      await waitForResponseSettlement(app);
      return response;
    }
    return injectAuthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/me/webauthn/register/verify'),
      token: options.token,
      headers: { origin: BROWSER_ORIGIN, 'user-agent': options.userAgent },
      payload: options.payload,
    });
  }

  /** Adds a passkey on `token`'s session under whatever step-up window it holds (routes 6). */
  async function registerPasskey(options: {
    token: string;
    name?: string;
    userAgent?: string | null;
  }): Promise<AddedPasskey & { response: ReadableResponse }> {
    const optionsResponse = await injectAuthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/me/webauthn/register/options'),
      token: options.token,
      payload: {},
    });
    expect(optionsResponse.statusCode, optionsResponse.body).toBe(200);
    const registration = (
      optionsResponse.json() as CeremonyOptionsBody<PublicKeyCredentialCreationOptionsJSON>
    ).data;
    const credential = createSoftwareWebauthnCredential();
    const response = await submitRegistration({
      token: options.token,
      userAgent: options.userAgent === undefined ? CHROME_ON_MAC_USER_AGENT : options.userAgent,
      payload: {
        challenge_token: registration.challenge_token,
        response: createSoftwareRegistrationResponse({
          credential,
          creationOptions: registration.options,
          origin: BROWSER_ORIGIN,
        }),
        ...(options.name === undefined ? {} : { name: options.name }),
      },
    });
    expect(response.statusCode, response.body).toBe(200);
    const added = (response.json() as { data: { credential_id: string } }).data;
    return {
      credential,
      credentialPublicId: added.credential_id,
      userHandle: registration.options.user.id,
      response,
    };
  }

  /** Adds a passkey under a `factor` window on the person's session, then closes the window. */
  async function addPasskeyUnder(options: {
    person: SignedInPerson;
    factor: StepUpFactor;
  }): Promise<AddedPasskey> {
    await seedRecentStepUpForTestUser(
      options.person.user.public_id,
      options.person.sessionPublicId,
      options.factor,
    );
    const passkey = await registerPasskey({ token: options.person.token });
    await clearStepUpWindow(options.person);
    return passkey;
  }

  /** Starts a passkey re-sign-in (route 8). */
  function requestStepUpOptions(token: string): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/me/webauthn/step-up/options'),
      token,
      payload: {},
    });
  }

  /** Reads route 8's answer, expecting a 200. */
  function stepUpOptionsOf(response: InjectHttpResult) {
    expect(response.statusCode, response.body).toBe(200);
    return (response.json() as CeremonyOptionsBody<PublicKeyCredentialRequestOptionsJSON>).data;
  }

  /** Signs `requestOptions` with the passkey, as the browser would. */
  function assertionFor(options: {
    passkey: AddedPasskey;
    requestOptions: PublicKeyCredentialRequestOptionsJSON;
  }) {
    return createSoftwareAuthenticationResponse({
      credential: options.passkey.credential,
      requestOptions: options.requestOptions,
      origin: BROWSER_ORIGIN,
      userHandle: options.passkey.userHandle,
    });
  }

  /** Finishes a passkey re-sign-in (route 9). */
  function submitStepUp(options: {
    token: string;
    challengeToken: string;
    response: unknown;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/me/webauthn/step-up/verify'),
      token: options.token,
      headers: { origin: BROWSER_ORIGIN },
      payload: { challenge_token: options.challengeToken, response: options.response },
    });
  }

  /** The whole passkey re-sign-in on `token`'s session: options (route 8), then verify (route 9). */
  async function stepUpWithPasskey(options: {
    token: string;
    passkey: AddedPasskey;
  }): Promise<InjectHttpResult> {
    const stepUp = stepUpOptionsOf(await requestStepUpOptions(options.token));
    return submitStepUp({
      token: options.token,
      challengeToken: stepUp.challenge_token,
      response: assertionFor({ passkey: options.passkey, requestOptions: stepUp.options }),
    });
  }

  /** Route 9's answer, expecting a 200. */
  function stepUpResultOf(response: InjectHttpResult) {
    expect(response.statusCode, response.body).toBe(200);
    return (response.json() as { data: { stepped_up: boolean; factor: string } }).data;
  }

  /** Ends `sessionPublicId` from `token`'s session — a strong-gated route. */
  function endSession(options: { token: string; sessionPublicId: string }) {
    return injectAuthenticated(app, {
      method: 'DELETE',
      url: testApiPath(`/auth/me/sessions/${options.sessionPublicId}`),
      token: options.token,
    });
  }

  /** The stored passkey row by its `wac_` id (operator connection — a fixture read). */
  async function storedPasskey(credentialPublicId: string) {
    const [row] = await getOperatorDatabase()
      .select()
      .from(webauthn_credentials)
      .where(eq(webauthn_credentials.public_id, credentialPublicId));
    return row;
  }

  /** A passkey row written straight to the table — for the routes that never verify a signature. */
  async function insertPasskeyRow(options: { userId: number; revoked?: boolean }) {
    const [row] = await getOperatorDatabase()
      .insert(webauthn_credentials)
      .values({
        public_id: generatePublicId('webauthnCredential'),
        user_id: options.userId,
        credential_id: randomBytes(32).toString('base64url'),
        public_key: randomBytes(32).toString('base64url'),
        transports: ['internal'],
        ...(options.revoked ? { revoked_at: new Date() } : {}),
      })
      .returning();
    if (!row) throw new Error('the passkey fixture row was not written');
    return row;
  }

  /** Renames a passkey (route 7). */
  function renamePasskey(options: { token: string; credentialPublicId: string; name: string }) {
    return injectAuthenticated(app, {
      method: 'PATCH',
      url: testApiPath(`/auth/me/webauthn/credentials/${options.credentialPublicId}`),
      token: options.token,
      payload: { name: options.name },
    });
  }

  describe('a settled passkey opens a strong window', () => {
    it.each(['mfa', 'passkey'] as const)(
      'a passkey added under a %s window is settled: the re-sign-in answers passkey and ends another session (204)',
      async (factor) => {
        const person = await signedInPerson();
        const otherSession = await generateTestTokenAndSession({ userId: person.user.public_id });
        const passkey = await addPasskeyUnder({ person, factor });
        expect(await storedPasskey(passkey.credentialPublicId)).toMatchObject({
          provisional_until: null,
          enrolled_on_session_public_id: null,
        });

        const steppedUp = await stepUpWithPasskey({ token: person.token, passkey });
        expect(stepUpResultOf(steppedUp)).toEqual({ stepped_up: true, factor: 'passkey' });
        expect(await readStepUpWindow(person)).toBe('passkey');

        const ended = await endSession({
          token: person.token,
          sessionPublicId: otherSession.sessionPublicId,
        });
        expect(ended.statusCode, ended.body).toBe(204);
      },
    );

    it('a passkey without marks (added before them) answers passkey, even on the session that added it', async () => {
      const person = await signedInPerson();
      const otherSession = await generateTestTokenAndSession({ userId: person.user.public_id });
      const passkey = await addPasskeyUnder({ person, factor: 'email_code' });
      // The state of every passkey that existed before the marks: both NULL (BRIEF rule 2).
      await getOperatorDatabase()
        .update(webauthn_credentials)
        .set({ provisional_until: null, enrolled_on_session_public_id: null })
        .where(eq(webauthn_credentials.public_id, passkey.credentialPublicId));

      const steppedUp = await stepUpWithPasskey({ token: person.token, passkey });
      expect(stepUpResultOf(steppedUp)).toEqual({ stepped_up: true, factor: 'passkey' });

      const ended = await endSession({
        token: person.token,
        sessionPublicId: otherSession.sessionPublicId,
      });
      expect(ended.statusCode, ended.body).toBe(204);
    });
  });

  describe('a passkey added under an email-code window is not settled', () => {
    it('answers provisional_passkey: ending a session is refused 403, adding another passkey is allowed', async () => {
      const person = await signedInPerson();
      const otherSession = await generateTestTokenAndSession({ userId: person.user.public_id });
      const addedAt = Date.now();
      const passkey = await addPasskeyUnder({ person, factor: 'email_code' });
      const stored = await storedPasskey(passkey.credentialPublicId);
      expect(stored?.enrolled_on_session_public_id).toBe(person.sessionPublicId);
      const settlesAt = stored?.provisional_until?.getTime() ?? 0;
      expect(settlesAt).toBeGreaterThanOrEqual(addedAt + PROVISIONAL_PERIOD_MILLISECONDS - 60_000);
      expect(settlesAt).toBeLessThanOrEqual(Date.now() + PROVISIONAL_PERIOD_MILLISECONDS + 60_000);

      const steppedUp = await stepUpWithPasskey({ token: person.token, passkey });
      expect(stepUpResultOf(steppedUp)).toEqual({
        stepped_up: true,
        factor: 'provisional_passkey',
      });

      const refused = await endSession({
        token: person.token,
        sessionPublicId: otherSession.sessionPublicId,
      });
      expect(refused.statusCode, refused.body).toBe(403);
      expect(['errors:strongStepUpRequired', enErrors.strongStepUpRequired]).toContain(
        errorOf(refused)?.detail,
      );

      // A weak window is enough to add a passkey — and one added under it is not settled either.
      const another = await registerPasskey({ token: person.token });
      expect(await storedPasskey(another.credentialPublicId)).toMatchObject({
        enrolled_on_session_public_id: person.sessionPublicId,
      });
      expect((await storedPasskey(another.credentialPublicId))?.provisional_until).not.toBeNull();
    });

    it('settles on another session once its 72 hours pass, never on the session that added it', async () => {
      const person = await signedInPerson();
      const passkey = await addPasskeyUnder({ person, factor: 'email_code' });
      await getOperatorDatabase()
        .update(webauthn_credentials)
        .set({ provisional_until: new Date(Date.now() - 60_000) })
        .where(eq(webauthn_credentials.public_id, passkey.credentialPublicId));
      const otherSession = await generateTestTokenAndSession({ userId: person.user.public_id });

      const elsewhere = await stepUpWithPasskey({ token: otherSession.token, passkey });
      expect(stepUpResultOf(elsewhere).factor).toBe('passkey');

      const onTheAddingSession = await stepUpWithPasskey({ token: person.token, passkey });
      expect(stepUpResultOf(onTheAddingSession).factor).toBe('provisional_passkey');
    });
  });

  describe('the re-sign-in challenge', () => {
    it('a sign-in challenge is refused: 401 passkey_challenge_invalid, no window opened', async () => {
      const person = await signedInPerson();
      const passkey = await addPasskeyUnder({ person, factor: 'mfa' });
      const signInOptions = await injectUnauthenticated(app, {
        method: 'POST',
        url: testApiPath('/auth/webauthn/authenticate/options'),
        payload: { email: person.user.email },
      });
      expect(signInOptions.statusCode, signInOptions.body).toBe(200);
      const signIn = (
        signInOptions.json() as CeremonyOptionsBody<PublicKeyCredentialRequestOptionsJSON>
      ).data;

      const refused = await submitStepUp({
        token: person.token,
        challengeToken: signIn.challenge_token,
        response: assertionFor({ passkey, requestOptions: signIn.options }),
      });
      expect(refused.statusCode, refused.body).toBe(401);
      expect(errorOf(refused)?.reason).toBe('passkey_challenge_invalid');
      expect(await readStepUpWindow(person)).toBeNull();
    });

    it("another session's challenge is refused: 401 passkey_challenge_invalid", async () => {
      const person = await signedInPerson();
      const passkey = await addPasskeyUnder({ person, factor: 'mfa' });
      const otherSession = await generateTestTokenAndSession({ userId: person.user.public_id });
      const stepUp = stepUpOptionsOf(await requestStepUpOptions(person.token));

      const refused = await submitStepUp({
        token: otherSession.token,
        challengeToken: stepUp.challenge_token,
        response: assertionFor({ passkey, requestOptions: stepUp.options }),
      });
      expect(refused.statusCode, refused.body).toBe(401);
      expect(errorOf(refused)?.reason).toBe('passkey_challenge_invalid');
      expect(
        await redisConnection.get(
          stepUpWindowKey({
            userPublicId: person.user.public_id,
            sessionPublicId: otherSession.sessionPublicId,
          }),
        ),
      ).toBeNull();
    });
  });

  it('a passkey re-sign-in is not 2FA: no mfa_verified_at on the session, no amr after a refresh', async () => {
    const user = await createTestUser({ isEmailVerified: true });
    const signIn = await signInWithEmailCode(app, { email: user.email });
    expect(signIn.statusCode, signIn.body).toBe(200);
    const signedIn = (signIn.json() as { data: { access_token: string; session_id: string } }).data;
    const person = { user, token: signedIn.access_token, sessionPublicId: signedIn.session_id };
    const passkey = await addPasskeyUnder({ person, factor: 'mfa' });

    const steppedUp = await stepUpWithPasskey({ token: person.token, passkey });
    expect(stepUpResultOf(steppedUp).factor).toBe('passkey');

    const [session] = await getOperatorDatabase()
      .select({ mfaVerifiedAt: sessions.mfa_verified_at })
      .from(sessions)
      .where(eq(sessions.public_id, person.sessionPublicId));
    expect(session).toBeDefined();
    expect(session?.mfaVerifiedAt).toBeNull();

    const refreshed = await injectUnauthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/refresh'),
      headers: { origin: BROWSER_ORIGIN },
      cookies: { session_id: signIn.cookies.session_id ?? '' },
      payload: {},
    });
    expect(refreshed.statusCode, refreshed.body).toBe(200);
    const refreshedToken = (refreshed.json() as { data: { access_token: string } }).data
      .access_token;
    expect(accessTokenClaims(refreshedToken).amr).toBeUndefined();
  });

  describe('POST /auth/me/webauthn/step-up/options (route 8)', () => {
    it('offers only my live passkeys, with user verification required', async () => {
      const person = await signedInPerson();
      const someoneElse = await createTestUser({ isEmailVerified: true });
      const livePasskeys = [
        await insertPasskeyRow({ userId: person.user.id }),
        await insertPasskeyRow({ userId: person.user.id }),
      ];
      await insertPasskeyRow({ userId: person.user.id, revoked: true });
      await insertPasskeyRow({ userId: someoneElse.id });

      const stepUp = stepUpOptionsOf(await requestStepUpOptions(person.token));
      expect(stepUp.challenge_token).toEqual(expect.any(String));
      expect(stepUp.options.userVerification).toBe('required');
      expect(stepUp.options.challenge).toEqual(expect.any(String));
      const offered = [...(stepUp.options.allowCredentials ?? [])].sort((left, right) =>
        left.id.localeCompare(right.id),
      );
      expect(offered).toEqual(
        livePasskeys
          .map((passkey) => ({
            id: passkey.credential_id,
            type: 'public-key',
            transports: ['internal'],
          }))
          .sort((left, right) => left.id.localeCompare(right.id)),
      );
    });

    it('without a live passkey answers 409 no_passkey — a revoked one does not count', async () => {
      const person = await signedInPerson();
      const withoutAny = await requestStepUpOptions(person.token);
      expect(withoutAny.statusCode, withoutAny.body).toBe(409);
      expect(errorOf(withoutAny)?.reason).toBe('no_passkey');
      expect(['errors:noPasskey', enErrors.noPasskey]).toContain(errorOf(withoutAny)?.detail);

      await insertPasskeyRow({ userId: person.user.id, revoked: true });
      const onlyRevoked = await requestStepUpOptions(person.token);
      expect(onlyRevoked.statusCode, onlyRevoked.body).toBe(409);
      expect(errorOf(onlyRevoked)?.reason).toBe('no_passkey');
    });
  });

  describe('PATCH /auth/me/webauthn/credentials/{credential_id} (route 7)', () => {
    it('answers the passkey with the trimmed name, no re-sign-in needed', async () => {
      const person = await signedInPerson();
      const passkey = await insertPasskeyRow({ userId: person.user.id });

      const renamed = await renamePasskey({
        token: person.token,
        credentialPublicId: passkey.public_id,
        name: '  Work laptop  ',
      });
      expect(renamed.statusCode, renamed.body).toBe(200);
      const answered = (renamed.json() as { data: Record<string, unknown> }).data;
      expect(answered).toMatchObject({ id: passkey.public_id, name: 'Work laptop' });
      expect(Object.keys(answered).sort()).toEqual(PASSKEY_OBJECT_FIELDS);
      expect((await storedPasskey(passkey.public_id))?.name).toBe('Work laptop');

      const longest = await renamePasskey({
        token: person.token,
        credentialPublicId: passkey.public_id,
        name: 'n'.repeat(100),
      });
      expect(longest.statusCode, longest.body).toBe(200);
    });

    it.each([
      { case: 'blank', name: '   ' },
      { case: '101 characters', name: 'n'.repeat(101) },
    ])('refuses a $case name: 400 on name', async ({ name }) => {
      const person = await signedInPerson();
      const passkey = await insertPasskeyRow({ userId: person.user.id });

      const refused = await renamePasskey({
        token: person.token,
        credentialPublicId: passkey.public_id,
        name,
      });
      expect(refused.statusCode, refused.body).toBe(400);
      // Route-level schema errors name the field with its location (`body.<field>`).
      expect(errorOf(refused)?.errors?.map((fieldError) => fieldError.field)).toContain(
        'body.name',
      );
      expect((await storedPasskey(passkey.public_id))?.name).toBe('Passkey');
    });

    it("another person's or a revoked passkey is a 404", async () => {
      const person = await signedInPerson();
      const someoneElse = await createTestUser({ isEmailVerified: true });
      const theirs = await insertPasskeyRow({ userId: someoneElse.id });
      const revoked = await insertPasskeyRow({ userId: person.user.id, revoked: true });

      for (const credentialPublicId of [theirs.public_id, revoked.public_id]) {
        const refused = await renamePasskey({
          token: person.token,
          credentialPublicId,
          name: 'Mine now',
        });
        expect(refused.statusCode, refused.body).toBe(404);
      }
      expect((await storedPasskey(theirs.public_id))?.name).toBe('Passkey');
      expect((await storedPasskey(revoked.public_id))?.name).toBe('Passkey');
    });
  });

  describe('GET /auth/me/webauthn/credentials (route 5) and the default name (route 6)', () => {
    it('lists newest first, each with a name; a passkey added without one is named from the browser', async () => {
      const person = await signedInPerson();
      await seedRecentStepUpForTestUser(person.user.public_id, person.sessionPublicId, 'mfa');

      const chromeOnMac = await registerPasskey({
        token: person.token,
        userAgent: CHROME_ON_MAC_USER_AGENT,
      });
      const chromeOnly = await registerPasskey({
        token: person.token,
        userAgent: CHROME_WITHOUT_DEVICE_USER_AGENT,
      });
      const withoutUserAgent = await registerPasskey({ token: person.token, userAgent: null });
      const named = await registerPasskey({ token: person.token, name: '  Desk key  ' });

      expect(chromeOnMac.response.json()).toMatchObject({
        data: { verified: true, credential_id: chromeOnMac.credentialPublicId },
      });
      const answeredNames = [chromeOnMac, chromeOnly, withoutUserAgent, named].map(
        (added) => (added.response.json() as { data: { name: string } }).data.name,
      );
      expect(answeredNames).toEqual(['Chrome on Mac', 'Chrome', 'Passkey', 'Desk key']);
      expect(Object.keys((chromeOnMac.response.json() as { data: object }).data).sort()).toEqual([
        'credential_id',
        'name',
        'verified',
      ]);

      const listed = await injectAuthenticated(app, {
        method: 'GET',
        url: testApiPath('/auth/me/webauthn/credentials'),
        token: person.token,
      });
      expect(listed.statusCode, listed.body).toBe(200);
      const passkeys = (listed.json() as { data: Array<Record<string, unknown>> }).data;
      expect(passkeys.map((passkey) => passkey.id)).toEqual([
        named.credentialPublicId,
        withoutUserAgent.credentialPublicId,
        chromeOnly.credentialPublicId,
        chromeOnMac.credentialPublicId,
      ]);
      expect(passkeys.map((passkey) => passkey.name)).toEqual([
        'Desk key',
        'Passkey',
        'Chrome',
        'Chrome on Mac',
      ]);
      for (const passkey of passkeys) {
        expect(Object.keys(passkey).sort()).toEqual(PASSKEY_OBJECT_FIELDS);
      }
    });
  });
});

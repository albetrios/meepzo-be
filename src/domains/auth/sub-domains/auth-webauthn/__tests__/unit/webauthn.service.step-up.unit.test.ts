import { createHash, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Redis } from 'ioredis';
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/server';
import { ConflictError, UnauthorizedError } from '@/shared/errors/index.js';
import { WebauthnService } from '@/domains/auth/sub-domains/auth-webauthn/webauthn.service.js';
import {
  WEBAUTHN_CHALLENGE_KEY_PREFIX,
  createWebauthnChallenge,
} from '@/domains/auth/sub-domains/auth-webauthn/webauthn-challenge.js';
import type { UserService } from '@/domains/user/user.service.js';
import type { WebauthnCredentialRepository } from '@/domains/auth/sub-domains/auth-webauthn/webauthn-credential.repository.js';
import {
  createSoftwareAuthenticationResponse,
  createSoftwareWebauthnCredential,
  type SoftwareWebauthnCredential,
} from '@/tests/helpers/webauthn-authenticator.helper.js';

/**
 * change-sign-in PK7–PK10: the signed-in passkey re-sign-in. The options offer the person's own
 * live passkeys under a `step_up` challenge bound to the session; the verify checks a real
 * assertion (the software authenticator, the real `@simplewebauthn/server` verifier) and answers
 * `passkey`, or `provisional_passkey` for a passkey not settled on this session. Every refusal
 * carries a reason: `409 no_passkey`, `401 passkey_challenge_invalid`, `401 passkey_failed`.
 */

const RELYING_PARTY_ID = 'app.example.com';
const ORIGIN = 'https://app.example.com';

vi.mock('@/domains/auth/sub-domains/auth-webauthn/webauthn.config.js', () => ({
  resolveWebauthnExpectedOrigin: vi.fn(() => 'https://app.example.com'),
  resolveWebauthnRelyingPartyId: vi.fn(() => 'app.example.com'),
  resolveWebauthnRelyingPartyName: vi.fn(() => 'Example'),
}));

vi.mock('@/infrastructure/database/contexts/database-context.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    // The unit lane has no Postgres: run each context callback directly.
    withMaintenanceDatabaseContext: vi.fn(
      async ({ scope: _scope, callback }: { scope: unknown; callback: () => Promise<unknown> }) =>
        callback(),
    ),
    withAppDatabaseContext: vi.fn(
      async ({ scope: _scope, callback }: { scope: unknown; callback: () => Promise<unknown> }) =>
        callback(),
    ),
  };
});

const OWNER = { id: 7, public_id: 'usr_a1b2c3d4e5f6g7h8i9j0k', email: 'owner@example.com' };
const SESSION = 'ses_a1b2c3d4e5f6g7h8i9j0k';
const OTHER_SESSION = 'ses_zzzzzzzzzzzzzzzzzzzzz';
const OWNER_USER_HANDLE = Buffer.from(OWNER.public_id, 'utf8').toString('base64url');

/** An in-memory Redis with the three calls the challenge store makes. */
function createMemoryRedis() {
  const store = new Map<string, string>();
  const redis = {
    set: vi.fn(async (key: string, value: string) => {
      store.set(key, value);
      return 'OK';
    }),
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    getdel: vi.fn(async (key: string) => {
      const value = store.get(key) ?? null;
      store.delete(key);
      return value;
    }),
  };
  return { redis: redis as unknown as Redis, store };
}

/** The stored row of a software passkey (settled unless marks are given). */
function storedRow({
  passkey,
  userId = OWNER.id,
  counter = 0,
  provisional_until = null,
  enrolled_on_session_public_id = null,
}: {
  passkey: SoftwareWebauthnCredential;
  userId?: number;
  counter?: number;
  provisional_until?: Date | null;
  enrolled_on_session_public_id?: string | null;
}) {
  const jsonWebKey = passkey.publicKey.export({ format: 'jwk' });
  // COSE EC2 / ES256 / P-256 key, CBOR-encoded by hand (the shape registration stores).
  const x = Buffer.from(jsonWebKey.x ?? '', 'base64url');
  const y = Buffer.from(jsonWebKey.y ?? '', 'base64url');
  const cose = Buffer.concat([
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
    x,
    Buffer.from([0x22, 0x58, 0x20]),
    y,
  ]);
  return {
    id: 11,
    public_id: 'wac_a1b2c3d4e5f6g7h8i9j0k',
    user_id: userId,
    credential_id: passkey.credentialId,
    public_key: cose.toString('base64url'),
    counter,
    device_type: 'multiDevice',
    backed_up: true,
    transports: ['internal'],
    provisional_until,
    enrolled_on_session_public_id,
  };
}

function buildService({ rows, findRow }: { rows: unknown[]; findRow?: unknown }) {
  const { redis, store } = createMemoryRedis();
  const userService = {
    requireUserRecordByPublicId: vi.fn().mockResolvedValue(OWNER),
  } as unknown as UserService;
  const credentialRepository = {
    listActiveByUserId: vi.fn().mockResolvedValue(rows),
    findActiveByCredentialId: vi.fn().mockResolvedValue(findRow === undefined ? rows[0] : findRow),
    updateCounter: vi.fn().mockResolvedValue(undefined),
  } as unknown as WebauthnCredentialRepository;
  const authSessionService = { markSessionMfaVerified: vi.fn() };
  const service = new WebauthnService(
    userService,
    authSessionService as never,
    credentialRepository,
    redis,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, credentialRepository, authSessionService, redis, store };
}

/** Starts a re-sign-in and answers it with `passkey` (the assertion and the challenge token). */
async function startAndAssert({
  service,
  passkey,
  sessionPublicId = SESSION,
  userHandle = OWNER_USER_HANDLE,
}: {
  service: WebauthnService;
  passkey: SoftwareWebauthnCredential;
  sessionPublicId?: string;
  userHandle?: string;
}) {
  const { options, challenge_token } = await service.generateStepUpOptions({
    userPublicId: OWNER.public_id,
    sessionPublicId,
  });
  const response = createSoftwareAuthenticationResponse({
    credential: passkey,
    requestOptions: options as PublicKeyCredentialRequestOptionsJSON,
    origin: ORIGIN,
    userHandle,
  });
  return { challenge_token, response };
}

/** Expects `promise` to reject with a 401 carrying `reason`. */
async function expectUnauthorized(promise: Promise<unknown>, reason: string) {
  const error = await promise.then(
    () => {
      throw new Error('expected a refusal');
    },
    (refusal: unknown) => refusal,
  );
  expect(error).toBeInstanceOf(UnauthorizedError);
  expect((error as UnauthorizedError).reason).toBe(reason);
}

describe('WebauthnService.generateStepUpOptions', () => {
  it('offers the person’s live passkeys, requires user verification, binds the session', async () => {
    const passkey = createSoftwareWebauthnCredential();
    const { service, store } = buildService({ rows: [storedRow({ passkey })] });

    const result = await service.generateStepUpOptions({
      userPublicId: OWNER.public_id,
      sessionPublicId: SESSION,
    });

    expect(result.options.allowCredentials).toEqual([
      { id: passkey.credentialId, type: 'public-key', transports: ['internal'] },
    ]);
    expect(result.options.userVerification).toBe('required');
    expect(result.options.rpId).toBe(RELYING_PARTY_ID);
    const stored = JSON.parse(
      store.get(`${WEBAUTHN_CHALLENGE_KEY_PREFIX}${result.challenge_token}`) ?? '{}',
    );
    expect(stored).toEqual({
      kind: 'step_up',
      user_public_id: OWNER.public_id,
      challenge: result.options.challenge,
      session_public_id: SESSION,
    });
  });

  it('answers 409 no_passkey for a person without a live passkey and stores no challenge', async () => {
    const { service, redis } = buildService({ rows: [] });
    const error = await service
      .generateStepUpOptions({ userPublicId: OWNER.public_id, sessionPublicId: SESSION })
      .catch((refusal: unknown) => refusal);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).reason).toBe('no_passkey');
    expect((error as ConflictError).messageKey).toBe('errors:noPasskey');
    expect(redis.set).not.toHaveBeenCalled();
  });
});

describe('WebauthnService.verifyStepUp', () => {
  let passkey: SoftwareWebauthnCredential;

  beforeEach(() => {
    passkey = createSoftwareWebauthnCredential();
  });

  it('a settled passkey earns `passkey`, moves the counter, and never marks the session MFA-verified', async () => {
    const { service, credentialRepository, authSessionService } = buildService({
      rows: [storedRow({ passkey })],
    });
    const { challenge_token, response } = await startAndAssert({ service, passkey });

    await expect(
      service.verifyStepUp({
        userPublicId: OWNER.public_id,
        sessionPublicId: SESSION,
        body: { challenge_token, response },
      }),
    ).resolves.toEqual({ factor: 'passkey', credential_id: 'wac_a1b2c3d4e5f6g7h8i9j0k' });
    expect(credentialRepository.updateCounter).toHaveBeenCalledWith(passkey.credentialId, 1);
    expect(authSessionService.markSessionMfaVerified).not.toHaveBeenCalled();
  });

  it.each([
    [
      'before provisional_until, on another session',
      { provisional_until: new Date(Date.now() + 3_600_000), enrolled_on: OTHER_SESSION },
    ],
    [
      'after provisional_until, on the session that added it',
      { provisional_until: new Date(Date.now() - 3_600_000), enrolled_on: SESSION },
    ],
  ])('a passkey not settled (%s) earns only `provisional_passkey`', async (_label, marks) => {
    const { service } = buildService({
      rows: [
        storedRow({
          passkey,
          provisional_until: marks.provisional_until,
          enrolled_on_session_public_id: marks.enrolled_on,
        }),
      ],
    });
    const { challenge_token, response } = await startAndAssert({ service, passkey });

    const result = await service.verifyStepUp({
      userPublicId: OWNER.public_id,
      sessionPublicId: SESSION,
      body: { challenge_token, response },
    });
    expect(result.factor).toBe('provisional_passkey');
  });

  it('a passkey past provisional_until is settled on every other session', async () => {
    const { service } = buildService({
      rows: [
        storedRow({
          passkey,
          provisional_until: new Date(Date.now() - 3_600_000),
          enrolled_on_session_public_id: OTHER_SESSION,
        }),
      ],
    });
    const { challenge_token, response } = await startAndAssert({ service, passkey });
    const result = await service.verifyStepUp({
      userPublicId: OWNER.public_id,
      sessionPublicId: SESSION,
      body: { challenge_token, response },
    });
    expect(result.factor).toBe('passkey');
  });

  it('refuses another session’s challenge with 401 passkey_challenge_invalid', async () => {
    const { service, credentialRepository } = buildService({ rows: [storedRow({ passkey })] });
    const { challenge_token, response } = await startAndAssert({
      service,
      passkey,
      sessionPublicId: OTHER_SESSION,
    });
    await expectUnauthorized(
      service.verifyStepUp({
        userPublicId: OWNER.public_id,
        sessionPublicId: SESSION,
        body: { challenge_token, response },
      }),
      'passkey_challenge_invalid',
    );
    expect(credentialRepository.updateCounter).not.toHaveBeenCalled();
  });

  it('refuses another person’s challenge with 401 passkey_challenge_invalid', async () => {
    const { service } = buildService({ rows: [storedRow({ passkey })] });
    const { challenge_token, response } = await startAndAssert({ service, passkey });
    await expectUnauthorized(
      service.verifyStepUp({
        userPublicId: 'usr_zzzzzzzzzzzzzzzzzzzzz',
        sessionPublicId: SESSION,
        body: { challenge_token, response },
      }),
      'passkey_challenge_invalid',
    );
  });

  it('refuses a sign-in (`authentication`) challenge with 401 passkey_challenge_invalid', async () => {
    const { service, redis } = buildService({ rows: [storedRow({ passkey })] });
    const { response } = await startAndAssert({ service, passkey });
    const signInToken = await createWebauthnChallenge({
      redis,
      kind: 'authentication',
      userPublicId: OWNER.public_id,
      challenge: 'sign-in-challenge',
    });
    await expectUnauthorized(
      service.verifyStepUp({
        userPublicId: OWNER.public_id,
        sessionPublicId: SESSION,
        body: { challenge_token: signInToken, response },
      }),
      'passkey_challenge_invalid',
    );
  });

  it('refuses a spent challenge (single use) with 401 passkey_challenge_invalid', async () => {
    const { service } = buildService({ rows: [storedRow({ passkey })] });
    const { challenge_token, response } = await startAndAssert({ service, passkey });
    const body = { challenge_token, response };
    await service.verifyStepUp({ userPublicId: OWNER.public_id, sessionPublicId: SESSION, body });
    await expectUnauthorized(
      service.verifyStepUp({ userPublicId: OWNER.public_id, sessionPublicId: SESSION, body }),
      'passkey_challenge_invalid',
    );
  });

  it('refuses an assertion that is not one of the person’s live passkeys with 401 passkey_failed', async () => {
    const { service } = buildService({ rows: [storedRow({ passkey })], findRow: null });
    const { challenge_token, response } = await startAndAssert({ service, passkey });
    await expectUnauthorized(
      service.verifyStepUp({
        userPublicId: OWNER.public_id,
        sessionPublicId: SESSION,
        body: { challenge_token, response },
      }),
      'passkey_failed',
    );
  });

  it('refuses another person’s passkey (row or userHandle) with 401 passkey_failed', async () => {
    const foreign = buildService({ rows: [storedRow({ passkey, userId: 999 })] });
    const first = await startAndAssert({ service: foreign.service, passkey });
    await expectUnauthorized(
      foreign.service.verifyStepUp({
        userPublicId: OWNER.public_id,
        sessionPublicId: SESSION,
        body: { challenge_token: first.challenge_token, response: first.response },
      }),
      'passkey_failed',
    );

    const { service } = buildService({ rows: [storedRow({ passkey })] });
    const second = await startAndAssert({
      service,
      passkey,
      userHandle: Buffer.from('usr_zzzzzzzzzzzzzzzzzzzzz', 'utf8').toString('base64url'),
    });
    await expectUnauthorized(
      service.verifyStepUp({
        userPublicId: OWNER.public_id,
        sessionPublicId: SESSION,
        body: { challenge_token: second.challenge_token, response: second.response },
      }),
      'passkey_failed',
    );
  });

  it('refuses a bad signature with 401 passkey_failed', async () => {
    const { service, credentialRepository } = buildService({ rows: [storedRow({ passkey })] });
    const impostor = { ...createSoftwareWebauthnCredential(), credentialId: passkey.credentialId };
    const { challenge_token, response } = await startAndAssert({ service, passkey: impostor });
    await expectUnauthorized(
      service.verifyStepUp({
        userPublicId: OWNER.public_id,
        sessionPublicId: SESSION,
        body: { challenge_token, response },
      }),
      'passkey_failed',
    );
    expect(credentialRepository.updateCounter).not.toHaveBeenCalled();
  });

  it('refuses an assertion without user verification with 401 passkey_failed', async () => {
    const { service } = buildService({ rows: [storedRow({ passkey })] });
    const { challenge_token, response } = await startAndAssert({ service, passkey });
    const withoutVerification = resignWithoutUserVerification({ response, passkey });
    await expectUnauthorized(
      service.verifyStepUp({
        userPublicId: OWNER.public_id,
        sessionPublicId: SESSION,
        body: { challenge_token, response: withoutVerification },
      }),
      'passkey_failed',
    );
  });

  it('refuses a counter going back with 401 passkey_failed', async () => {
    const { service } = buildService({ rows: [storedRow({ passkey, counter: 50 })] });
    const { challenge_token, response } = await startAndAssert({ service, passkey });
    await expectUnauthorized(
      service.verifyStepUp({
        userPublicId: OWNER.public_id,
        sessionPublicId: SESSION,
        body: { challenge_token, response },
      }),
      'passkey_failed',
    );
  });
});

/** The same assertion with only user presence flagged (no user verification), signed again. */
function resignWithoutUserVerification({
  response,
  passkey,
}: {
  response: AuthenticationResponseJSON;
  passkey: SoftwareWebauthnCredential;
}): AuthenticationResponseJSON {
  const authenticatorData = Buffer.from(response.response.authenticatorData, 'base64url');
  authenticatorData[32] = 0x01;
  const clientDataJson = Buffer.from(response.response.clientDataJSON, 'base64url');
  const signature = sign(
    'sha256',
    Buffer.concat([authenticatorData, createHash('sha256').update(clientDataJson).digest()]),
    passkey.privateKey,
  );
  return {
    ...response,
    response: {
      ...response.response,
      authenticatorData: authenticatorData.toString('base64url'),
      signature: signature.toString('base64url'),
    },
  };
}

describe('passkey re-sign-in handler (PK10)', () => {
  it('never marks the session MFA-verified — a passkey is not 2FA', () => {
    const source = readFileSync(
      join(process.cwd(), 'src/domains/auth/handlers/auth-webauthn.handlers.ts'),
      'utf8',
    );
    expect(source).toContain('webauthnStepUpVerify');
    expect(source).not.toMatch(/markSessionMfaVerified\s*\(/);
  });
});

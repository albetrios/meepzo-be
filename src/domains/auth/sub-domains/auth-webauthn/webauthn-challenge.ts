import { randomBytes } from 'node:crypto';
import type { Redis } from 'ioredis';
import { WEBAUTHN_CHALLENGE_TTL_SECONDS } from '@/shared/constants/index.js';
import { UnauthorizedError } from '@/shared/errors/index.js';

/** Redis key prefix for short-lived WebAuthn challenge handles paired with `simplewebauthn` ceremonies. */
export const WEBAUTHN_CHALLENGE_KEY_PREFIX = 'webauthn:challenge:';

/** The WebAuthn ceremony kinds the challenge store tells apart. */
const WEBAUTHN_CHALLENGE_KINDS = ['registration', 'authentication', 'step_up'] as const;

/**
 * Discriminator for the three WebAuthn ceremonies the platform supports: passkey enroll
 * (`registration`), sign-in (`authentication`) and the signed-in passkey re-sign-in (`step_up`,
 * change-sign-in PK7). Each consume checks the kind, so a sign-in challenge never re-signs in and a
 * re-sign-in challenge never signs in.
 */
export type WebauthnChallengeKind = (typeof WEBAUTHN_CHALLENGE_KINDS)[number];

/**
 * Payload stored under `webauthn:challenge:<token>` binding a kind, user, and the cryptographic
 * challenge string; a `step_up` challenge also binds the session that asked for it
 * (`session_public_id`, required for `step_up`, absent for the other two kinds).
 */
export interface WebauthnChallengePayload {
  kind: WebauthnChallengeKind;
  user_public_id: string;
  challenge: string;
  session_public_id?: string;
}

/** Whether `value` is a non-blank string. */
function isNonBlankString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Validates cached ceremony fields while preserving opaque decoy owners and extra metadata. */
function isWebauthnChallengePayload(payload: unknown): payload is WebauthnChallengePayload {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return false;
  const candidate = payload as Record<string, unknown>;
  return (
    WEBAUTHN_CHALLENGE_KINDS.some((kind) => kind === candidate.kind) &&
    isNonBlankString(candidate.user_public_id) &&
    isNonBlankString(candidate.challenge) &&
    (candidate.kind !== 'step_up' || isNonBlankString(candidate.session_public_id))
  );
}

/**
 * Mints a 32-byte hex challenge handle, stores `{kind, user_public_id, challenge}` (plus
 * `session_public_id` for a `step_up` challenge) in Redis with {@link WEBAUTHN_CHALLENGE_TTL_SECONDS}
 * TTL, and returns the handle for the client to echo back during verify.
 */
export async function createWebauthnChallenge({
  redis,
  kind,
  userPublicId,
  challenge,
  sessionPublicId,
}: {
  redis: Redis;
  userPublicId: string;
  challenge: string;
} & (
  | { kind: 'registration' | 'authentication'; sessionPublicId?: undefined }
  | { kind: 'step_up'; sessionPublicId: string }
)): Promise<string> {
  const challengeToken = randomBytes(32).toString('hex');
  const payload: WebauthnChallengePayload = {
    kind,
    user_public_id: userPublicId,
    challenge,
    ...(kind === 'step_up' ? { session_public_id: sessionPublicId } : {}),
  };
  await redis.set(
    `${WEBAUTHN_CHALLENGE_KEY_PREFIX}${challengeToken}`,
    JSON.stringify(payload),
    'EX',
    WEBAUTHN_CHALLENGE_TTL_SECONDS,
  );
  return challengeToken;
}

/** Single-use lookup of a WebAuthn challenge: atomically reads-and-deletes the Redis entry (`GETDEL`), parses the JSON payload, and verifies the ceremony kind matches (a `step_up` payload must carry its `session_public_id`); throws `UnauthorizedError` (`errors:webauthnInvalidChallenge`) on any mismatch. The atomic consume guarantees only one of two concurrent verifies can read a non-null value, preventing challenge replay in a GET-then-DEL race. */
export async function consumeWebauthnChallenge({
  redis,
  challengeToken,
  expectedKind,
}: {
  redis: Redis;
  challengeToken: string;
  expectedKind: WebauthnChallengeKind;
}): Promise<WebauthnChallengePayload> {
  if (!challengeToken || challengeToken.length === 0) {
    throw new UnauthorizedError('errors:webauthnInvalidChallenge');
  }

  const storedPayloadRaw = await redis.getdel(`${WEBAUTHN_CHALLENGE_KEY_PREFIX}${challengeToken}`);
  if (!storedPayloadRaw) {
    throw new UnauthorizedError('errors:webauthnInvalidChallenge');
  }

  let storedPayload: unknown;
  try {
    storedPayload = JSON.parse(storedPayloadRaw);
  } catch {
    throw new UnauthorizedError('errors:webauthnInvalidChallenge');
  }

  if (!isWebauthnChallengePayload(storedPayload) || storedPayload.kind !== expectedKind) {
    throw new UnauthorizedError('errors:webauthnInvalidChallenge');
  }

  return storedPayload;
}

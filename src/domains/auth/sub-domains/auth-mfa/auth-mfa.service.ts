import { generateSecret, generateURI, verify } from 'otplib';
import type { Redis } from 'ioredis';
import { createHash } from 'node:crypto';
import {
  decryptFieldSecret,
  encryptFieldSecret,
} from '@/shared/utils/security/field-secret-encryption.util.js';
import {
  ConflictError,
  ForbiddenError,
  RateLimitedError,
  UnauthorizedError,
} from '@/shared/errors/index.js';
import {
  assertEmailVerifiedForCredentialEnrollment,
  assertUserAccountActive,
} from '@/shared/utils/auth/account-status.util.js';
import { resolveAccessTokenRoleForUser } from '@/shared/utils/auth/global-admin-role.util.js';
import { MFA_AUTHENTICATION_METHOD, signAccessToken } from '@/shared/utils/security/jwt.util.js';
import { resolveDefaultActiveOrganizationPublicId } from '@/domains/tenancy/sub-domains/organization/resolve-active-organization.js';
import { omitUndefined } from '@/shared/utils/validation/omit-undefined.util.js';
import type { UserService } from '@/domains/user/user.service.js';
import type { AuthMethodService } from '@/domains/auth/sub-domains/auth-method/auth-method.service.js';
import type { AuthSessionService } from '@/domains/auth/sub-domains/auth-session/auth-session.service.js';
import type { OrganizationSettingsService } from '@/domains/tenancy/sub-domains/organization/organization-settings/organization-settings.service.js';
import type { TrustedDeviceService } from '@/domains/auth/sub-domains/auth-trusted-device/auth-trusted-device.service.js';
import type { TrustedDeviceOwner } from '@/domains/auth/sub-domains/auth-trusted-device/auth-trusted-device.types.js';
import {
  MAX_MFA_VERIFICATION_ATTEMPTS,
  MFA_RECOVERY_CODE_COUNT,
  MFA_TOTP_CODE_REPLAY_TTL_SECONDS,
  MFA_TOTP_ENROLLMENT_STAGE_TTL_SECONDS,
  MFA_TOTP_TOLERANCE_STEPS,
  MFA_VERIFICATION_LOCKOUT_TTL_SECONDS,
  TOTP_STEP_SECONDS,
} from '@/shared/constants/index.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { incrementWithExpiryOnFirst } from '@/shared/utils/infrastructure/redis-counter.util.js';
import { TOTP_ISSUER } from '@/shared/constants/project-identity.constants.js';
import {
  validateMfaVerify,
  validateMfaEnroll,
  validateMfaEnrollConfirm,
  validateMfaLoginVerify,
} from '@/domains/auth/auth.validator.js';
import {
  createMfaSession,
  verifyMfaSession,
} from '@/domains/auth/sub-domains/auth-mfa-session/auth-mfa-session.js';
import {
  consumeMfaRecoveryCode,
  hashMfaRecoveryCode,
  insertMfaRecoveryCodes,
  invalidateAllUnusedRecoveryCodesForUser,
} from './auth-mfa-recovery-code.repository.js';
import { generateMfaRecoveryCodes } from './auth-mfa-recovery-code.util.js';
import { sessionExpiresAtFromNow } from '@/domains/auth/sub-domains/auth-session/session-lifetime.js';
import {
  isProvisionalFactor,
  provisionalFieldsForEnrollment,
} from '@/domains/auth/shared/provisional-factor.util.js';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';

const ERROR_KEY_MFA_USER_NOT_FOUND = 'errors:mfaUserNotFound';
const ERROR_KEY_MFA_INVALID_OR_EXPIRED_CODE = 'errors:mfaInvalidOrExpiredCode';

/**
 * The stable `error.reason` values of the 2FA sign-in step (`POST /auth/mfa/login`, AT2, AT16 —
 * routes-final § 10.C.9).
 *
 * @remarks
 * - **Notes:** `mfa_code_wrong` carries `tries_left` (a TOTP code; a wrong recovery code carries
 *   none — recovery codes are not counted); `mfa_locked` is a `429` with `retry_after_seconds` (the
 *   counter's remaining time); `mfa_session_invalid` is set where the MFA session token is read.
 *   Listed in `docs/reference/api/response-codes.md`.
 */
export const MFA_SIGN_IN_FAILURE_REASON = {
  MFA_CODE_WRONG: 'mfa_code_wrong',
  MFA_LOCKED: 'mfa_locked',
  MFA_SESSION_INVALID: 'mfa_session_invalid',
} as const;

/**
 * The stable `error.reason` of the recovery-codes replacement (`POST /auth/me/mfa/recovery-codes`,
 * change-sign-in route 12, MF2).
 *
 * @remarks
 * - **Notes:** `mfa_not_enabled` is a `409` (detail `errors:mfaNotEnabled`) when the person has no
 *   live authenticator app — a passkey alone does not count (D-C5). The sign-in and re-sign-in
 *   verify keep their reasonless `401 errors:mfaNotEnabled`. Listed in
 *   `docs/reference/api/response-codes.md`.
 */
export const MFA_RECOVERY_CODES_FAILURE_REASON = {
  MFA_NOT_ENABLED: 'mfa_not_enabled',
} as const;

/** `401 mfa_code_wrong` with the tries the sign-in counter has left after `attempts` (AT16). */
function mfaCodeWrongError(attempts: number): UnauthorizedError {
  return new UnauthorizedError('errors:mfaCodeWrong')
    .withReason(MFA_SIGN_IN_FAILURE_REASON.MFA_CODE_WRONG)
    .withFields({ tries_left: Math.max(0, MAX_MFA_VERIFICATION_ATTEMPTS - attempts) });
}

/** Redis key prefix marking a TOTP code consumed by a user (by public id), used to reject replay within its validity window. */
const MFA_TOTP_CONSUMED_KEY_PREFIX = 'mfa:totp:consumed:';

/** Redis key prefix for the per-user (public id) failed-MFA-verification counters (audit-#12 lockout). */
const MFA_VERIFICATION_FAILURE_KEY_PREFIX = 'mfa:verify:fail:';

/**
 * The flow a TOTP verification belongs to — each has its own attempt counter (A-8): the MFA
 * sign-in challenge (`login`) and the authenticated step-up (`step_up`). With one shared counter,
 * someone who can pass the first factor could spend the sign-in budget and lock the signed-in owner out of
 * every step-up (and the other way round).
 */
type MfaVerificationFlow = 'login' | 'step_up';

function mfaVerificationFailureKey(options: {
  userPublicId: string;
  flow: MfaVerificationFlow;
}): string {
  return `${MFA_VERIFICATION_FAILURE_KEY_PREFIX}${options.flow}:${options.userPublicId}`;
}

/**
 * Redis key prefix for the staged TOTP enrollment secret keyed by user public id
 * (sec-A finding #3 — two-phase enrollment). The encrypted secret lives here until
 * `enrollConfirm` consumes it atomically via `GETDEL`.
 */
const MFA_TOTP_ENROLLMENT_STAGE_KEY_PREFIX = 'mfa:enroll:';

/**
 * TOTP-based MFA and recovery-code orchestrator for the auth domain.
 *
 * @remarks
 * - **Algorithm:** enrollment generates an otplib secret, encrypts it via
 *   {@link encryptFieldSecret}, and persists it as an `MFA_TOTP` row in
 *   {@link auth_methods}. Login uses a Redis-backed MFA session
 *   ({@link createMfaSession} / {@link verifyMfaSession}); the verify step accepts
 *   either a TOTP code or a single-use recovery code consumed atomically by
 *   {@link consumeMfaRecoveryCode}.
 * - **Failure modes:** unknown user / wrong code / expired MFA session all throw
 *   `UnauthorizedError` with i18n keys (`errors:mfaInvalidOrExpiredCode`,
 *   `errors:mfaInvalidOrExpiredSession`, `errors:mfaUserNotFound`,
 *   `errors:mfaInvalidOrExpiredRecoveryCode`). A suspended/locked account is
 *   rejected on the login-verify step with `errors:accountNotActive`.
 * - **Side effects:** writes to {@link auth_methods}, {@link mfa_recovery_codes},
 *   and `auth.sessions`; flips `users.is_mfa_enabled` on enroll and on the last
 *   method removal; refreshes `auth_methods.last_used_at` on every successful
 *   verification; records each consumed TOTP code in Redis for
 *   {@link MFA_TOTP_CODE_REPLAY_TTL_SECONDS} to reject replay.
 * - **Notes:** secrets are encrypted at rest using the field-secret KMS path;
 *   recovery codes are stored only as SHA-256 hashes and consumed exactly once
 *   via an atomic `UPDATE … WHERE used_at IS NULL`. The public login step is
 *   reachable only with a valid `mfa_session_token` minted by `completeFirstFactorAuth`
 *   after first-factor (email code, OAuth, passkey) verification — there is no TOTP-only login.
 */
export class MfaService {
  constructor(
    private readonly userService: UserService,
    private readonly authMethodService: AuthMethodService,
    private readonly authSessionService: AuthSessionService,
    private readonly redis: Redis,
    private readonly organizationSettingsService?: OrganizationSettingsService,
    private readonly trustedDeviceService?: TrustedDeviceService,
  ) {}

  /**
   * Whether the browser's `trusted_device` cookie is a live trusted device of `owner` (AT17) — read
   * by `completeFirstFactorAuth` after it ruled out an organization requiring 2FA and a
   * `super_admin`. `false` when the trusted-device store is not wired.
   */
  async acceptTrustedDevice(options: {
    owner: TrustedDeviceOwner;
    token: string | undefined;
  }): Promise<boolean> {
    if (!this.trustedDeviceService) return false;
    return this.trustedDeviceService.acceptTrustedDevice(options);
  }

  /**
   * Whether the person holds a **settled** 2FA factor on `sessionPublicId` (AT15): a live `MFA_TOTP`
   * method that is not provisional (A-1, the shared `isProvisionalFactor`). An email-code step-up is
   * strong only when this is false. Authenticator apps only (D-C5, MF7): a passkey is not 2FA, so a
   * person with only passkeys keeps the email-code re-sign-in.
   */
  async hasSettledSecondFactor(options: {
    owner: TrustedDeviceOwner;
    sessionPublicId: string | undefined;
  }): Promise<boolean> {
    const methods = await withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ userPublicId: options.owner.public_id }),
      callback: () => this.authMethodService.listMfaMethodsByUserId(options.owner.id),
    });
    return methods.some(
      (method) =>
        method.method_type === 'MFA_TOTP' &&
        !isProvisionalFactor({ factor: method, sessionPublicId: options.sessionPublicId }),
    );
  }

  async createMfaSession(userPublicId: string): Promise<string> {
    return createMfaSession({ redis: this.redis, userPublicId });
  }

  async verifyMfaSession(mfaSessionToken: string): Promise<{ user_public_id: string }> {
    return verifyMfaSession({ redis: this.redis, mfaSessionToken });
  }

  /** Public login step: verify TOTP or recovery code, then issue JWT + session. */
  async verifyLoginMfa({
    body,
    ipAddress,
    userAgent,
  }: {
    body: unknown;
    ipAddress: string;
    userAgent?: string | undefined;
  }): Promise<{
    access_token: string;
    session_public_id: string;
    session_refresh_secret: string;
    factor: 'totp' | 'recovery_code';
    /** Set when the person ticked "trust this device" (AT17): the cookie value and the row it made. */
    trusted_device?: {
      token: string;
      public_id: string;
      revoked_public_ids: string[];
      user_public_id: string;
    };
  }> {
    const parsed = validateMfaLoginVerify(body);
    const session = await verifyMfaSession({
      redis: this.redis,
      mfaSessionToken: parsed.mfa_session_token,
    });
    const user = await this.userService.requireUserRecordByPublicId(session.user_public_id);
    if (!user) {
      throw new UnauthorizedError(ERROR_KEY_MFA_USER_NOT_FOUND);
    }
    // sec-U1: also rejects soft-deleted users.
    assertUserAccountActive({ status: user.status, deleted_at: user.deleted_at });

    let verified = false;
    let factor: 'totp' | 'recovery_code' = 'totp';
    if (parsed.totp_code) {
      // audit-#12 / reaudit-#3: the brute-force lockout gates ONLY the TOTP path (6-digit,
      // guessable). Recovery codes are single-use high-entropy break-glass and are
      // intentionally NOT subject to it — otherwise an attacker who passes the first factor could
      // burn TOTP attempts to also lock the victim out of their recovery path (victim DoS).
      // route-audit-#4: atomically count this attempt up-front so concurrent guesses can't
      // overspend the budget; a successful verify clears the counter below.
      const attempts = await this.consumeMfaVerificationAttempt({
        userPublicId: user.public_id,
        flow: 'login',
      });
      // auth.auth_methods is FORCE RLS (audit #7); pin the owner context for every credential
      // read/write — the MFA session already authenticated this user.
      const totpMethod = await withAppDatabaseContext({
        scope: PRINCIPAL_SCOPE.VERIFIED({ userPublicId: user.public_id }),
        callback: () => this.authMethodService.findTotpByUserId(user.id),
      });
      if (!totpMethod?.encrypted_secret) {
        throw new UnauthorizedError('errors:mfaNotEnabled');
      }
      const result = await verify({
        secret: decryptFieldSecret(totpMethod.encrypted_secret),
        token: parsed.totp_code,
        epochTolerance: MFA_TOTP_TOLERANCE_STEPS * TOTP_STEP_SECONDS,
      });
      if (!result.valid) {
        // The attempt was already counted in consumeMfaVerificationAttempt above (route-audit-#4);
        // AT16: the answer says how many tries the counter has left.
        throw mfaCodeWrongError(attempts);
      }
      try {
        await this.rejectReplayedTotpCode({
          userPublicId: user.public_id,
          totpCode: parsed.totp_code,
        });
      } catch {
        throw mfaCodeWrongError(attempts);
      }
      await withAppDatabaseContext({
        scope: PRINCIPAL_SCOPE.VERIFIED({ userPublicId: user.public_id }),
        callback: () =>
          this.authMethodService.updateAuthMethodLastUsedAt({
            methodId: totpMethod.id,
            userId: user.id,
          }),
      });
      verified = true;
    } else if (parsed.recovery_code) {
      // auth.mfa_recovery_codes is FORCE RLS keyed on app.current_user_public_id; the MFA session already
      // identifies the user, so consume the single-use code inside that user's context.
      const recoveryCode = parsed.recovery_code;
      const consumed = await withAppDatabaseContext({
        scope: PRINCIPAL_SCOPE.VERIFIED({ userPublicId: user.public_id }),
        callback: () => consumeMfaRecoveryCode(user.id, recoveryCode),
      });
      if (!consumed) {
        // reaudit-#3: a wrong recovery code does NOT increment the TOTP lockout counter,
        // so recovery attempts can never lock the user out of TOTP (or vice versa). Recovery
        // codes are bounded by the route rate limit + their own high entropy + single use.
        throw new UnauthorizedError('errors:mfaInvalidOrExpiredRecoveryCode').withReason(
          MFA_SIGN_IN_FAILURE_REASON.MFA_CODE_WRONG,
        );
      }
      verified = true;
      factor = 'recovery_code';
    }

    if (!verified) {
      throw new UnauthorizedError(ERROR_KEY_MFA_INVALID_OR_EXPIRED_CODE);
    }

    // audit-#12: successful second factor clears the failure counter.
    await this.clearMfaVerificationFailures({ userPublicId: user.public_id, flow: 'login' });
    const issued = await this.issueAccessTokenAndSession({ user, ipAddress, userAgent });
    // AT17: "trust this device for 30 days" — only after a right code, never extended by use.
    const trustedDevice =
      parsed.trust_device === true && this.trustedDeviceService
        ? await this.trustedDeviceService.trustDevice({
            owner: { id: user.id, public_id: user.public_id },
            userAgent,
          })
        : undefined;
    // Surface the factor so the handler can audit recovery-code use (the TOTP-bypass break-glass
    // path) distinctly from a normal TOTP second factor.
    return {
      ...issued,
      factor,
      ...(trustedDevice
        ? {
            trusted_device: {
              token: trustedDevice.token,
              public_id: trustedDevice.public_id,
              revoked_public_ids: trustedDevice.revoked_public_ids,
              user_public_id: user.public_id,
            },
          }
        : {}),
    };
  }

  /**
   * Marks a freshly-verified TOTP code as consumed in Redis and rejects it if it
   * was already used. `SET NX` makes the check-and-set atomic so two concurrent
   * requests carrying the same valid code cannot both succeed; a replay surfaces
   * as the generic invalid-code error to avoid leaking that the code was valid.
   */
  private async rejectReplayedTotpCode({
    userPublicId,
    totpCode,
  }: {
    userPublicId: string;
    totpCode: string;
  }): Promise<void> {
    const codeHash = createHash('sha256').update(totpCode).digest('hex');
    const key = `${MFA_TOTP_CONSUMED_KEY_PREFIX}${userPublicId}:${codeHash}`;
    const stored = await this.redis.set(key, '1', 'EX', MFA_TOTP_CODE_REPLAY_TTL_SECONDS, 'NX');
    if (stored === null) {
      throw new UnauthorizedError(ERROR_KEY_MFA_INVALID_OR_EXPIRED_CODE);
    }
  }

  /**
   * Atomically registers one MFA verification attempt and rejects once the per-user budget of
   * {@link MAX_MFA_VERIFICATION_ATTEMPTS} is exhausted (audit-#12 + route-audit-#4) — one budget
   * per flow (A-8).
   *
   * @remarks
   * Closes the brute-force gap on `/auth/me/mfa/verify` + `/auth/mfa/login`, which had only a rate
   * limit and no account-level lockout. route-audit-#4: the previous design did a read-only GET
   * check BEFORE verifying the code and INCR'd the counter separately on failure, so N concurrent
   * wrong codes all passed the gate before any increment landed — a burst could spend far more
   * than the budget in one window. Now the `INCR` happens atomically UP FRONT and its returned
   * value gates the attempt, so concurrent requests get distinct counts and everything past the
   * budget is rejected. A successful verification clears the counter (see
   * {@link clearMfaVerificationFailures}), so legitimate retries never lock out. The response
   * stays the generic invalid-code error so the lockout is not an oracle; the lockout is logged.
   */
  private async consumeMfaVerificationAttempt({
    userPublicId,
    flow,
  }: {
    userPublicId: string;
    flow: MfaVerificationFlow;
  }): Promise<number> {
    const key = mfaVerificationFailureKey({ userPublicId, flow });
    // Atomic INCR + first-increment EXPIRE (route-audit C5) — a crash between a separate INCR and
    // EXPIRE would otherwise leave a no-TTL counter that locks the user out indefinitely.
    const count = await incrementWithExpiryOnFirst({
      redis: this.redis,
      key,
      ttlSeconds: MFA_VERIFICATION_LOCKOUT_TTL_SECONDS,
    });
    if (count > MAX_MFA_VERIFICATION_ATTEMPTS) {
      logger.warn({ userPublicId, flow }, 'auth.mfa.verification_locked_out');
      if (flow === 'login') {
        // AT16: the sign-in step says it is locked and for how long (the counter's remaining time).
        const retryAfterSeconds = await this.remainingLockSeconds(key);
        throw new RateLimitedError('errors:mfaLocked')
          .withReason(MFA_SIGN_IN_FAILURE_REASON.MFA_LOCKED)
          .withRetryAfter(retryAfterSeconds)
          .withFields({ retry_after_seconds: retryAfterSeconds });
      }
      throw new UnauthorizedError(ERROR_KEY_MFA_INVALID_OR_EXPIRED_CODE);
    }
    return count;
  }

  /** Seconds the lock counter at `key` has left; the full lock time when Redis cannot say. */
  private async remainingLockSeconds(key: string): Promise<number> {
    try {
      const ttl = await this.redis.ttl(key);
      return ttl > 0 ? ttl : MFA_VERIFICATION_LOCKOUT_TTL_SECONDS;
    } catch {
      return MFA_VERIFICATION_LOCKOUT_TTL_SECONDS;
    }
  }

  /** Clears one flow's per-user verification-attempt counter after a successful verification. */
  private async clearMfaVerificationFailures(options: {
    userPublicId: string;
    flow: MfaVerificationFlow;
  }): Promise<void> {
    await this.redis.del(mfaVerificationFailureKey(options));
  }

  private async issueAccessTokenAndSession({
    user,
    ipAddress,
    userAgent,
  }: {
    user: {
      id: number;
      public_id: string;
      email: string;
      status: string;
      is_email_verified: boolean;
      is_mfa_enabled: boolean;
    };
    ipAddress: string;
    userAgent?: string | undefined;
  }): Promise<{ access_token: string; session_public_id: string; session_refresh_secret: string }> {
    // Bake the active-organization `org` claim into the token, mirroring the first-factor path
    // (`complete-first-factor-auth.ts`). Without this an MFA login mints an organization-less token and the
    // user is locked out of every organization-scoped route (which resolve the active organization from the claim
    // post-flatten) until they call a switch endpoint — a regression that hit MFA-enforcing tenants.
    const organizationPublicId = await resolveDefaultActiveOrganizationPublicId(user.id);
    const jsonWebToken = await signAccessToken({
      userId: user.public_id,
      role: resolveAccessTokenRoleForUser({
        email: user.email,
        status: user.status,
        isEmailVerified: user.is_email_verified,
        isMfaEnabled: user.is_mfa_enabled,
      }),
      organizationPublicId,
      // The second factor was just verified: the session is MFA-assured from the start, so
      // organizations requiring MFA admit it.
      authenticationMethods: [MFA_AUTHENTICATION_METHOD],
    });
    const sessionTokenHash = createHash('sha256').update(jsonWebToken).digest('hex');
    const expiresAt = sessionExpiresAtFromNow();
    const authSession = await this.authSessionService.createSessionForUser({
      userPublicId: user.public_id,
      data: omitUndefined({
        token_hash: sessionTokenHash,
        ip_address: ipAddress,
        user_agent: userAgent,
        expires_at: expiresAt,
        mfa_verified_at: new Date(),
      }),
    });
    return {
      access_token: jsonWebToken,
      session_public_id: authSession.public_id,
      session_refresh_secret: authSession.refresh_secret,
    };
  }

  /**
   * Verify TOTP code for the current user. Requires authenticated request (user public_id).
   *
   * @remarks A-1, K2 — `factor` is the step-up factor the verification earns on `sessionPublicId`:
   * `mfa`, or the weak `provisional_mfa` while the TOTP factor is provisional (enrolled under an
   * email-code or not-settled window: until its `provisional_until`, and always on the session that
   * enrolled it — the shared `isProvisionalFactor`).
   */
  async verify({
    userPublicId,
    sessionPublicId,
    body,
  }: {
    userPublicId: string;
    sessionPublicId?: string | undefined;
    body: unknown;
  }): Promise<{ verified: boolean; factor: 'mfa' | 'provisional_mfa' }> {
    const parsed = validateMfaVerify(body);
    const user = await this.userService.requireUserRecordByPublicId(userPublicId);
    if (!user) throw new UnauthorizedError(ERROR_KEY_MFA_USER_NOT_FOUND);
    // audit-#12 / route-audit-#4: atomically count this attempt up-front and reject once the
    // per-user budget is exhausted — concurrent guesses can no longer overspend it.
    await this.consumeMfaVerificationAttempt({ userPublicId: user.public_id, flow: 'step_up' });
    const totpMethod = await withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ userPublicId: user.public_id }),
      callback: () => this.authMethodService.findTotpByUserId(user.id),
    });
    if (!totpMethod?.encrypted_secret) {
      throw new UnauthorizedError('errors:mfaNotEnabled');
    }
    const result = await verify({
      secret: decryptFieldSecret(totpMethod.encrypted_secret),
      token: parsed.code,
      epochTolerance: MFA_TOTP_TOLERANCE_STEPS * TOTP_STEP_SECONDS,
    });
    if (!result.valid) {
      // Already counted in consumeMfaVerificationAttempt above (route-audit-#4).
      throw new UnauthorizedError(ERROR_KEY_MFA_INVALID_OR_EXPIRED_CODE);
    }
    await this.rejectReplayedTotpCode({ userPublicId: user.public_id, totpCode: parsed.code });
    // audit-#12: successful step-up clears the failure counter.
    await this.clearMfaVerificationFailures({ userPublicId: user.public_id, flow: 'step_up' });
    await withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ userPublicId: user.public_id }),
      callback: () =>
        this.authMethodService.updateAuthMethodLastUsedAt({
          methodId: totpMethod.id,
          userId: user.id,
        }),
    });
    const provisional = isProvisionalFactor({ factor: totpMethod, sessionPublicId });
    return { verified: true, factor: provisional ? 'provisional_mfa' : 'mfa' };
  }

  /**
   * Phase 1 of the two-phase MFA TOTP enrollment ceremony (sec-A finding #3).
   *
   * @remarks
   * Generates a fresh otplib secret, stages it in Redis (encrypted at rest) under a
   * per-user key with `MFA_TOTP_ENROLLMENT_STAGE_TTL_SECONDS`, and returns the
   * plaintext secret + provisioning URI to the caller. **Nothing is written to
   * Postgres** and `is_mfa_enabled` is **NOT** flipped — the user has not yet
   * proved their authenticator can produce a valid code from this secret. The
   * matching `POST /auth/me/mfa/enroll/confirm` request consumes the staged secret,
   * verifies a fresh code, and only then atomically persists the auth_methods row,
   * generates and hashes the recovery codes, and flips `is_mfa_enabled`. Without
   * this proof-of-possession gate, a user who closes the dialog or mis-transcribes
   * the secret can permanently lock themselves out of their account — in an MFA-
   * required organization the lockout is absolute and requires admin SQL bypass.
   *
   * Re-running INIT before CONFIRM overwrites the staged secret (last-write wins),
   * matching natural retry semantics.
   */
  async enrollInit({
    userPublicId,
    body,
  }: {
    userPublicId: string;
    body: unknown;
  }): Promise<{ secret: string; provisioning_uri: string }> {
    const parsed = validateMfaEnroll(body);
    const user = await this.userService.requireUserRecordByPublicId(userPublicId);
    if (!user) throw new UnauthorizedError(ERROR_KEY_MFA_USER_NOT_FOUND);
    // Pre-hijacking guard: an unverified (e.g. attacker-pre-registered) account must not seed an
    // MFA factor that would survive the real owner's later email-code sign-in (sec — account
    // pre-hijacking, Trojan-credential variant).
    assertEmailVerifiedForCredentialEnrollment(user);
    if (parsed.method_type !== 'MFA_TOTP') {
      throw new UnauthorizedError('errors:mfaOnlyTotpSupported');
    }
    const secret = generateSecret();
    const provisioningUri = generateURI({
      issuer: TOTP_ISSUER,
      label: user.email,
      secret,
    });
    const stageKey = `${MFA_TOTP_ENROLLMENT_STAGE_KEY_PREFIX}${user.public_id}`;
    await this.redis.set(
      stageKey,
      encryptFieldSecret(secret),
      'EX',
      MFA_TOTP_ENROLLMENT_STAGE_TTL_SECONDS,
    );
    return {
      secret,
      provisioning_uri: provisioningUri,
    };
  }

  /**
   * Phase 2 of the two-phase MFA TOTP enrollment ceremony (sec-A finding #3).
   *
   * @remarks
   * Atomically pops the staged secret from Redis (`GETDEL`), verifies the submitted
   * 6-digit code against it (with the same tolerance window as login-time verify),
   * and on success persists the auth_methods row, generates {@link MFA_RECOVERY_CODE_COUNT}
   * recovery codes, hashes them via SHA-256 and bulk-inserts the hashes, then flips
   * `is_mfa_enabled`. Returns the plaintext recovery codes EXACTLY ONCE — the server
   * never holds them again. The new app is provisional (not settled for
   * `PROVISIONAL_FACTOR_PERIOD_SECONDS`, and always on this session) when this session's step-up
   * window is `email_code`, `provisional_mfa` or `provisional_passkey`, or unreadable (D-F1, K2).
   *
   * Failure modes:
   * - Stage key expired or missing → `errors:mfaEnrollExpired` (user must restart INIT)
   * - Code does not verify → `errors:mfaInvalidOrExpiredCode` (stage was already
   *   GETDEL'd; user must restart INIT, which is acceptable because the secret is
   *   one-time-use and a wrong-code attempt is most often a fat-fingered transcription
   *   that warrants regenerating to be safe)
   */
  async enrollConfirm({
    userPublicId,
    sessionPublicId,
    body,
  }: {
    userPublicId: string;
    sessionPublicId?: string | undefined;
    body: unknown;
  }): Promise<{ recovery_codes: string[]; method_public_id: string }> {
    const parsed = validateMfaEnrollConfirm(body);
    const user = await this.userService.requireUserRecordByPublicId(userPublicId);
    if (!user) throw new UnauthorizedError(ERROR_KEY_MFA_USER_NOT_FOUND);
    // A-1, D-F1 (K2): an enrollment authorized by an email-code or a not-settled window
    // (`provisional_mfa`, `provisional_passkey`) — or by no readable window (fail closed) — yields a
    // provisional factor; only an `mfa` or `passkey` window settles it at once. The shared helper is
    // the one the passkey registration uses; it refuses a token without a session (403), which the
    // route's step-up gate has already refused.
    const provisionalFields = await provisionalFieldsForEnrollment({
      redis: this.redis,
      userPublicId: user.public_id,
      sessionPublicId,
    });

    const stageKey = `${MFA_TOTP_ENROLLMENT_STAGE_KEY_PREFIX}${user.public_id}`;
    // GETDEL is atomic in Redis 6.2+; a single network round-trip prevents two
    // concurrent confirm requests from both seeing the same staged secret.
    const encryptedStagedSecret = await this.redis.getdel(stageKey);
    if (!encryptedStagedSecret) {
      throw new UnauthorizedError('errors:mfaEnrollExpired');
    }

    const secret = decryptFieldSecret(encryptedStagedSecret);
    const result = await verify({
      secret,
      token: parsed.code,
      epochTolerance: MFA_TOTP_TOLERANCE_STEPS * TOTP_STEP_SECONDS,
    });
    if (!result.valid) {
      throw new UnauthorizedError(ERROR_KEY_MFA_INVALID_OR_EXPIRED_CODE);
    }

    // Mark the code consumed so it can't double as both an enroll-verify and an
    // immediate step-up verify within the replay window.
    await this.rejectReplayedTotpCode({ userPublicId: user.public_id, totpCode: parsed.code });

    const { record, recoveryCodes } = await withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ userPublicId: user.public_id }),
      callback: async () => {
        // Serialize against every other credential mutation for this user (deleteMfa takes the same
        // lock) so the revoke-old → insert-new → flip-is_mfa_enabled sequence can't interleave with a
        // concurrent enroll/delete under READ COMMITTED and leave is_mfa_enabled inconsistent with the
        // actual method rows (route-audit D3 — the lock was previously only half-deployed).
        await this.authMethodService.acquireCredentialMutationLock(user.id);
        // sec-re-04: a re-enrollment (lost device, new phone) must replace the
        // previous TOTP factor — not silently add a second active one. Without
        // this dedup, two active MFA_TOTP rows existed and login picked an
        // arbitrary one via `findTotpByUserId(.limit(1))`, frequently rejecting
        // the user's codes against a stale secret. Revoking old factors AND
        // invalidating unused recovery codes BEFORE inserting the new ones keeps
        // the whole transition inside one `withAppDatabaseContext (user scope)` transaction
        // — a crash partway through rolls everything back and the user can
        // simply restart the enroll-confirm flow.
        const existingMfaMethods = await this.authMethodService.listMfaMethodsByUserId(user.id);
        for (const existing of existingMfaMethods) {
          if (existing.method_type === 'MFA_TOTP') {
            await this.authMethodService.revokeAuthMethod({
              methodId: existing.id,
              userId: user.id,
            });
          }
        }

        const created = await this.authMethodService.createAuthMethodRecord({
          user_id: user.id,
          method_type: 'MFA_TOTP',
          encrypted_secret: encryptFieldSecret(secret),
          is_primary: false,
          created_by_user_id: user.id,
          ...provisionalFields,
        });
        // The old unused codes stop working and 10 new ones are written — the same step the
        // recovery-codes replacement runs (change-sign-in MFC1).
        const replacedRecoveryCodes = await this.replaceRecoveryCodes(user.id);
        // sec-re-06: flip is_mfa_enabled INSIDE the same withAppDatabaseContext (user scope)
        // callback so it is part of the same transaction as the auth_methods insert
        // and recovery-codes insert. Previously it ran AFTER commit on a separate
        // connection; a crash / pool timeout between commit and the flip left the
        // user with valid TOTP + recovery codes but is_mfa_enabled = false, so the
        // next login skipped the MFA challenge entirely.
        // The nested withAppDatabaseContext (user scope) call reuses the already-pinned handle
        // (the outer callback is still inside the same transaction), so no separate
        // transaction is opened — all three writes still commit atomically.
        await this.userService.updateMfaEnabled({ public_id: user.public_id, enabled: true });
        return { record: created, recoveryCodes: replacedRecoveryCodes };
      },
    });

    return {
      recovery_codes: recoveryCodes,
      method_public_id: record.public_id,
    };
  }

  /**
   * Replaces the person's 2FA recovery codes in place (change-sign-in route 12, MF1, MF3).
   *
   * @remarks
   * - **Algorithm:** one `withAppDatabaseContext(PRINCIPAL_SCOPE.VERIFIED)` unit of work — the
   *   credential-mutation lock (serializes with enroll confirm and delete), the live `MFA_TOTP`
   *   method read under it, then {@link replaceRecoveryCodes}: every unused code is marked used and
   *   {@link MFA_RECOVERY_CODE_COUNT} fresh codes are stored as SHA-256 hashes. The plaintext codes
   *   leave only in the return value, once.
   * - **Failure modes:** `UnauthorizedError('errors:mfaUserNotFound')` for an unknown person;
   *   `ConflictError('errors:mfaNotEnabled')` with reason `mfa_not_enabled` when the person has no
   *   live authenticator app (a passkey alone does not count, D-C5) — nothing is written.
   * - **Side effects:** writes `auth.mfa_recovery_codes` (old unused rows get `used_at`, new rows
   *   inserted). The app, `is_mfa_enabled`, the session's 2FA mark and trusted devices are
   *   untouched. The audit row and the security email are the handler's, after the commit.
   * - **Notes:** the strong re-sign-in is the route's preHandler. Never cached or replayed: a body
   *   carrying `recovery_codes` is excluded from the idempotency cache and sent `no-store` (MF4).
   */
  async regenerateRecoveryCodes({
    userPublicId,
  }: {
    userPublicId: string;
  }): Promise<{ recovery_codes: string[]; method_public_id: string }> {
    const user = await this.userService.requireUserRecordByPublicId(userPublicId);
    if (!user) throw new UnauthorizedError(ERROR_KEY_MFA_USER_NOT_FOUND);
    return withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ userPublicId: user.public_id }),
      callback: async () => {
        // The lock serializes with enroll confirm and delete: a concurrent one sees either the old
        // set or the new one, never both.
        await this.authMethodService.acquireCredentialMutationLock(user.id);
        const totpMethod = await this.authMethodService.findTotpByUserId(user.id);
        if (!totpMethod) {
          throw new ConflictError('errors:mfaNotEnabled').withReason(
            MFA_RECOVERY_CODES_FAILURE_REASON.MFA_NOT_ENABLED,
          );
        }
        const recoveryCodes = await this.replaceRecoveryCodes(user.id);
        return { recovery_codes: recoveryCodes, method_public_id: totpMethod.public_id };
      },
    });
  }

  /**
   * Marks every unused recovery code of `userId` used, then stores {@link MFA_RECOVERY_CODE_COUNT}
   * fresh ones as hashes; returns the plaintext codes. The one "replace the set" step of enroll
   * confirm and {@link regenerateRecoveryCodes} — callers run it inside their user-scope unit of
   * work, under the credential-mutation lock.
   */
  private async replaceRecoveryCodes(userId: number): Promise<string[]> {
    const plaintextRecoveryCodes = generateMfaRecoveryCodes(MFA_RECOVERY_CODE_COUNT);
    await invalidateAllUnusedRecoveryCodesForUser(userId);
    await insertMfaRecoveryCodes(userId, plaintextRecoveryCodes.map(hashMfaRecoveryCode));
    return plaintextRecoveryCodes;
  }

  /**
   * Delete (revoke) an MFA method for the current user.
   *
   * @remarks
   * Refuses with `ForbiddenError('errors:lastMfaRequiredByOrganization')` when removing
   * the method would leave the user with zero MFA factors AND any organization the user
   * belongs to has `organization_settings.require_mfa = true` (sec-A4). Without this
   * guard, a member of an MFA-required organization could silently downgrade themselves to
   * single-factor authentication in direct contradiction of organization policy. The check
   * pre-computes the remaining-count by listing first, so the revoke does NOT execute
   * when the policy would be violated. Non-last deletions and users in MFA-non-required
   * organizations are unaffected.
   */
  async deleteMfa({
    userPublicId,
    mfaMethodPublicId,
  }: {
    userPublicId: string;
    mfaMethodPublicId: string;
  }): Promise<{ revoked_trusted_device_ids: string[] }> {
    const user = await this.userService.requireUserRecordByPublicId(userPublicId);
    if (!user) throw new UnauthorizedError(ERROR_KEY_MFA_USER_NOT_FOUND);
    const revokedTrustedDeviceIds = await withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ userPublicId: user.public_id }),
      callback: async () => {
        // route-audit C1 (deleteMfa sibling): serialize concurrent credential mutations for this user
        // so the "would this remove the last MFA factor?" count + revoke cannot interleave with a
        // sibling delete and strip the user to zero factors in an MFA-required organization.
        await this.authMethodService.acquireCredentialMutationLock(user.id);
        // route-#10: resolve by opaque public id (not the leaked sequential id); the resolved row
        // still yields its numeric id for the user-scoped revoke below.
        const found = await this.authMethodService.findAuthMethodByPublicIdForUser({
          methodPublicId: mfaMethodPublicId,
          userId: user.id,
        });
        if (!found) throw new UnauthorizedError('errors:mfaMethodNotFound');
        if (found.method_type !== 'MFA_TOTP') {
          throw new UnauthorizedError('errors:mfaNotTotpMethod');
        }
        // Pre-check: would this revoke leave zero MFA methods? If yes AND any of the user's
        // organizations requires MFA, refuse BEFORE executing the revoke (sec-A4).
        const currentMethods = await this.authMethodService.listMfaMethodsByUserId(user.id);
        const wouldBeLastRemoval = currentMethods.length <= 1;
        if (wouldBeLastRemoval && this.organizationSettingsService) {
          const requiresMfa =
            await this.organizationSettingsService.userHasOrganizationRequiringMfa(user.id);
          if (requiresMfa) {
            throw new ForbiddenError('errors:lastMfaRequiredByOrganization');
          }
        }
        await this.authMethodService.revokeAuthMethod({ methodId: found.id, userId: user.id });
        const remaining = await this.authMethodService.listMfaMethodsByUserId(user.id);
        // sec-new-A4: flip is_mfa_enabled INSIDE the same withAppDatabaseContext (user scope)
        // transaction as the revoke so there is no TOCTOU window where a concurrent
        // enroll could set is_mfa_enabled = true between the delete and the flag flip.
        // The nested withAppDatabaseContext (user scope) call reuses the already-pinned handle.
        if (remaining.length === 0) {
          await this.userService.updateMfaEnabled({ public_id: user.public_id, enabled: false });
          // AT17: 2FA turned off ends every trusted device — in the same transaction, so a crash
          // cannot leave a trusted device that would skip a 2FA turned back on later.
          if (this.trustedDeviceService) {
            return this.trustedDeviceService.revokeAllForUser({
              owner: { id: user.id, public_id: user.public_id },
            });
          }
        }
        return [];
      },
    });
    return { revoked_trusted_device_ids: revokedTrustedDeviceIds };
  }

  /** List MFA methods for the current user. */
  async listMfaMethods(userPublicId: string) {
    const user = await this.userService.requireUserRecordByPublicId(userPublicId);
    if (!user) throw new UnauthorizedError(ERROR_KEY_MFA_USER_NOT_FOUND);
    const methods = await withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ userPublicId: user.public_id }),
      callback: () => this.authMethodService.listMfaMethodsByUserId(user.id),
    });
    return methods.map((method) => ({
      // route-#10: expose the opaque public id (not the sequential DB id); DELETE /mfa/:mfa_method_id
      // accepts this value, so the round-trip is unchanged for clients.
      id: method.public_id,
      method_type: method.method_type,
      last_used_at: method.last_used_at,
      created_at: method.created_at,
    }));
  }
}

import { createHash } from 'node:crypto';
import { DEFAULT_LANGUAGE, type SupportedLanguage } from '@/shared/constants/i18n.constants.js';
import {
  ForbiddenError,
  NotFoundError,
  RateLimitedError,
  UnauthorizedError,
  ValidationError,
} from '@/shared/errors/index.js';
import type { Redis } from 'ioredis';
import { assertUserAccountActive } from '@/shared/utils/auth/account-status.util.js';
import { enforceMinimumDuration } from '@/shared/utils/security/anti-enumeration.util.js';
import { isDisposableEmailBlocked } from '@/shared/utils/text/email.util.js';
import { isPostgresUniqueViolation } from '@/shared/utils/infrastructure/postgres-error.util.js';
import { incrementWithExpiryOnFirst } from '@/shared/utils/infrastructure/redis-counter.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { redisConnection } from '@/infrastructure/cache/redis.client.js';
import { env } from '@/shared/config/env.config.js';
import { ensurePersonalOrganization } from '@/domains/tenancy/sub-domains/organization/resolve-active-organization.js';
import {
  EMAIL_CODE_WRONG_TRIES_DAY_SECONDS,
  EMAIL_CODE_WRONG_TRIES_PER_DAY,
  VERIFICATION_CODE_MAX_VERIFY_ATTEMPTS,
  VERIFICATION_CODE_RESEND_COOLDOWN_SECONDS,
  VERIFICATION_CODE_TTL_MINUTES,
  generateVerificationCode,
  hashVerificationCode,
} from '@/domains/auth/sub-domains/auth-method/verification-code.js';
import type { EmailSendCodeResult } from '@/domains/auth/auth.types.js';
import type { UserService } from '@/domains/user/user.service.js';
import type { UserAuthRecord } from '@/domains/user/user.types.js';
import type { AuthMethodService } from '@/domains/auth/sub-domains/auth-method/auth-method.service.js';
import type { OrganizationSettingsService } from '@/domains/tenancy/sub-domains/organization/organization-settings/organization-settings.service.js';
import type { AuthSessionService } from '@/domains/auth/sub-domains/auth-session/auth-session.service.js';
import type { MfaService } from '@/domains/auth/sub-domains/auth-mfa/auth-mfa.service.js';
import type {
  VerificationTokenRepository,
  VerificationTokenType,
} from './verification-token/verification-token.repository.js';
import {
  AUTH_METHOD_TYPE,
  VERIFICATION_TOKEN_TYPE,
} from '@/domains/auth/sub-domains/auth-method/auth-method.constants.js';
import { eventBus } from '@/core/events/event-bus.js';
import { withTransaction } from '@/infrastructure/database/transaction.js';
import {
  runWithPinnedDatabaseHandle,
  type RequestScopedPostgresDatabase,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import { validateEmailSendCode, validateEmailLogin } from '@/domains/auth/auth.validator.js';
import {
  AUTH_EVENT,
  type EmailVerificationCodePayload,
} from '@/domains/auth/sub-domains/auth-method/events/auth.events.js';
import {
  completeFirstFactorAuth,
  type FirstFactorAuthResult,
} from '@/domains/auth/shared/complete-first-factor-auth.js';
import { MILLISECONDS_PER_MINUTE } from '@/shared/constants/ttl.constants.js';

/** Token category persisted in `verification_tokens.token_type` for the email verification-code login flow. */
const EMAIL_CODE_TOKEN_TYPE = VERIFICATION_TOKEN_TYPE.EMAIL_CODE;

/** Redis key prefix for the email verification-code try counters (the per-code brute-force cap). */
const EMAIL_CODE_VERIFY_ATTEMPT_KEY_PREFIX = 'auth:email_code_verify_attempts:';

/**
 * The per-code try counter of the public sign-in, keyed by the email's hash rather than the user —
 * so an email with no account counts its tries exactly like a known one, and `tries_left` /
 * `code_used_up` tell a stranger nothing about whether the account exists (AT8). Reset whenever a
 * new code is sent to that email.
 */
function emailCodeLoginAttemptKey(emailHash: string): string {
  return `${EMAIL_CODE_VERIFY_ATTEMPT_KEY_PREFIX}login:${emailHash}`;
}

/**
 * The authenticated step-up's own try counter (A-8), keyed by the user: with one shared counter,
 * anyone who knows the address could spend the public sign-in budget and lock the signed-in owner
 * out of the step-up.
 */
function emailCodeStepUpAttemptKey(userPublicId: string): string {
  return `${EMAIL_CODE_VERIFY_ATTEMPT_KEY_PREFIX}step_up:${userPublicId}`;
}

/** Redis key prefix for the per-email wrong-code day counter ({@link EMAIL_CODE_WRONG_TRIES_PER_DAY}). */
const EMAIL_CODE_WRONG_TRIES_DAY_KEY_PREFIX = 'auth:email_code_wrong_tries_day:';

/** Redis key prefix for the per-email verification-code send cooldown (anti-mail-bomb spacing). */
const EMAIL_CODE_SEND_COOLDOWN_KEY_PREFIX = 'auth:email_code_send_cooldown:';

/** SHA-256 hex of a normalised email — the Redis keys of the per-email counters never hold the address. */
function hashEmailForKey(email: string): string {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
}

/**
 * The Redis key of the per-email send spacing ({@link VERIFICATION_CODE_RESEND_COOLDOWN_SECONDS}).
 *
 * @remarks
 * - **Notes:** keyed by the normalised email's SHA-256, never the address. Exported so a test
 *   harness that signs the same person in twice can clear it between sign-ins.
 */
export function emailCodeSendCooldownKey(email: string): string {
  return `${EMAIL_CODE_SEND_COOLDOWN_KEY_PREFIX}${hashEmailForKey(email)}`;
}

/**
 * The Redis key of the per-email wrong-code day counter ({@link EMAIL_CODE_WRONG_TRIES_PER_DAY}) —
 * one counter per address, shared by the public sign-in and the email-change confirm.
 *
 * @remarks
 * - **Notes:** keyed by the normalised email's SHA-256, never the address. Exported for the
 *   email-change confirm (change-sign-in EM5, D-CL1), which counts its wrong tries on the new
 *   address's counter and clears it on success, as the sign-in does.
 */
export function emailCodeWrongTriesDayKey(email: string): string {
  return `${EMAIL_CODE_WRONG_TRIES_DAY_KEY_PREFIX}${hashEmailForKey(email)}`;
}

/**
 * The stable `error.reason` values of the email-code routes (AT2, routes-final § 10.A.9).
 *
 * @remarks
 * - **Notes:** the app maps each to its own line; `code_wrong` carries `tries_left` and the two
 *   `429`s carry `retry_after_seconds` (`AppError.withFields`). Listed in
 *   `docs/reference/api/response-codes.md`.
 */
export const EMAIL_CODE_FAILURE_REASON = {
  CODE_WRONG: 'code_wrong',
  CODE_EXPIRED: 'code_expired',
  CODE_USED_UP: 'code_used_up',
  CODE_DAY_LIMIT: 'code_day_limit',
  CODE_RESEND_TOO_SOON: 'code_resend_too_soon',
  LOGIN_METHOD_TURNED_OFF: 'login_method_turned_off',
} as const;

/** Seconds a Redis key has left — `fallbackSeconds` when the TTL is unknown, unset or Redis is down. */
async function remainingSeconds(options: {
  redis: Redis;
  key: string;
  fallbackSeconds: number;
}): Promise<number> {
  try {
    const ttl = await options.redis.ttl(options.key);
    return ttl > 0 ? ttl : options.fallbackSeconds;
  } catch {
    return options.fallbackSeconds;
  }
}

/** Thrown inside the sign-in transaction when no live code matched; classified after the rollback. */
class EmailCodeNotRedeemed extends Error {}

/**
 * `401 code_used_up` — this code had its {@link VERIFICATION_CODE_MAX_VERIFY_ATTEMPTS} tries (AT8).
 *
 * @remarks
 * - **Notes:** exported for the email-change confirm (change-sign-in EM6), which refuses a 6th try
 *   exactly like the step-up does, before the code is checked.
 */
export function codeUsedUpError(): UnauthorizedError {
  return new UnauthorizedError('errors:emailCodeUsedUp').withReason(
    EMAIL_CODE_FAILURE_REASON.CODE_USED_UP,
  );
}

/** The address whose wrong-code day counter a wrong try counts on, and the Redis that holds it. */
interface WrongTryDayCounter {
  redis: Redis;
  email: string;
}

/**
 * Refuses with `429 code_day_limit` (+ `retry_after_seconds`, `Retry-After`) once `email` has
 * {@link EMAIL_CODE_WRONG_TRIES_PER_DAY} wrong tries in the day window — the one day limit of the
 * public sign-in (AT8) and the email-change confirm (change-sign-in EM6, D-CL1).
 *
 * @remarks
 * - **Algorithm:** reads the counter at {@link emailCodeWrongTriesDayKey}; at the limit, the wait
 *   is the key's remaining lifetime (the whole window when Redis cannot tell).
 * - **Failure modes:** throws `RateLimitedError` (`errors:emailCodeDayLimit`, reason
 *   `code_day_limit`) at the limit; fails open on a Redis error — the per-code cap and the route
 *   rate limits still bound guessing.
 * - **Side effects:** Redis reads only; never counts.
 * - **Notes:** keyed by the email's hash, so it answers the same for a known and an unknown email.
 */
export async function assertUnderEmailCodeDayLimit({
  redis,
  email,
}: WrongTryDayCounter): Promise<void> {
  const dayKey = emailCodeWrongTriesDayKey(email);
  let wrongTries: number;
  try {
    wrongTries = Number((await redis.get(dayKey)) ?? 0);
  } catch (error) {
    logger.warn({ err: error }, 'email_login.day_limit_unavailable');
    return;
  }
  if (wrongTries < EMAIL_CODE_WRONG_TRIES_PER_DAY) return;
  const retryAfterSeconds = await remainingSeconds({
    redis,
    key: dayKey,
    fallbackSeconds: EMAIL_CODE_WRONG_TRIES_DAY_SECONDS,
  });
  throw new RateLimitedError('errors:emailCodeDayLimit')
    .withReason(EMAIL_CODE_FAILURE_REASON.CODE_DAY_LIMIT)
    .withRetryAfter(retryAfterSeconds)
    .withFields({ retry_after_seconds: retryAfterSeconds });
}

/**
 * Counts one wrong try (on the email's day counter when one is given, best effort) and builds its
 * refusal: `code_used_up` on the budget's last try, else `code_wrong` with the tries left.
 */
async function wrongTryRefusal({
  attempts,
  wrongTryDayCounter,
}: {
  attempts: number;
  wrongTryDayCounter: WrongTryDayCounter | undefined;
}): Promise<Error> {
  if (wrongTryDayCounter !== undefined) {
    try {
      await incrementWithExpiryOnFirst({
        redis: wrongTryDayCounter.redis,
        key: emailCodeWrongTriesDayKey(wrongTryDayCounter.email),
        ttlSeconds: EMAIL_CODE_WRONG_TRIES_DAY_SECONDS,
      });
    } catch (error) {
      logger.warn({ err: error }, 'email_login.day_limit_record_unavailable');
    }
  }
  const triesLeft = VERIFICATION_CODE_MAX_VERIFY_ATTEMPTS - attempts;
  if (triesLeft <= 0) return codeUsedUpError();
  return new UnauthorizedError('errors:emailCodeWrong')
    .withReason(EMAIL_CODE_FAILURE_REASON.CODE_WRONG)
    .withFields({ tries_left: triesLeft });
}

/**
 * The refusal for a six-digit emailed code the consume did not redeem — one helper for the public
 * sign-in (`POST /auth/email/login`), the step-up (`POST /auth/step-up`) and the email-change
 * confirm (change-sign-in EM6).
 *
 * @remarks
 * - **Algorithm:** reads the person's newest token of `tokenType`: unused and past `expires_at` →
 *   `401 code_expired` (not a wrong try — the code is dead either way); else a wrong try: counted on
 *   `wrongTryDayCounter`'s address when given, then `401 code_used_up` on the budget's last try, else
 *   `401 code_wrong` with `tries_left` (the budget minus `attempts`, the tries already counted).
 * - **Failure modes:** returns the error, never throws it; a database error on the read propagates;
 *   a Redis error on the day count is logged and skipped.
 * - **Side effects:** one read of `auth.verification_tokens` (the caller's database context); one
 *   Redis increment when a day counter is given.
 * - **Notes:** the day counter ({@link EMAIL_CODE_WRONG_TRIES_PER_DAY}) is the sign-in's, keyed by
 *   the address: the sign-in passes the email signed in to, the email-change confirm the pending new
 *   address (D-CL1), the step-up none. "Nothing pending" (never asked, cancelled, or an email-change
 *   token no code can match) answers `code_wrong` like a wrong code.
 */
export async function classifyCodeNotRedeemed({
  verificationTokenRepository,
  userId,
  tokenType,
  attempts,
  wrongTryDayCounter,
}: {
  verificationTokenRepository: Pick<VerificationTokenRepository, 'findNewestForUser'>;
  userId: number;
  tokenType: VerificationTokenType;
  attempts: number;
  wrongTryDayCounter?: WrongTryDayCounter | undefined;
}): Promise<Error> {
  const newest = await verificationTokenRepository.findNewestForUser(userId, tokenType);
  if (newest && newest.used_at === null && newest.expires_at.getTime() <= Date.now()) {
    return new UnauthorizedError('errors:emailCodeExpired').withReason(
      EMAIL_CODE_FAILURE_REASON.CODE_EXPIRED,
    );
  }
  return wrongTryRefusal({ attempts, wrongTryDayCounter });
}

/**
 * Issues and verifies email **verification codes** (six digits, AT6) for the unified passwordless
 * login + auto-signup flow (`POST /auth/email/send-code` + `POST /auth/email/login`).
 *
 * @remarks
 * Algorithm:
 * - {@link EmailLoginService.sendCode} validates the email and blocks disposable domains, then
 *   find-or-creates the user: an unknown email is auto-signed-up (a passwordless user + an
 *   `EMAIL_CODE` auth-method, mirroring OAuth find-or-create). Existing and new users then follow an
 *   identical path — invalidate prior unused codes, issue a fresh single live code, and emit
 *   `AUTH_EVENT.EMAIL_VERIFICATION_CODE_REQUESTED` with the raw code in the payload.
 * - {@link EmailLoginService.login} checks the per-email day limit, applies the per-code try cap
 *   (keyed by the email's hash, so an unknown email counts like a known one; the code space is
 *   bounded, so guessing is gated by these online caps + the short TTL + single-use consume),
 *   resolves the user by email, atomically consumes a matching code scoped to `(user_id, EMAIL_CODE)`
 *   (`UPDATE ... RETURNING` so two concurrent logins cannot both produce a session), invalidates the
 *   user's remaining live codes (single-use across the whole set), flips `is_email_verified` (the
 *   code proves email control), and mints a JWT + session (or an MFA challenge).
 *
 * Single live code: each send invalidates the user's prior unused codes, so only the most recently
 * emailed code is redeemable; the per-email send cooldown spaces issuance so a rapid accidental
 * re-request does not invalidate an in-flight code. A successful login additionally invalidates any
 * remaining live codes (defence-in-depth for the rare concurrent-send race).
 *
 * Failure modes (each with its stable `error.reason`, AT2 — routes-final § 10.A.9):
 * - Disposable email → 400 `disposable_email` from `sendCode`; a resend under 60 s since this
 *   email's last code → 429 `code_resend_too_soon` + `retry_after_seconds`.
 * - `login`: a wrong code, an unknown email or a used code → 401 `code_wrong` + `tries_left`; this
 *   email's newest code over 15 minutes old → 401 `code_expired`; the code's 5th wrong try and after
 *   → 401 `code_used_up`; 20 wrong tries for this email in 24 hours → 429 `code_day_limit` +
 *   `retry_after_seconds`; the owner turned the email code off → 403 `login_method_turned_off`;
 *   a suspended/locked/deleted account → 401 `account_not_active`.
 *
 * Side effects:
 * - `sendCode` may create a user + `EMAIL_CODE` auth-method (auto-signup) and best-effort provision
 *   the personal organization; it emits a domain event whose handler enqueues the code email via the
 *   mail outbox.
 * - `login` writes a single `auth_sessions` row, invalidates the user's other live codes, and may
 *   flip `users.is_email_verified`.
 *
 * Notes: raw codes never flow back to HTTP callers — the only egress is through the email handler.
 * Tests capture them via the event bus helper (`captureNextVerificationCode`). `sendCode` returns the
 * same response body for new and existing accounts and holds both to a common minimum duration, so
 * neither the body nor the latency reveals whether the account pre-existed.
 */
export class EmailLoginService {
  constructor(
    private readonly userService: UserService,
    private readonly verificationTokenRepository: VerificationTokenRepository,
    private readonly organizationSettingsService: OrganizationSettingsService,
    private readonly mfaService: MfaService,
    private readonly authSessionService: AuthSessionService,
    private readonly authMethodService: AuthMethodService,
    private readonly redis: Redis = redisConnection,
  ) {}

  /**
   * Find-or-create the user, then email them a one-time sign-in code.
   *
   * On a deployed runtime the raw code is never returned to the caller — it leaves the service only
   * through the `AUTH_EVENT.EMAIL_VERIFICATION_CODE_REQUESTED` event payload (consumed by the mail
   * handler). In-process tests capture it by subscribing to that event via `captureNextVerificationCode`
   * in `src/tests/helpers/verification-code.helper.ts`. The single exception is `env.TEST_MODE` (a
   * `.refine()` forbids it in production; never set on a deployed runtime): under it the result carries
   * `debug_verification_code` so an out-of-process test client (k6 load test) can complete the flow.
   */
  async sendCode({
    body,
    context,
  }: {
    body: unknown;
    context?: { requestId?: string; locale?: SupportedLanguage } | undefined;
  }): Promise<EmailSendCodeResult> {
    const startedAtMillis = Date.now();
    const parsed = validateEmailSendCode(body);
    if (isDisposableEmailBlocked(parsed.email)) {
      throw new ValidationError('errors:disposableEmail', undefined, undefined, [
        { field: 'email', messageKey: 'errors:disposableEmail' },
      ]).withReason('disposable_email');
    }
    // Anti-mail-bomb spacing: atomically claim a per-email cooldown slot BEFORE any find-or-create.
    // If one is already held (a code was sent within VERIFICATION_CODE_RESEND_COOLDOWN_SECONDS), the
    // send is refused with `429 code_resend_too_soon` and the wait (AT7). The slot is keyed on the
    // requested email regardless of account existence and claimed before any user lookup, so the
    // refusal is never an existence oracle.
    const cooldownKey = emailCodeSendCooldownKey(parsed.email);
    let cooldownClaimed: string | null;
    if (!env.AUTH_EMAIL_CODE_RESEND_COOLDOWN_ENABLED) {
      // Spacing off — allowlisted to the local/development targets by the env schema. Treat the
      // slot as claimed so every send issues a fresh code and the TEST_MODE echo below is never
      // empty: the cooldown's uniform no-op response is indistinguishable from a real send, which
      // reads as flaky rather than as a rate limit while working locally. Nothing else relaxes —
      // the per-IP and per-email rate limits and the constant-time floor still apply.
      cooldownClaimed = 'OK';
    } else {
      try {
        cooldownClaimed = await this.redis.set(
          cooldownKey,
          '1',
          'EX',
          VERIFICATION_CODE_RESEND_COOLDOWN_SECONDS,
          'NX',
        );
      } catch (error) {
        // Redis unavailable — the shared client runs with enableOfflineQueue:false, so a blip
        // (failover, maintenance, brief partition) rejects this SET immediately. Fail OPEN: a
        // transient Redis outage must not turn passwordless login into a 500. The per-IP and
        // per-email rate limits (whose store already degrades to an in-process counter) remain the
        // mail-bomb backstop; losing only the finer per-email cooldown spacing is the availability
        // trade-off. Treating the slot as claimed lets the code issue + the email enqueue proceed
        // (the enqueue then degrades to the durable outbox sweeper if BullMQ/Redis is still down).
        logger.warn({ err: error }, 'email_login.send.cooldown_unavailable');
        cooldownClaimed = 'OK';
      }
    }
    if (!cooldownClaimed) {
      const retryAfterSeconds = await remainingSeconds({
        redis: this.redis,
        key: cooldownKey,
        fallbackSeconds: VERIFICATION_CODE_RESEND_COOLDOWN_SECONDS,
      });
      throw new RateLimitedError('errors:emailCodeResendTooSoon')
        .withReason(EMAIL_CODE_FAILURE_REASON.CODE_RESEND_TOO_SOON)
        .withRetryAfter(retryAfterSeconds)
        .withFields({ retry_after_seconds: retryAfterSeconds });
    }
    // Auto-signup: an unknown email creates a new passwordless user (mirrors OAuth find-or-create).
    // New and existing users then run the identical issue-code path, so the response body cannot
    // reveal which case occurred; enforceMinimumDuration below masks the create-vs-existing latency
    // difference so timing is not an account-existence oracle either.
    const user =
      (await this.userService.findByEmail(parsed.email)) ??
      (await this.createEmailCodeUser(parsed.email));
    const issuedCode = await this.issueVerificationCode({
      user,
      locale: context?.locale ?? DEFAULT_LANGUAGE,
    });
    await enforceMinimumDuration({ startedAtMillis });
    return {
      messageKey: 'success:verificationCodeSent',
      resend_after_seconds: env.AUTH_EMAIL_CODE_RESEND_COOLDOWN_ENABLED
        ? VERIFICATION_CODE_RESEND_COOLDOWN_SECONDS
        : 0,
      expires_in_seconds: VERIFICATION_CODE_TTL_MINUTES * 60,
      // TEST_MODE-only affordance: echo the plaintext code so an out-of-process client (a k6 load
      // test; meepzo-fe's code screen on a dev box) can complete the passwordless flow.
      // `env.TEST_MODE` is `.refine()`-forbidden in production and no deployed env file sets it (only
      // `pnpm setup:local`, in `.env.local`), so this key is absent everywhere real.
      ...(env.TEST_MODE ? { debug_verification_code: issuedCode } : {}),
    };
  }

  /**
   * Auto-signs-up a brand-new passwordless user for an unknown email: inserts the user and its
   * `EMAIL_CODE` auth-method atomically, then best-effort provisions the personal organization.
   *
   * @remarks
   * The user + auth-method commit together (a failed method insert rolls the user back rather than
   * leaving a credential-less orphan). On a concurrent create race (two sends for the same new
   * email), the loser hits the unique-email index, rolls back, and falls back to the now-existing
   * user so both requests converge on issuing a code — email login is auto-signup, so a duplicate
   * email is NOT a 409 here. Personal-organization provisioning runs AFTER the commit (it uses a separate
   * global-admin connection that cannot see an uncommitted user) and is best-effort, exactly
   * mirroring OAuth signup.
   */
  private async createEmailCodeUser(email: string): Promise<UserAuthRecord> {
    let user: UserAuthRecord;
    try {
      user = await withTransaction({
        callback: (transaction) =>
          runWithPinnedDatabaseHandle({
            databaseHandle: transaction as RequestScopedPostgresDatabase,
            callback: async () => {
              const created = await this.userService.createForEmailCode({
                email,
              });
              await this.authMethodService.createEmailCodeMethod({
                userId: created.id,
                userPublicId: created.public_id,
              });
              return created;
            },
          }),
      });
    } catch (error) {
      // A concurrent send for the same new email won the create race; the unique-email index aborted
      // (and rolled back) this transaction. Re-fetch on a fresh connection and converge on the
      // existing user — the winner already created the auth-method + personal organization.
      if (isPostgresUniqueViolation(error)) {
        const existing = await this.userService.findByEmail(email);
        if (existing) return existing;
      }
      throw error;
    }

    if (env.PERSONAL_ORGANIZATION_ENABLED) {
      try {
        await ensurePersonalOrganization(user);
      } catch (error) {
        logger.error(
          { err: error, userId: user.public_id },
          'email_login.user.personal_org_provision_failed',
        );
      }
    }
    return user;
  }

  /**
   * Issues a fresh verification code for a user (single live code): invalidates the user's prior
   * unused `EMAIL_CODE` codes, persists the keyed code hash, and emits
   * `AUTH_EVENT.EMAIL_VERIFICATION_CODE_REQUESTED` with the raw code.
   *
   * @remarks
   * audit-#11: invalidating prior codes, persisting the new code, and recording the outbound
   * mail-outbox row (done inside the EMAIL_VERIFICATION_CODE_REQUESTED handler via recordOutboxEmail)
   * must be ONE atomic unit. Otherwise a handler / Redis / process failure could invalidate the user's
   * old code AND leave a new valid code that was never delivered — stranding the user. The pinned
   * transaction makes the handler's outbox insert enrol in the same tx; queue dispatch stays
   * post-commit (the handler schedules it via scheduleCommitDispatch, backed by the outbox sweeper).
   *
   * Only one verification code is live at a time: each send invalidates the prior unused codes, so the
   * most recently emailed code is the only redeemable one (the per-email send cooldown spaces issuance
   * so an in-flight code is not invalidated by an accidental rapid re-request).
   */
  private async issueVerificationCode(options: {
    user: { id: number; public_id: string; email: string };
    locale: SupportedLanguage;
  }): Promise<string> {
    const { user, locale } = options;
    const code = generateVerificationCode();
    const expiresAt = new Date(
      Date.now() + VERIFICATION_CODE_TTL_MINUTES * MILLISECONDS_PER_MINUTE,
    );

    await withTransaction({
      callback: (transaction) =>
        runWithPinnedDatabaseHandle({
          databaseHandle: transaction as RequestScopedPostgresDatabase,
          callback: async () => {
            // Single live code: invalidate the user's prior unused codes so only the newest is redeemable.
            await this.verificationTokenRepository.invalidateAllForUser(
              user.id,
              EMAIL_CODE_TOKEN_TYPE,
            );
            await this.verificationTokenRepository.create(
              EMAIL_CODE_TOKEN_TYPE,
              user.id,
              user.email,
              hashVerificationCode({
                tokenType: EMAIL_CODE_TOKEN_TYPE,
                userId: user.id,
                code,
              }),
              expiresAt,
            );
            await eventBus.emitStrict({
              type: AUTH_EVENT.EMAIL_VERIFICATION_CODE_REQUESTED,
              payload: {
                email: user.email,
                verification_code: code,
                expires_in_minutes: VERIFICATION_CODE_TTL_MINUTES,
                locale,
              } satisfies EmailVerificationCodePayload,
              timestamp: new Date(),
            });
          },
        }),
    });

    // A freshly issued code gets a fresh per-user verify budget: clearing the attempt counter here
    // means an attacker who burned the cap cannot keep the legitimate owner locked out — requesting a
    // new code restores their attempts. Brute-force is unaffected (each code is an independent random
    // target over a large keyspace, and `sendCode` is itself per-email + per-IP rate-limited).
    await this.clearRedisKeys([
      emailCodeLoginAttemptKey(hashEmailForKey(user.email)),
      emailCodeStepUpAttemptKey(user.public_id),
    ]);
    return code;
  }

  /**
   * Best-effort reset of verification-code counters (the per-code try counters, the day counter).
   *
   * @remarks
   * A Redis blip must never fail the surrounding request: the DB write (and, for `sendCode`, the
   * emitted email event) has already committed by the time this runs, and the counter key carries its
   * own TTL — so it self-heals on expiry even if this delete is skipped. Swallows Redis errors with a
   * warning rather than throwing (which, under enableOfflineQueue:false, would otherwise turn a
   * successful issue/login into a 500).
   */
  private async clearRedisKeys(keys: readonly string[]): Promise<void> {
    try {
      await this.redis.del(...keys);
    } catch (error) {
      logger.warn({ err: error }, 'email_login.verify_attempt_reset_unavailable');
    }
  }

  /** Verify an email verification code; returns an MFA challenge or an access token + session. */
  async login({
    body,
    ipAddress,
    userAgent,
    trustedDeviceToken,
  }: {
    body: unknown;
    ipAddress: string;
    userAgent?: string | undefined;
    /** The browser's `trusted_device` cookie (AT17), read by the first-factor gate. */
    trustedDeviceToken?: string | undefined;
  }): Promise<FirstFactorAuthResult> {
    const parsed = validateEmailLogin(body);
    const normalizedEmail = parsed.email.trim().toLowerCase();
    const emailHash = hashEmailForKey(normalizedEmail);
    const wrongTryDayCounter = { redis: this.redis, email: normalizedEmail };

    // AT8: 20 wrong tries for this email in 24 hours → `429 code_day_limit` with the wait, before any
    // other work. Keyed by the email's hash, so it answers the same for a known and an unknown email.
    await assertUnderEmailCodeDayLimit(wrongTryDayCounter);

    // The code is bounded-entropy, so guessing is gated by a per-code try cap (mirrors MFA) BEFORE any
    // DB work. The counter is keyed by the email (not the user), so an unknown email spends its tries
    // exactly like a wrong code on a known one — `tries_left` and `code_used_up` are no
    // account-existence oracle (the route also rate-limits per email + IP). Measure from before the
    // user lookup so the fast unknown-email branch and the slower known-email branch (the
    // code-consume transaction) share the same minimum duration.
    const startedAtMillis = Date.now();
    const attempts = await incrementWithExpiryOnFirst({
      redis: this.redis,
      key: emailCodeLoginAttemptKey(emailHash),
      ttlSeconds: VERIFICATION_CODE_TTL_MINUTES * 60,
    });
    if (attempts > VERIFICATION_CODE_MAX_VERIFY_ATTEMPTS) {
      await enforceMinimumDuration({ startedAtMillis });
      throw codeUsedUpError();
    }
    const user = await this.userService.findByEmail(normalizedEmail);
    if (!user) {
      const failure = await wrongTryRefusal({ attempts, wrongTryDayCounter });
      await enforceMinimumDuration({ startedAtMillis });
      throw failure;
    }

    // First successful completion for an as-yet-unverified account: the email is about to be proven,
    // so this is the moment a bare invited placeholder (created without a personal organization) gets claimed.
    const isFirstVerification = !user.is_email_verified;

    // audit-#12: consume the one-time code AND complete first-factor auth (session creation, or the
    // MFA-challenge decision) in ONE pinned transaction. A transient failure after consumption would
    // otherwise permanently burn a valid single-use code. The atomic `consumeOtpForUser` UPDATE
    // (scoped to user_id + EMAIL_CODE) prevents two concurrent logins from both producing a session;
    // on a downstream failure the pinned transaction rolls the consume (and the is_email_verified
    // flip, and the invalidate-others) back, leaving the code redeemable.
    const result = await withTransaction({
      callback: (transaction) =>
        runWithPinnedDatabaseHandle({
          databaseHandle: transaction as RequestScopedPostgresDatabase,
          callback: async () => {
            // sec-r5-L2 + code scoping: consumeOtpForUser is bound to (user.id, EMAIL_CODE) so a code from
            // another flow or another user never matches/burns, and its atomic UPDATE prevents two
            // concurrent logins from both producing a session.
            const record = await this.verificationTokenRepository.consumeOtpForUser(
              user.id,
              EMAIL_CODE_TOKEN_TYPE,
              hashVerificationCode({
                tokenType: EMAIL_CODE_TOKEN_TYPE,
                userId: user.id,
                code: parsed.code,
              }),
            );
            if (!record) throw new EmailCodeNotRedeemed();
            // Single-use across the whole concurrent set: redeeming any one code invalidates the rest
            // (the just-consumed row already has used_at, so it is excluded by the isNull filter).
            await this.verificationTokenRepository.invalidateAllForUser(
              user.id,
              EMAIL_CODE_TOKEN_TYPE,
            );
            // sec-U1: reject soft-deleted/suspended users before minting a session (the resolver already
            // filters soft-deleted; this is belt-and-suspenders against a regression in either layer).
            assertUserAccountActive({
              status: user.status,
              deleted_at: user.deleted_at,
            });
            // A-5: the owner turned email-code sign-in off (revoked their EMAIL_CODE method). Checked
            // after the code is consumed, so only the mailbox holder learns it; the throw rolls the
            // consume back.
            if (
              await this.authMethodService.isLoginMethodTurnedOff({
                userPublicId: user.public_id,
                userId: user.id,
                methodType: AUTH_METHOD_TYPE.EMAIL_CODE,
              })
            ) {
              throw new ForbiddenError('errors:loginMethodTurnedOff').withReason(
                'login_method_turned_off',
              );
            }
            // Completing the code proves the user controls this email, so mark it verified (parity with
            // OAuth, and the natural completion of email-code auto-signup).
            if (isFirstVerification) {
              await this.userService.updateEmailVerified(user.public_id);
            }

            return completeFirstFactorAuth({
              user: {
                id: user.id,
                public_id: user.public_id,
                email: user.email,
                status: user.status,
                is_email_verified: true,
                is_mfa_enabled: user.is_mfa_enabled,
              },
              ipAddress,
              userAgent,
              organizationSettingsService: this.organizationSettingsService,
              mfaService: this.mfaService,
              authSessionService: this.authSessionService,
              trustedDeviceToken,
            });
          },
        }),
    }).catch(async (error: unknown) => {
      // AT8: a code that was not redeemed is `code_expired` only when this email's newest code is
      // unused and past its 15 minutes; every other miss (wrong, used, replaced) is `code_wrong` with
      // the tries left — or `code_used_up` on the last try.
      const failure =
        error instanceof EmailCodeNotRedeemed
          ? await classifyCodeNotRedeemed({
              verificationTokenRepository: this.verificationTokenRepository,
              userId: user.id,
              tokenType: EMAIL_CODE_TOKEN_TYPE,
              attempts,
              wrongTryDayCounter,
            })
          : error;
      // Anti-enumeration parity: the known-account failure paths must be timing-indistinguishable
      // from the floored unknown-email and try-cap branches — otherwise a fast known-email 401 vs a
      // slow unknown-email 401 leaks account existence (this endpoint's documented guarantee). Floor
      // before re-throwing, outside the transaction so no DB connection is held during the wait.
      await enforceMinimumDuration({ startedAtMillis });
      throw failure;
    });

    // Clear the try and day counters so a verified user's later legitimate flows are never
    // pre-throttled (AT8: "cleared on success").
    await this.clearRedisKeys([
      emailCodeLoginAttemptKey(emailHash),
      emailCodeWrongTriesDayKey(normalizedEmail),
    ]);

    // On the first successful login, ensure the personal organization exists — a bare invited
    // placeholder is created WITHOUT one, so an email-code claimer would otherwise have no personal
    // organization (a brand-new passwordless signup already provisioned one at send time, making this an
    // idempotent no-op for that path). Runs post-commit in a separate global-admin connection that
    // cannot see an uncommitted user — and after the code is consumed, so a wrong code can never
    // force-provision. Best-effort + idempotent (partial unique index), matching signup / OAuth.
    if (isFirstVerification && env.PERSONAL_ORGANIZATION_ENABLED) {
      try {
        await ensurePersonalOrganization(user);
      } catch (error) {
        logger.error(
          { err: error, userId: user.public_id },
          'email_login.personal_org_provision_failed',
        );
      }
    }

    return result;
  }

  /**
   * Verifies an emailed code as a step-up for a signed-in person, WITHOUT minting a session
   * (`POST /auth/step-up`, route 127). Consuming the code proves current control of the account's
   * email — the same assurance an email-code sign-in uses — so the caller opens a recent-step-up
   * window tagged `email_code`.
   *
   * @remarks
   * - **Algorithm:** load the user; refuse when the person holds a **settled** 2FA factor on this
   *   session (AT15 — a live `MFA_TOTP` method that is not provisional: that person steps up with
   *   the 2FA code, `POST /auth/me/mfa/verify`); count the try on the step-up's own budget (A-8);
   *   atomically consume a single-use code scoped to `(user_id, EMAIL_CODE)` and invalidate the
   *   user's other live codes. Because a person with settled 2FA never reaches the window, an
   *   `email_code` window is a **strong** step-up (`hasRecentStrongStepUp`): it can revoke sessions
   *   and remove a passkey, a sign-in way or the 2FA factor (AT15, routes 144–147, 125).
   * - **Failure modes:** `NotFoundError('User')`; `403 mfa_step_up_required` for settled 2FA (not
   *   counted as a try); a code not redeemed → `401 code_wrong` + `tries_left`, `401 code_expired`
   *   (this user's newest code unused and past its 15 minutes), `401 code_used_up` (this budget's
   *   5th wrong try and after) — the reasons of the sign-in (AT8, routes-final § 10.C.9). The
   *   per-email day limit of the public sign-in does not apply here.
   * - **Side effects:** consumes + invalidates verification tokens; mints NO session.
   */
  async verifyCodeForStepUp(options: {
    userPublicId: string;
    sessionPublicId: string | undefined;
    code: string;
  }): Promise<void> {
    const user = await this.userService.requireUserRecordByPublicId(options.userPublicId);
    if (!user) throw new NotFoundError('User');
    if (
      await this.mfaService.hasSettledSecondFactor({
        owner: { id: user.id, public_id: user.public_id },
        sessionPublicId: options.sessionPublicId,
      })
    ) {
      throw new ForbiddenError('errors:mfaStepUpRequired').withReason('mfa_step_up_required');
    }
    // Parity with `login` (sec-review): bound online code-guessing with the same try cap (checked
    // AFTER the MFA guard so a legitimate wrong-method rejection is not counted as a guess), not just
    // the route rate limit. A-8: its own budget, apart from the public sign-in's, so a stranger
    // spending the sign-in attempts cannot lock the signed-in owner out of the step-up.
    const attemptKey = emailCodeStepUpAttemptKey(user.public_id);
    const attempts = await incrementWithExpiryOnFirst({
      redis: this.redis,
      key: attemptKey,
      ttlSeconds: VERIFICATION_CODE_TTL_MINUTES * 60,
    });
    if (attempts > VERIFICATION_CODE_MAX_VERIFY_ATTEMPTS) {
      throw codeUsedUpError();
    }
    const record = await this.verificationTokenRepository.consumeOtpForUser(
      user.id,
      EMAIL_CODE_TOKEN_TYPE,
      hashVerificationCode({
        tokenType: EMAIL_CODE_TOKEN_TYPE,
        userId: user.id,
        code: options.code,
      }),
    );
    if (!record) {
      throw await classifyCodeNotRedeemed({
        verificationTokenRepository: this.verificationTokenRepository,
        userId: user.id,
        tokenType: EMAIL_CODE_TOKEN_TYPE,
        attempts,
      });
    }
    await this.verificationTokenRepository.invalidateAllForUser(user.id, EMAIL_CODE_TOKEN_TYPE);
    // Clear the step-up attempt counter so a later legitimate step-up is not pre-throttled.
    await this.clearRedisKeys([attemptKey]);
  }
}

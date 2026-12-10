import { randomBytes } from 'node:crypto';
import type { Redis } from 'ioredis';
import { DEFAULT_LANGUAGE, type SupportedLanguage } from '@/shared/constants/i18n.constants.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  RateLimitedError,
  ServiceUnavailableError,
  ValidationError,
} from '@/shared/errors/index.js';
import {
  MILLISECONDS_PER_MINUTE,
  MILLISECONDS_PER_SECOND,
} from '@/shared/constants/ttl.constants.js';
import { resolveGlobalRoleForEmail } from '@/shared/utils/auth/global-admin-role.util.js';
import { enforceMinimumDuration } from '@/shared/utils/security/anti-enumeration.util.js';
import { isDisposableEmailBlocked } from '@/shared/utils/text/email.util.js';
import { isPostgresUniqueViolation } from '@/shared/utils/infrastructure/postgres-error.util.js';
import { incrementWithExpiryOnFirst } from '@/shared/utils/infrastructure/redis-counter.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { eventBus } from '@/core/events/event-bus.js';
import { redisConnection } from '@/infrastructure/cache/redis.client.js';
import { isMailConfigured } from '@/infrastructure/mail/mail.service.js';
import { VERIFICATION_CODE_PURPOSE } from '@/infrastructure/mail/templates/verification-code.template.js';
import {
  withAppDatabaseContext,
  type UserPrincipalDatabaseScope,
} from '@/infrastructure/database/contexts/database-context.js';
import type { UserService } from '@/domains/user/user.service.js';
import type { AuthSessionService } from '@/domains/auth/sub-domains/auth-session/auth-session.service.js';
import {
  validateEmailChangeConfirm,
  validateEmailChangeRequest,
} from '@/domains/auth/auth.validator.js';
import {
  EMAIL_CHANGE_FAILURE_REASON,
  VERIFICATION_TOKEN_TYPE,
} from '@/domains/auth/sub-domains/auth-method/auth-method.constants.js';
import {
  VERIFICATION_CODE_MAX_VERIFY_ATTEMPTS,
  VERIFICATION_CODE_RESEND_COOLDOWN_SECONDS,
  VERIFICATION_CODE_TTL_MINUTES,
  generateVerificationCode,
  hashVerificationCode,
} from '@/domains/auth/sub-domains/auth-method/verification-code.js';
import {
  assertUnderEmailCodeDayLimit,
  classifyCodeNotRedeemed,
  codeUsedUpError,
  emailCodeWrongTriesDayKey,
} from '@/domains/auth/sub-domains/auth-method/email-login.service.js';
import {
  AUTH_EVENT,
  type EmailChangeAddressTakenPayload,
  type EmailVerificationCodePayload,
} from '@/domains/auth/sub-domains/auth-method/events/auth.events.js';
import type { VerificationTokenRepository } from './verification-token/verification-token.repository.js';

/** Token category of a pending email change (change-sign-in EM5): the new address + the code's hash. */
const EMAIL_CHANGE_TOKEN_TYPE = VERIFICATION_TOKEN_TYPE.EMAIL_CHANGE;

/** Bytes of CSPRNG entropy behind the token a taken or admin address gets — no six-digit code matches it. */
const UNMATCHABLE_CODE_BYTES = 32;

/**
 * The confirm's own try counter, per person (EM5): 5 tries per code, cleared by a new request, a
 * cancel and a success; it lives as long as a code.
 */
function emailChangeAttemptKey(userPublicId: string): string {
  return `auth:email_change_attempts:${userPublicId}`;
}

/** Whether `email` is on `GLOBAL_ADMIN_EMAILS` — a platform admin's address never moves (EM4). */
function isGlobalAdminEmail(email: string): boolean {
  return resolveGlobalRoleForEmail(email) !== undefined;
}

/** `403 email_change_not_allowed` — the person's address is a global-admin one (EM4). */
function emailChangeNotAllowedError(): ForbiddenError {
  return new ForbiddenError('errors:emailChangeNotAllowed').withReason(
    EMAIL_CHANGE_FAILURE_REASON.EMAIL_CHANGE_NOT_ALLOWED,
  );
}

/** `409 email_change_address_taken` — the right code, but the address got an account since (EM7). */
function emailChangeAddressTakenError(): ConflictError {
  return new ConflictError('errors:emailChangeAddressTaken').withReason(
    EMAIL_CHANGE_FAILURE_REASON.EMAIL_CHANGE_ADDRESS_TAKEN,
  );
}

/** A `400` on the `email` field with a stable reason. */
function emailFieldError({ messageKey, reason }: { messageKey: string; reason: string }) {
  return new ValidationError(messageKey, undefined, undefined, [
    { field: 'email', messageKey },
  ]).withReason(reason);
}

/**
 * What `POST /auth/me/email-change` answers (change-sign-in route 13, § 5.6) — the same for a free,
 * a taken and a global-admin address.
 *
 * @remarks
 * - **Notes:** serialized by `AuthSerializer.emailChangeRequested` (`expires_at` as ISO-8601).
 */
export interface EmailChangeRequested {
  email_change_requested: true;
  new_email: string;
  expires_at: Date;
  resend_after_seconds: number;
}

/**
 * What `POST /auth/me/email-change/confirm` answers (route 14), plus the address it replaced and
 * the trusted devices it ended.
 *
 * @remarks
 * - **Notes:** `previous_email` and `revoked_trusted_device_ids` never reach the response — the
 *   handler sends the security notice to the old address and audits the ended devices (EM8, EM11);
 *   `AuthSerializer.emailChanged` returns only `email` and `is_email_verified`.
 */
export interface EmailChanged {
  email: string;
  is_email_verified: true;
  previous_email: string;
  revoked_trusted_device_ids: string[];
}

/** What the confirm's unit of work changed: the new address and what ending the other sessions ended. */
interface AddressChanged {
  email: string;
  revoked_session_token_hashes: string[];
  revoked_trusted_device_ids: string[];
}

/**
 * Email change (change-sign-in § 5, EM1–EM11): a signed-in person moves their sign-in address —
 * ask (a code goes to the new address), confirm with the code, or cancel.
 *
 * @remarks
 * - **Algorithm:** `request` — the current address on the global-admin list → `403`; the same
 *   address → `400`; a disposable domain → `400`; then, in one unit of work: the person's newest
 *   `EMAIL_CHANGE` token under 60 s old → `429` (before any address lookup), end the earlier change,
 *   store one token holding the new address, and record one outbox mail — the code for a free
 *   address; for a taken one (any live account, an unverified placeholder included) or a
 *   global-admin one, the HMAC of a random 32-byte value no code can match, plus the "already has an
 *   account" mail when an account is there. Every case runs the same steps, returns the same body
 *   and is held to the 300 ms floor. `confirm` — in one unit of work: read the pending change; at
 *   its address's sign-in day limit refuse; count the try on the person's own counter; consume the
 *   code (a wrong try also counts on the pending address's day counter, D-CL1); re-check both
 *   addresses against the admin list and the new one against live accounts; set `email`,
 *   `email_hash` and `is_email_verified`; end every open code, link and change of the person; end
 *   every other session and trusted device (D-CL2). After the commit: purge the ended sessions'
 *   cached bearer checks and clear the try and day counters. `cancel` — end the pending change and
 *   clear the tries.
 * - **Failure modes:** `request`: `400 email_unchanged` / `disposable_email`, `403
 *   email_change_not_allowed`, `429 email_change_resend_too_soon` + `retry_after_seconds`, `503`
 *   when mail is off (nothing kept). `confirm`: `401 code_wrong` + `tries_left` (also nothing
 *   pending, or a taken / admin address), `401 code_expired`, `401 code_used_up`, `429
 *   code_day_limit` + `retry_after_seconds` (20 wrong tries a day on the pending address, shared
 *   with the sign-in), `403 email_change_not_allowed`, `409 email_change_address_taken` (an account
 *   got the address since — the change ends; a same-instant race on `idx_users_email_unique`
 *   answers the same). Any failure inside the unit of work — ending the sessions included — rolls
 *   the address change back, so the same code works on a retry.
 * - **Side effects:** writes `auth.verification_tokens`, the person's `auth.users` row, one
 *   `mail_outbox` row (dispatched after the commit), and on confirm `auth.sessions` and
 *   `auth.trusted_devices`; counts tries in Redis; purges the session-token cache after the commit.
 *   Mints no session — the handler then mails the old address and audits (EM8, EM11).
 * - **Notes:** K6 — no answer reveals whether another account holds an address or whether it is on
 *   the admin list: a taken or admin address counts its wrong tries on its day counter exactly as a
 *   free one; nothing pending counts on no address. The raw code leaves only through the event
 *   payload and the email.
 */
export class EmailChangeService {
  constructor(
    private readonly userService: UserService,
    private readonly verificationTokenRepository: VerificationTokenRepository,
    /** Ends every other session and trusted device inside the confirm's unit of work (EM7, D-CL2). */
    private readonly authSessionService: Pick<
      AuthSessionService,
      'endOtherSessionsAndTrustedDevices' | 'purgeSessionTokenCaches'
    >,
    private readonly redis: Redis = redisConnection,
  ) {}

  /** Route 13: ask to move to a new address; a code goes there (EM2–EM5). */
  async request({
    scope,
    body,
    locale,
  }: {
    scope: UserPrincipalDatabaseScope;
    body: unknown;
    locale?: SupportedLanguage | undefined;
  }): Promise<EmailChangeRequested> {
    const startedAtMillis = Date.now();
    const { email: newEmail } = validateEmailChangeRequest(body);
    const user = await this.userService.requireUserRecordByPublicId(scope.userPublicId);
    if (newEmail === user.email.trim().toLowerCase()) {
      throw emailFieldError({
        messageKey: 'errors:emailUnchanged',
        reason: EMAIL_CHANGE_FAILURE_REASON.EMAIL_UNCHANGED,
      });
    }
    if (isDisposableEmailBlocked(newEmail)) {
      throw emailFieldError({ messageKey: 'errors:disposableEmail', reason: 'disposable_email' });
    }
    if (isGlobalAdminEmail(user.email)) throw emailChangeNotAllowedError();
    const expiresAt = new Date(
      Date.now() + VERIFICATION_CODE_TTL_MINUTES * MILLISECONDS_PER_MINUTE,
    );

    await withAppDatabaseContext({
      scope,
      callback: async () => {
        await this.assertResendWaitOver(user.id);
        // EM3, EM4: a live account there, or a global-admin address, is "taken" — same steps.
        const holder = await this.userService.findByEmail(newEmail);
        const accountExists = holder !== null && !holder.deleted_at;
        const code =
          accountExists || isGlobalAdminEmail(newEmail) ? null : generateVerificationCode();
        // One pending change per person: a new request ends the earlier one (D-C7).
        await this.verificationTokenRepository.invalidateAllForUser(
          user.id,
          EMAIL_CHANGE_TOKEN_TYPE,
        );
        await this.verificationTokenRepository.create(
          EMAIL_CHANGE_TOKEN_TYPE,
          user.id,
          newEmail,
          hashVerificationCode({
            tokenType: EMAIL_CHANGE_TOKEN_TYPE,
            userId: user.id,
            code: code ?? randomBytes(UNMATCHABLE_CODE_BYTES).toString('hex'),
          }),
          expiresAt,
        );
        await this.recordRequestMail({ newEmail, code, accountExists, locale });
      },
    });

    // A new request restores the confirm's tries; the address's day counter stays (D-CL1).
    await this.clearCounters([emailChangeAttemptKey(user.public_id)]);
    await enforceMinimumDuration({ startedAtMillis });
    return {
      email_change_requested: true,
      new_email: newEmail,
      expires_at: expiresAt,
      resend_after_seconds: VERIFICATION_CODE_RESEND_COOLDOWN_SECONDS,
    };
  }

  /**
   * Route 14: confirm with the code; the address changes and every other session and trusted
   * device ends, in one unit of work (EM6–EM8).
   */
  async confirm({
    scope,
    body,
    currentAccessToken,
    keepTrustedDeviceToken,
  }: {
    scope: UserPrincipalDatabaseScope;
    body: unknown;
    /** This request's bearer token: its session stays (EM8). */
    currentAccessToken: string;
    /** This browser's `trusted_device` cookie: its device stays (EM1, EM8). */
    keepTrustedDeviceToken?: string | undefined;
  }): Promise<EmailChanged> {
    const { code } = validateEmailChangeConfirm(body);
    const user = await this.userService.requireUserRecordByPublicId(scope.userPublicId);
    if (isGlobalAdminEmail(user.email)) throw emailChangeNotAllowedError();

    let changed: AddressChanged | null;
    try {
      changed = await withAppDatabaseContext({
        scope,
        callback: () =>
          this.changeAddress({ user, code, currentAccessToken, keepTrustedDeviceToken }),
      });
    } catch (error) {
      if (!isPostgresUniqueViolation(error)) throw error;
      // A same-instant race on idx_users_email_unique: the same 409, and the change ends.
      await withAppDatabaseContext({
        scope,
        callback: () =>
          this.verificationTokenRepository.invalidateAllForUser(user.id, EMAIL_CHANGE_TOKEN_TYPE),
      });
      changed = null;
    }

    if (changed === null) {
      await this.clearCounters([emailChangeAttemptKey(user.public_id)]);
      throw emailChangeAddressTakenError();
    }
    // After the commit, best effort: the ended sessions' bearer checks leave the cache (EM7), and
    // the try counter and the new address's day counter clear — as a sign-in success clears its own.
    await this.authSessionService.purgeSessionTokenCaches(changed.revoked_session_token_hashes);
    await this.clearCounters([
      emailChangeAttemptKey(user.public_id),
      emailCodeWrongTriesDayKey(changed.email),
    ]);
    return {
      email: changed.email,
      is_email_verified: true,
      previous_email: user.email,
      revoked_trusted_device_ids: changed.revoked_trusted_device_ids,
    };
  }

  /**
   * The confirm's unit of work (EM7) — runs inside the caller's `withAppDatabaseContext`, so any
   * throw rolls every write back. Answers `null` when the right code met an address that got an
   * account since (the change ends; the caller answers 409).
   */
  private async changeAddress({
    user,
    code,
    currentAccessToken,
    keepTrustedDeviceToken,
  }: {
    user: { id: number; public_id: string };
    code: string;
    currentAccessToken: string;
    keepTrustedDeviceToken: string | undefined;
  }): Promise<AddressChanged | null> {
    // D-CL1: a wrong try also counts on the pending address's day counter — the sign-in's, which a
    // new request does not clear. Nothing pending (never asked, cancelled, ended) has no address.
    const pending = await this.verificationTokenRepository.findNewestForUser(
      user.id,
      EMAIL_CHANGE_TOKEN_TYPE,
    );
    const wrongTryDayCounter =
      pending !== null && pending.used_at === null
        ? { redis: this.redis, email: pending.email }
        : undefined;
    if (wrongTryDayCounter !== undefined) await assertUnderEmailCodeDayLimit(wrongTryDayCounter);
    const attempts = await incrementWithExpiryOnFirst({
      redis: this.redis,
      key: emailChangeAttemptKey(user.public_id),
      ttlSeconds: VERIFICATION_CODE_TTL_MINUTES * 60,
    });
    if (attempts > VERIFICATION_CODE_MAX_VERIFY_ATTEMPTS) throw codeUsedUpError();

    const record = await this.verificationTokenRepository.consumeOtpForUser(
      user.id,
      EMAIL_CHANGE_TOKEN_TYPE,
      hashVerificationCode({ tokenType: EMAIL_CHANGE_TOKEN_TYPE, userId: user.id, code }),
    );
    if (!record) {
      throw await classifyCodeNotRedeemed({
        verificationTokenRepository: this.verificationTokenRepository,
        userId: user.id,
        tokenType: EMAIL_CHANGE_TOKEN_TYPE,
        attempts,
        wrongTryDayCounter,
      });
    }
    if (isGlobalAdminEmail(record.email)) throw emailChangeNotAllowedError();
    const holder = await this.userService.findByEmail(record.email);
    if (holder !== null && !holder.deleted_at) {
      // The right code proves the mailbox, so the 409 leaks nothing (K6); the change ends.
      await this.verificationTokenRepository.invalidateAllForUser(user.id, EMAIL_CHANGE_TOKEN_TYPE);
      return null;
    }
    await this.userService.updateEmail({ public_id: user.public_id, email: record.email });
    // Every open sign-in code, confirm link and change was sent before the move: end them.
    await this.verificationTokenRepository.invalidateAllByUser(user.id);
    // D-CL2: every other session and trusted device ends in this transaction (EM8 (2)); a failure
    // rolls the move back, so the same code works on a retry. This session and this browser's
    // device stay; no second "signed out" mail.
    const ended = await this.authSessionService.endOtherSessionsAndTrustedDevices({
      owner: { id: user.id, public_id: user.public_id },
      currentAccessToken,
      keepTrustedDeviceToken,
    });
    return { email: record.email, ...ended };
  }

  /**
   * Route 15: cancel the pending change (EM9). Answers whether a live one was ended — the handler
   * audits only then.
   */
  async cancel({ scope }: { scope: UserPrincipalDatabaseScope }): Promise<{ ended: boolean }> {
    const endedCount = await withAppDatabaseContext({
      scope,
      callback: async () => {
        const userId = await this.userService.resolveInternalIdByPublicId(scope.userPublicId);
        if (userId === null) throw new NotFoundError('User');
        return this.verificationTokenRepository.invalidateAllForUser(
          userId,
          EMAIL_CHANGE_TOKEN_TYPE,
        );
      },
    });
    await this.clearCounters([emailChangeAttemptKey(scope.userPublicId)]);
    return { ended: endedCount > 0 };
  }

  /**
   * Records the request's one outbox mail inside its unit of work (EM3, EM10): the code to a free
   * address; the "already has an account" mail to a taken one; nothing to a global-admin address
   * without an account — which still answers `503` when mail is off, like the other two.
   */
  private async recordRequestMail({
    newEmail,
    code,
    accountExists,
    locale,
  }: {
    newEmail: string;
    code: string | null;
    accountExists: boolean;
    locale: SupportedLanguage | undefined;
  }): Promise<void> {
    if (code !== null) {
      await eventBus.emitStrict({
        type: AUTH_EVENT.EMAIL_VERIFICATION_CODE_REQUESTED,
        payload: {
          email: newEmail,
          verification_code: code,
          expires_in_minutes: VERIFICATION_CODE_TTL_MINUTES,
          locale: locale ?? DEFAULT_LANGUAGE,
          purpose: VERIFICATION_CODE_PURPOSE.EMAIL_CHANGE,
        } satisfies EmailVerificationCodePayload,
        timestamp: new Date(),
      });
      return;
    }
    if (accountExists) {
      await eventBus.emitStrict({
        type: AUTH_EVENT.EMAIL_CHANGE_ADDRESS_TAKEN,
        payload: {
          email: newEmail,
          locale: locale ?? DEFAULT_LANGUAGE,
        } satisfies EmailChangeAddressTakenPayload,
        timestamp: new Date(),
      });
      return;
    }
    if (!isMailConfigured()) throw new ServiceUnavailableError('errors:mailNotConfigured');
  }

  /** `429 email_change_resend_too_soon` while the person's newest change is under the 60 s wait. */
  private async assertResendWaitOver(userId: number): Promise<void> {
    const newest = await this.verificationTokenRepository.findNewestForUser(
      userId,
      EMAIL_CHANGE_TOKEN_TYPE,
    );
    if (!newest) return;
    const elapsedSeconds = Math.floor(
      (Date.now() - newest.created_at.getTime()) / MILLISECONDS_PER_SECOND,
    );
    if (elapsedSeconds >= VERIFICATION_CODE_RESEND_COOLDOWN_SECONDS) return;
    const retryAfterSeconds = Math.max(
      1,
      VERIFICATION_CODE_RESEND_COOLDOWN_SECONDS - elapsedSeconds,
    );
    throw new RateLimitedError('errors:emailChangeResendTooSoon')
      .withReason(EMAIL_CHANGE_FAILURE_REASON.EMAIL_CHANGE_RESEND_TOO_SOON)
      .withRetryAfter(retryAfterSeconds)
      .withFields({ retry_after_seconds: retryAfterSeconds });
  }

  /**
   * Best-effort reset of counters (the confirm's try counter, the new address's day counter): the
   * database write already committed and each key carries its own lifetime, so a Redis blip is
   * logged, never thrown.
   */
  private async clearCounters(keys: readonly string[]): Promise<void> {
    try {
      await this.redis.del(...keys);
    } catch (error) {
      logger.warn({ err: error }, 'email_change.attempt_reset_unavailable');
    }
  }
}

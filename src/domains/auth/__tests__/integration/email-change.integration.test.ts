import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { createTestApp } from '@/tests/helpers/test-app.js';
import {
  injectAuthenticated,
  injectUnauthenticated,
} from '@/tests/helpers/test-http-inject.helper.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { generateTestTokenAndSession } from '@/tests/helpers/test-auth.js';
import { seedRecentStepUpForTestUser } from '@/tests/helpers/test-step-up.helper.js';
import { captureNextVerificationCode } from '@/tests/helpers/verification-code.helper.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { env } from '@/shared/config/env.config.js';
import { users } from '@/domains/user/user.schema.js';
import { sessions } from '@/domains/auth/sub-domains/auth-session/auth-session.schema.js';
import { trusted_devices } from '@/domains/auth/sub-domains/auth-trusted-device/auth-trusted-device.schema.js';
import { verification_tokens } from '@/domains/auth/sub-domains/auth-method/verification-token/verification-token.schema.js';
import { audit_outbox } from '@/domains/audit/audit-outbox.schema.js';
import { mail_outbox } from '@/infrastructure/mail/mail-outbox.schema.js';
import { TRUSTED_DEVICE_COOKIE_NAME as COOKIE } from '@/domains/auth/auth.http.util.js';
import { AuthSessionRepository } from '@/domains/auth/sub-domains/auth-session/auth-session.repository.js';
import { emailCodeWrongTriesDayKey } from '@/domains/auth/sub-domains/auth-method/email-login.service.js';
import { redisConnection } from '@/infrastructure/cache/redis.client.js';

// The per-address send limit at its production value (5 per 15 minutes): the harness lifts every
// rate-limit cap (RATE_LIMIT_RELAXED_CAPS), and every case starts with an empty Redis namespace.
vi.mock(
  '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js',
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import('@/shared/middlewares/rate-limit/rate-limit-presets.constants.js')
      >();
    return {
      ...original,
      STRICT_PUBLIC_PER_EMAIL_RATE_LIMIT_OPTIONS: {
        ...original.STRICT_PUBLIC_PER_EMAIL_RATE_LIMIT_OPTIONS,
        max: 5,
      },
    };
  },
);

type ErrorBody = {
  error: {
    code?: string;
    reason?: string;
    detail?: string;
    tries_left?: number;
    retry_after_seconds?: number;
  };
};

/** The answer of `POST /auth/me/email-change` (change-sign-in § 5.6). */
type EmailChangeRequestedBody = {
  data: {
    email_change_requested: boolean;
    new_email: string;
    expires_at: string;
    resend_after_seconds: number;
  };
};

/** A fresh address nobody holds. */
function freshAddress(): string {
  return `moved-${randomUUID().slice(0, 12)}@example.com`;
}

/** The first `GLOBAL_ADMIN_EMAILS` address of the test environment (`ops@example.com`). */
function adminAddress(): string {
  const first = env.GLOBAL_ADMIN_EMAILS?.split(',')[0]?.trim().toLowerCase();
  if (!first) throw new Error('email-change tests need GLOBAL_ADMIN_EMAILS (src/tests/setup.ts)');
  return first;
}

/**
 * Email change (change-sign-in § 5, routes 13–15, AC-11–AC-15): ask behind a strong re-sign-in →
 * a 6-digit code at the new address → confirm → the old address is told and every other session
 * and trusted device ends; cancel ends a pending change. A taken, placeholder or global-admin new
 * address answers exactly like a free one.
 */
describe('Email change — POST/DELETE /auth/me/email-change, POST /auth/me/email-change/confirm', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = (await createTestApp()).app;
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
  });

  /** A signed-in person without 2FA, with a strong (email-code) re-sign-in on this session. */
  async function signedInPerson(options: { email?: string; stepUp?: boolean } = {}) {
    const user = await createTestUser({
      isEmailVerified: true,
      ...(options.email ? { email: options.email } : {}),
    });
    const { token, sessionPublicId } = await generateTestTokenAndSession({
      userId: user.public_id,
    });
    if (options.stepUp !== false) {
      await seedRecentStepUpForTestUser(user.public_id, sessionPublicId, 'email_code');
    }
    return { user, token, sessionPublicId };
  }

  function requestChange(token: string, email: string) {
    return injectAuthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/me/email-change'),
      token,
      payload: { email },
    });
  }

  function confirmChange(token: string, code: string, headers?: Record<string, string>) {
    return injectAuthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/me/email-change/confirm'),
      token,
      payload: { code },
      ...(headers ? { headers } : {}),
    });
  }

  function cancelChange(token: string) {
    return injectAuthenticated(app, {
      method: 'DELETE',
      url: testApiPath('/auth/me/email-change'),
      token,
    });
  }

  /** Mails recorded in the outbox for `address`, newest first. */
  function mailsTo(address: string) {
    return getOperatorDatabase()
      .select({ subject: mail_outbox.subject, html: mail_outbox.html })
      .from(mail_outbox)
      .where(sql`${mail_outbox.to_addresses} @> ${JSON.stringify([address])}::jsonb`)
      .orderBy(desc(mail_outbox.created_at));
  }

  /** Audit rows of `action` written for `userPublicId`. */
  function auditRows(userPublicId: string, action: string) {
    return getOperatorDatabase()
      .select({ severity: audit_outbox.severity, metadata: audit_outbox.metadata })
      .from(audit_outbox)
      .where(
        and(eq(audit_outbox.actor_user_public_id, userPublicId), eq(audit_outbox.action, action)),
      );
  }

  /** The person's `EMAIL_CHANGE` tokens. */
  function emailChangeTokens(userId: number) {
    return getOperatorDatabase()
      .select()
      .from(verification_tokens)
      .where(
        and(
          eq(verification_tokens.user_id, userId),
          eq(verification_tokens.token_type, 'EMAIL_CHANGE'),
        ),
      );
  }

  async function userRow(userId: number) {
    const [row] = await getOperatorDatabase().select().from(users).where(eq(users.id, userId));
    return row!;
  }

  /** A wrong 6-digit code: anything but `code`. */
  function wrongCode(code: string): string {
    return code === '000000' ? '111111' : '000000';
  }

  it('AC-11: asking needs a strong re-sign-in on this session (403 without one)', async () => {
    const { token } = await signedInPerson({ stepUp: false });
    const response = await requestChange(token, freshAddress());
    expect(response.statusCode, response.body).toBe(403);
    expect((response.json() as ErrorBody).error.detail).toBeDefined();
  });

  it('AC-11: a weak (provisional) re-sign-in is refused too', async () => {
    const { user, token, sessionPublicId } = await signedInPerson({ stepUp: false });
    await seedRecentStepUpForTestUser(user.public_id, sessionPublicId, 'provisional_mfa');
    const response = await requestChange(token, freshAddress());
    expect(response.statusCode, response.body).toBe(403);
  });

  it('AC-12: the code reaches the new address; only its hash is stored, holding the new address', async () => {
    const { user, token } = await signedInPerson();
    const newEmail = freshAddress();
    const codePromise = captureNextVerificationCode(newEmail);

    const response = await requestChange(token, newEmail.toUpperCase());
    expect(response.statusCode, response.body).toBe(200);
    const data = (response.json() as EmailChangeRequestedBody).data;
    expect(data).toMatchObject({
      email_change_requested: true,
      new_email: newEmail,
      resend_after_seconds: 60,
    });
    const minutesLeft = (Date.parse(data.expires_at) - Date.now()) / 60_000;
    expect(minutesLeft).toBeGreaterThan(14.9);
    expect(minutesLeft).toBeLessThanOrEqual(15);

    const code = await codePromise;
    expect(code).toMatch(/^\d{6}$/);
    const [stored] = await emailChangeTokens(user.id);
    expect(stored?.email).toBe(newEmail);
    expect(stored?.token_hash).not.toBe(code);
    const [mail] = await mailsTo(newEmail);
    expect(mail?.subject).toBe('Confirm your new email address');
    expect(mail?.html).toContain(code);
    // The old address gets nothing yet, and the address is unchanged.
    expect(await mailsTo(user.email)).toHaveLength(0);
    expect((await userRow(user.id)).email).toBe(user.email);
    expect(await auditRows(user.public_id, 'user.email.change_request')).toHaveLength(1);
  });

  it('AC-13: the right code moves the address, tells the old one and ends every other session and device', async () => {
    const { user, token } = await signedInPerson();
    const other = await generateTestTokenAndSession({ userId: user.public_id });
    const thisBrowser = await app.authDomain.trustedDeviceService.trustDevice({
      owner: user,
      userAgent: 'here',
    });
    const elsewhere = await app.authDomain.trustedDeviceService.trustDevice({
      owner: user,
      userAgent: 'there',
    });
    // An open sign-in code of the person ends with the change.
    await getOperatorDatabase()
      .insert(verification_tokens)
      .values({
        token_type: 'EMAIL_CODE',
        token_hash: createHash('sha256').update(randomUUID()).digest('hex'),
        user_id: user.id,
        email: user.email,
        expires_at: new Date(Date.now() + 600_000),
      });
    const newEmail = freshAddress();
    const codePromise = captureNextVerificationCode(newEmail);
    expect((await requestChange(token, newEmail)).statusCode).toBe(200);
    const code = await codePromise;

    const confirmed = await confirmChange(token, code, {
      cookie: `${COOKIE}=${thisBrowser.token}`,
    });
    expect(confirmed.statusCode, confirmed.body).toBe(200);
    expect((confirmed.json() as { data: unknown }).data).toEqual({
      email: newEmail,
      is_email_verified: true,
    });

    const row = await userRow(user.id);
    expect(row.email).toBe(newEmail);
    expect(row.email_hash).toBe(createHash('sha256').update(newEmail).digest('hex'));
    expect(row.is_email_verified).toBe(true);
    // Every open token of the person ended.
    const openTokens = await getOperatorDatabase()
      .select()
      .from(verification_tokens)
      .where(and(eq(verification_tokens.user_id, user.id), isNull(verification_tokens.used_at)));
    expect(openTokens).toHaveLength(0);
    // The OLD address is told, without naming the new one.
    const [notice] = await mailsTo(user.email);
    expect(notice?.subject).toBe('The email address of your account was changed');
    expect(notice?.html).not.toContain(newEmail);
    // Every other session ended; this one still works and shows the new address.
    const [otherSession] = await getOperatorDatabase()
      .select({ is_revoked: sessions.is_revoked })
      .from(sessions)
      .where(eq(sessions.public_id, other.sessionPublicId));
    expect(otherSession?.is_revoked).toBe(true);
    const otherMe = await injectAuthenticated(app, {
      method: 'GET',
      url: testApiPath('/users/me'),
      token: other.token,
    });
    expect(otherMe.statusCode).toBe(401);
    const me = await injectAuthenticated(app, {
      method: 'GET',
      url: testApiPath('/users/me'),
      token,
    });
    expect(me.statusCode, me.body).toBe(200);
    expect(me.body).toContain(newEmail);
    // This browser's trusted device stays; every other one ends.
    const liveDevices = await getOperatorDatabase()
      .select({ public_id: trusted_devices.public_id })
      .from(trusted_devices)
      .where(and(eq(trusted_devices.user_id, user.id), isNull(trusted_devices.revoked_at)));
    expect(liveDevices.map((device) => device.public_id)).toEqual([thisBrowser.public_id]);
    expect(liveDevices.map((device) => device.public_id)).not.toContain(elsewhere.public_id);
    // Audit: the change at WARNING, the ended devices with reason email_changed; no address.
    const changeRows = await auditRows(user.public_id, 'user.email.change');
    expect(changeRows).toHaveLength(1);
    expect(changeRows[0]?.severity).toBe('WARNING');
    expect(JSON.stringify(changeRows[0]?.metadata)).not.toContain(newEmail);
    const deviceRows = await auditRows(user.public_id, 'auth.trusted_device.revoke');
    expect(deviceRows).toHaveLength(1);
    expect(deviceRows[0]?.metadata).toMatchObject({
      reason: 'email_changed',
      trusted_device_ids: [elsewhere.public_id],
    });
  });

  it('AC-14: a wrong code counts a try; the 5th and 6th answer code_used_up and the right code no longer works', async () => {
    const { user, token } = await signedInPerson();
    const newEmail = freshAddress();
    const codePromise = captureNextVerificationCode(newEmail);
    expect((await requestChange(token, newEmail)).statusCode).toBe(200);
    const code = await codePromise;

    const first = await confirmChange(token, wrongCode(code));
    expect(first.statusCode, first.body).toBe(401);
    expect((first.json() as ErrorBody).error).toMatchObject({
      reason: 'code_wrong',
      tries_left: 4,
    });
    for (let attempt = 2; attempt <= 4; attempt++) {
      const wrong = await confirmChange(token, wrongCode(code));
      expect((wrong.json() as ErrorBody).error.tries_left).toBe(5 - attempt);
    }
    const fifth = await confirmChange(token, wrongCode(code));
    expect(fifth.statusCode).toBe(401);
    expect((fifth.json() as ErrorBody).error.reason).toBe('code_used_up');
    const sixth = await confirmChange(token, code);
    expect(sixth.statusCode).toBe(401);
    expect((sixth.json() as ErrorBody).error.reason).toBe('code_used_up');
    expect((await userRow(user.id)).email).toBe(user.email);
  });

  it('AC-14: an expired change answers code_expired', async () => {
    const { user, token } = await signedInPerson();
    const newEmail = freshAddress();
    const codePromise = captureNextVerificationCode(newEmail);
    expect((await requestChange(token, newEmail)).statusCode).toBe(200);
    const code = await codePromise;
    await getOperatorDatabase()
      .update(verification_tokens)
      .set({ expires_at: new Date(Date.now() - 1_000) })
      .where(eq(verification_tokens.user_id, user.id));

    const response = await confirmChange(token, code);
    expect(response.statusCode).toBe(401);
    expect((response.json() as ErrorBody).error.reason).toBe('code_expired');
    expect((await userRow(user.id)).email).toBe(user.email);
  });

  it('AC-15: cancel ends the pending change (204, audited once); a second cancel is a quiet 204', async () => {
    const { user, token } = await signedInPerson();
    const newEmail = freshAddress();
    const codePromise = captureNextVerificationCode(newEmail);
    expect((await requestChange(token, newEmail)).statusCode).toBe(200);
    const code = await codePromise;

    expect((await cancelChange(token)).statusCode).toBe(204);
    expect((await cancelChange(token)).statusCode).toBe(204);
    expect(await auditRows(user.public_id, 'user.email.change_cancel')).toHaveLength(1);

    const response = await confirmChange(token, code);
    expect(response.statusCode).toBe(401);
    expect((response.json() as ErrorBody).error.reason).toBe('code_wrong');
    expect((await userRow(user.id)).email).toBe(user.email);
  });

  it('a free, a taken, a placeholder and an admin address get the same answer; only the free one gets a code', async () => {
    const taken = await createTestUser({ isEmailVerified: true, email: freshAddress() });
    const placeholder = await createTestUser({ isEmailVerified: false, email: freshAddress() });
    const free = freshAddress();
    const outcomes: { keys: string[]; status: number }[] = [];

    for (const target of [free, taken.email, placeholder.email, adminAddress()]) {
      const { user, token } = await signedInPerson();
      const response = await requestChange(token, target);
      const body = response.json() as EmailChangeRequestedBody;
      outcomes.push({ status: response.statusCode, keys: Object.keys(body.data).sort() });
      expect(body.data.new_email).toBe(target);
      expect(await emailChangeTokens(user.id)).toHaveLength(1);
      if (target !== free) {
        // No code exists that matches: the confirm fails like a wrong code.
        const confirm = await confirmChange(token, '123456');
        expect(confirm.statusCode).toBe(401);
        expect((confirm.json() as ErrorBody).error.reason).toBe('code_wrong');
      }
    }
    expect(new Set(outcomes.map((outcome) => JSON.stringify(outcome))).size).toBe(1);
    expect(outcomes[0]?.status).toBe(200);
    // The taken and the placeholder mailboxes are told the address already has an account.
    for (const address of [taken.email, placeholder.email]) {
      const [mail] = await mailsTo(address);
      expect(mail?.subject).toBe('This email address already has an account');
    }
    // The admin address with no account gets nothing.
    expect(await mailsTo(adminAddress())).toHaveLength(0);
  });

  it('refuses a move away from a global-admin address (403 email_change_not_allowed)', async () => {
    const { token } = await signedInPerson({ email: adminAddress() });
    const response = await requestChange(token, freshAddress());
    expect(response.statusCode, response.body).toBe(403);
    expect((response.json() as ErrorBody).error.reason).toBe('email_change_not_allowed');
  });

  it('409 email_change_address_taken when the address got an account after the request; the change ends', async () => {
    const { user, token } = await signedInPerson();
    const newEmail = freshAddress();
    const codePromise = captureNextVerificationCode(newEmail);
    expect((await requestChange(token, newEmail)).statusCode).toBe(200);
    const code = await codePromise;
    await createTestUser({ email: newEmail });

    const response = await confirmChange(token, code);
    expect(response.statusCode, response.body).toBe(409);
    expect((response.json() as ErrorBody).error.reason).toBe('email_change_address_taken');
    expect((await userRow(user.id)).email).toBe(user.email);
    const again = await confirmChange(token, code);
    expect((again.json() as ErrorBody).error.reason).toBe('code_wrong');
  });

  it('400 email_unchanged for the current address; 429 with its wait for a second ask within 60 s', async () => {
    const { user, token } = await signedInPerson();
    const same = await requestChange(token, user.email);
    expect(same.statusCode).toBe(400);
    expect((same.json() as ErrorBody).error.reason).toBe('email_unchanged');

    const newEmail = freshAddress();
    const codePromise = captureNextVerificationCode(newEmail);
    expect((await requestChange(token, newEmail)).statusCode).toBe(200);
    await codePromise;
    const tooSoon = await requestChange(token, freshAddress());
    expect(tooSoon.statusCode).toBe(429);
    const error = (tooSoon.json() as ErrorBody).error;
    expect(error.reason).toBe('email_change_resend_too_soon');
    expect(error.retry_after_seconds).toBeGreaterThan(0);
    expect(error.retry_after_seconds).toBeLessThanOrEqual(60);
    expect(Number(tooSoon.headers['retry-after'])).toBe(error.retry_after_seconds);
  });

  it('a new ask after the wait replaces the earlier change', async () => {
    const { user, token } = await signedInPerson();
    const firstEmail = freshAddress();
    const firstPromise = captureNextVerificationCode(firstEmail);
    expect((await requestChange(token, firstEmail)).statusCode).toBe(200);
    const firstCode = await firstPromise;
    await getOperatorDatabase()
      .update(verification_tokens)
      .set({ created_at: new Date(Date.now() - 61_000) })
      .where(eq(verification_tokens.user_id, user.id));

    const secondEmail = freshAddress();
    const secondPromise = captureNextVerificationCode(secondEmail);
    expect((await requestChange(token, secondEmail)).statusCode).toBe(200);
    const secondCode = await secondPromise;

    if (firstCode !== secondCode) {
      const stale = await confirmChange(token, firstCode);
      expect((stale.json() as ErrorBody).error.reason).toBe('code_wrong');
    }
    const confirmed = await confirmChange(token, secondCode);
    expect(confirmed.statusCode, confirmed.body).toBe(200);
    expect((await userRow(user.id)).email).toBe(secondEmail);
  });

  /** Lets the person ask again at once: the 60 s wait reads the newest change's `created_at`. */
  async function endResendWait(userId: number) {
    await getOperatorDatabase()
      .update(verification_tokens)
      .set({ created_at: new Date(Date.now() - 61_000) })
      .where(eq(verification_tokens.user_id, userId));
  }

  /** The wrong tries the sign-in's day counter holds for `address` (D-CL1). */
  async function dayCount(address: string): Promise<number> {
    return Number((await redisConnection.get(emailCodeWrongTriesDayKey(address))) ?? 0);
  }

  it('D-CL1: the new address has the sign-in’s per-address send limit — 5 in 15 minutes, counted with send-code', async () => {
    const newEmail = freshAddress();
    for (let ask = 0; ask < 4; ask += 1) {
      const { token } = await signedInPerson();
      expect((await requestChange(token, newEmail)).statusCode).toBe(200);
    }
    // The public sign-in's send-code spends the same address's budget.
    const sent = await injectUnauthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/email/send-code'),
      payload: { email: newEmail },
    });
    expect(sent.statusCode, sent.body).toBe(200);

    const { user, token } = await signedInPerson();
    const refused = await requestChange(token, newEmail.toUpperCase());
    expect(refused.statusCode, refused.body).toBe(429);
    const error = (refused.json() as ErrorBody).error;
    expect(error.code).toBe('rate_limited');
    // The route limit, not the person's own 60 s wait.
    expect(error.reason).toBeUndefined();
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    expect(await emailChangeTokens(user.id)).toHaveLength(0);
    expect(await auditRows(user.public_id, 'user.email.change_request')).toHaveLength(0);
    // Another address is its own budget.
    expect((await requestChange(token, freshAddress())).statusCode).toBe(200);
  });

  it('D-CL1: a wrong confirm counts on the new address’s sign-in day counter, which a new request does not clear; at 20 the confirm answers 429 code_day_limit, as the sign-in', async () => {
    const { user, token } = await signedInPerson();
    const newEmail = freshAddress();
    const firstPromise = captureNextVerificationCode(newEmail);
    expect((await requestChange(token, newEmail)).statusCode).toBe(200);
    const firstCode = await firstPromise;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const wrong = await confirmChange(token, wrongCode(firstCode));
      expect((wrong.json() as ErrorBody).error.reason).toBe('code_wrong');
    }
    expect(await dayCount(newEmail)).toBe(3);

    await endResendWait(user.id);
    const secondPromise = captureNextVerificationCode(newEmail);
    expect((await requestChange(token, newEmail)).statusCode).toBe(200);
    const code = await secondPromise;
    // The new request restores the person's 5 tries, but the day counter stays.
    expect(await dayCount(newEmail)).toBe(3);
    const wrong = await confirmChange(token, wrongCode(code));
    expect((wrong.json() as ErrorBody).error).toMatchObject({
      reason: 'code_wrong',
      tries_left: 4,
    });
    expect(await dayCount(newEmail)).toBe(4);

    // Wrong sign-in codes for that address spend the same counter; bring it to the edge.
    await redisConnection.set(emailCodeWrongTriesDayKey(newEmail), '19', 'EX', 86_400);
    expect((await confirmChange(token, wrongCode(code))).statusCode).toBe(401);
    expect(await dayCount(newEmail)).toBe(20);

    // The 20th wrong try reached the limit: even the right code is refused, as the sign-in is.
    const limited = await confirmChange(token, code);
    expect(limited.statusCode, limited.body).toBe(429);
    const error = (limited.json() as ErrorBody).error;
    expect(error.reason).toBe('code_day_limit');
    expect(error.retry_after_seconds).toBeGreaterThan(0);
    expect(Number(limited.headers['retry-after'])).toBe(error.retry_after_seconds);
    expect((await userRow(user.id)).email).toBe(user.email);
    const signIn = await injectUnauthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/email/login'),
      payload: { email: newEmail, code },
    });
    expect(signIn.statusCode, signIn.body).toBe(429);
    expect((signIn.json() as ErrorBody).error.reason).toBe('code_day_limit');

    // A new request does not lift it.
    await endResendWait(user.id);
    const thirdPromise = captureNextVerificationCode(newEmail);
    expect((await requestChange(token, newEmail)).statusCode).toBe(200);
    const thirdCode = await thirdPromise;
    const stillLimited = await confirmChange(token, thirdCode);
    expect((stillLimited.json() as ErrorBody).error.reason).toBe('code_day_limit');
    expect((await userRow(user.id)).email).toBe(user.email);
  });

  it('D-CL2: when ending the other sessions fails, the address does not move and the same code works on a retry', async () => {
    const { user, token } = await signedInPerson();
    const other = await generateTestTokenAndSession({ userId: user.public_id });
    const elsewhere = await app.authDomain.trustedDeviceService.trustDevice({
      owner: user,
      userAgent: 'there',
    });
    const newEmail = freshAddress();
    const codePromise = captureNextVerificationCode(newEmail);
    expect((await requestChange(token, newEmail)).statusCode).toBe(200);
    const code = await codePromise;

    const revokeSpy = vi
      .spyOn(AuthSessionRepository.prototype, 'revokeAllByUserIdExcept')
      .mockRejectedValueOnce(new Error('simulated database failure'));
    let failed: Awaited<ReturnType<typeof confirmChange>>;
    try {
      failed = await confirmChange(token, code);
    } finally {
      revokeSpy.mockRestore();
    }
    expect(failed.statusCode, failed.body).toBe(500);
    // The whole unit of work rolled back: the address, the code, the other session and device.
    expect((await userRow(user.id)).email).toBe(user.email);
    const [pending] = await emailChangeTokens(user.id);
    expect(pending?.used_at).toBeNull();
    const [otherSession] = await getOperatorDatabase()
      .select({ is_revoked: sessions.is_revoked })
      .from(sessions)
      .where(eq(sessions.public_id, other.sessionPublicId));
    expect(otherSession?.is_revoked).toBe(false);
    const [device] = await getOperatorDatabase()
      .select({ revoked_at: trusted_devices.revoked_at })
      .from(trusted_devices)
      .where(eq(trusted_devices.public_id, elsewhere.public_id));
    expect(device?.revoked_at).toBeNull();
    expect(await auditRows(user.public_id, 'user.email.change')).toHaveLength(0);
    expect(await mailsTo(user.email)).toHaveLength(0);

    const retried = await confirmChange(token, code);
    expect(retried.statusCode, retried.body).toBe(200);
    expect((await userRow(user.id)).email).toBe(newEmail);
    const otherMe = await injectAuthenticated(app, {
      method: 'GET',
      url: testApiPath('/users/me'),
      token: other.token,
    });
    expect(otherMe.statusCode).toBe(401);
    const [deviceAfter] = await getOperatorDatabase()
      .select({ revoked_at: trusted_devices.revoked_at })
      .from(trusted_devices)
      .where(eq(trusted_devices.public_id, elsewhere.public_id));
    expect(deviceAfter?.revoked_at).not.toBeNull();
    expect(await auditRows(user.public_id, 'user.email.change')).toHaveLength(1);
  });

  it('validates the bodies (400) and needs a bearer (401)', async () => {
    const { token } = await signedInPerson();
    for (const payload of [{}, { email: 'not-an-address' }, { email: 'a@example.com', extra: 1 }]) {
      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/auth/me/email-change'),
        token,
        payload,
      });
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
    }
    for (const payload of [{}, { code: '12345' }, { code: 'abcdef' }]) {
      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/auth/me/email-change/confirm'),
        token,
        payload,
      });
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
    }
    const anonymous = await injectUnauthenticated(app, {
      method: 'DELETE',
      url: testApiPath('/auth/me/email-change'),
    });
    expect(anonymous.statusCode).toBe(401);
  });
});

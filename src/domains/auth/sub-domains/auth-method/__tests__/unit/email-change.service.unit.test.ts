import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Redis } from 'ioredis';
import {
  ConflictError,
  ForbiddenError,
  RateLimitedError,
  ServiceUnavailableError,
  UnauthorizedError,
  ValidationError,
} from '@/shared/errors/index.js';

vi.mock('@/shared/config/env.config.js', () => {
  const env = {
    NODE_ENV: 'development',
    LOG_LEVEL: 'silent',
    SECRETS_ENCRYPTION_KEY: 'test-secret-encryption-key-for-verification-code-pepper',
    GLOBAL_ADMIN_EMAILS: 'ops@example.com',
    PERSONAL_ORGANIZATION_ENABLED: false,
    TEST_MODE: true,
    AUTH_EMAIL_CODE_RESEND_COOLDOWN_ENABLED: true,
  };
  return { env, getEnv: () => env };
});

// The service runs each unit of work in withAppDatabaseContext; run the callback directly so the
// unit test exercises the flow without a database.
vi.mock('@/infrastructure/database/contexts/database-context.js', () => ({
  withAppDatabaseContext: vi.fn(({ callback }: { callback: (handle: unknown) => unknown }) =>
    callback({}),
  ),
}));

vi.mock('@/infrastructure/database/transaction.js', () => ({
  withTransaction: vi.fn(({ callback }: { callback: (transaction: unknown) => unknown }) =>
    callback({}),
  ),
}));

vi.mock('@/core/events/event-bus.js', () => ({
  eventBus: {
    emit: vi.fn().mockResolvedValue(undefined),
    emitStrict: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('@/infrastructure/mail/mail.service.js', () => ({
  isMailConfigured: vi.fn(() => true),
}));

vi.mock('@/infrastructure/cache/redis.client.js', () => ({
  redisConnection: {},
}));

vi.mock('@/domains/tenancy/sub-domains/organization/resolve-active-organization.js', () => ({
  ensurePersonalOrganization: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/shared/utils/text/email.util.js', () => ({
  isDisposableEmailBlocked: vi.fn((email: string) => email.endsWith('@mailinator.com')),
}));

vi.mock('@/shared/utils/security/anti-enumeration.util.js', () => ({
  enforceMinimumDuration: vi.fn().mockResolvedValue(undefined),
}));

import { eventBus } from '@/core/events/event-bus.js';
import { isMailConfigured } from '@/infrastructure/mail/mail.service.js';
import { enforceMinimumDuration } from '@/shared/utils/security/anti-enumeration.util.js';
import { withAppDatabaseContext } from '@/infrastructure/database/contexts/database-context.js';
import { EmailChangeService } from '@/domains/auth/sub-domains/auth-method/email-change.service.js';
import { hashVerificationCode } from '@/domains/auth/sub-domains/auth-method/verification-code.js';
import { AUTH_EVENT } from '@/domains/auth/sub-domains/auth-method/events/auth.events.js';
import type { UserService } from '@/domains/user/user.service.js';
import type { VerificationTokenRepository } from '@/domains/auth/sub-domains/auth-method/verification-token/verification-token.repository.js';
import type { UserPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';

const person = {
  id: 7,
  public_id: 'usr_aaaaaaaaaaaaaaaaaaaaa',
  email: 'person@example.com',
  is_email_verified: true,
  deleted_at: null as Date | null,
};

const scope = { userPublicId: person.public_id } as unknown as UserPrincipalDatabaseScope;

const attemptKey = `auth:email_change_attempts:${person.public_id}`;

/** The sign-in's wrong-code day counter of `email` — the key the email-change confirm shares (D-CL1). */
function dayKey(email: string): string {
  return `auth:email_code_wrong_tries_day:${createHash('sha256').update(email).digest('hex')}`;
}

/** This request's bearer token and this browser's trusted-device cookie — both stay (EM8). */
const thisBrowser = {
  currentAccessToken: 'this-access-token',
  keepTrustedDeviceToken: 'this-device',
};

/** Whether the code under test is inside a `withAppDatabaseContext` callback right now. */
let insideUnitOfWork = false;

function buildService() {
  const userService = {
    requireUserRecordByPublicId: vi.fn().mockResolvedValue({ ...person }),
    findByEmail: vi.fn().mockResolvedValue(null),
    updateEmail: vi.fn().mockImplementation(({ email }: { email: string }) => ({
      ...person,
      email,
    })),
    resolveInternalIdByPublicId: vi.fn().mockResolvedValue(person.id),
  };
  const repository = {
    findNewestForUser: vi.fn().mockResolvedValue(null),
    invalidateAllForUser: vi.fn().mockResolvedValue(1),
    invalidateAllByUser: vi.fn().mockResolvedValue(undefined),
    create: vi.fn().mockResolvedValue({}),
    consumeOtpForUser: vi.fn().mockResolvedValue(null),
  };
  let attempts = 0;
  const redis = {
    // The try counters (`incrementWithExpiryOnFirst`): the person's try count, whatever the key.
    eval: vi.fn(async (..._args: unknown[]) => {
      attempts += 1;
      return attempts;
    }),
    // The day counter's read (`assertUnderEmailCodeDayLimit`): no wrong tries today.
    get: vi.fn().mockResolvedValue(null),
    ttl: vi.fn().mockResolvedValue(3_600),
    del: vi.fn().mockResolvedValue(1),
  };
  const sessionCalls: { endedInsideUnitOfWork: boolean[]; purgedInsideUnitOfWork: boolean[] } = {
    endedInsideUnitOfWork: [],
    purgedInsideUnitOfWork: [],
  };
  const authSessionService = {
    endOtherSessionsAndTrustedDevices: vi.fn(async () => {
      sessionCalls.endedInsideUnitOfWork.push(insideUnitOfWork);
      return {
        revoked_session_token_hashes: ['other-session-hash'],
        revoked_trusted_device_ids: ['td_otherbrowser00000000000'],
      };
    }),
    purgeSessionTokenCaches: vi.fn(async () => {
      sessionCalls.purgedInsideUnitOfWork.push(insideUnitOfWork);
    }),
  };
  const service = new EmailChangeService(
    userService as unknown as UserService,
    repository as unknown as VerificationTokenRepository,
    authSessionService,
    redis as unknown as Redis,
  );
  return { service, userService, repository, redis, authSessionService, sessionCalls };
}

/** The keys the try counters counted on, in order. */
function countedKeys(redis: ReturnType<typeof buildService>['redis']): unknown[] {
  return redis.eval.mock.calls.map((call) => call[2]);
}

/** The code event the request emitted, if any. */
function emittedEvents() {
  return vi
    .mocked(eventBus.emitStrict)
    .mock.calls.map((call) => call[0] as { type: string; payload: Record<string, unknown> });
}

beforeEach(() => {
  vi.mocked(eventBus.emitStrict).mockClear();
  vi.mocked(enforceMinimumDuration).mockClear();
  vi.mocked(withAppDatabaseContext).mockClear();
  // Mark the callback's run, so a test can tell what ran inside the unit of work.
  vi.mocked(withAppDatabaseContext).mockImplementation((async ({ callback }) => {
    insideUnitOfWork = true;
    try {
      return await callback({} as never);
    } finally {
      insideUnitOfWork = false;
    }
  }) as typeof withAppDatabaseContext);
  vi.mocked(isMailConfigured).mockReturnValue(true);
});

describe('EmailChangeService.request (route 13, EM2–EM5)', () => {
  it('a free address: ends the earlier change, stores the code hash with the new address for 15 minutes and emails the code there', async () => {
    const { service, repository, redis } = buildService();
    const result = await service.request({
      scope,
      body: { email: '  New.Person@Example.com ' },
      locale: 'es',
    });

    expect(result).toMatchObject({
      email_change_requested: true,
      new_email: 'new.person@example.com',
      resend_after_seconds: 60,
    });
    expect((result.expires_at.getTime() - Date.now()) / 60_000).toBeCloseTo(15, 0);
    expect(repository.invalidateAllForUser).toHaveBeenCalledWith(person.id, 'EMAIL_CHANGE');
    const [tokenType, userId, email, tokenHash, expiresAt] = repository.create.mock.calls[0]!;
    expect([tokenType, userId, email]).toEqual([
      'EMAIL_CHANGE',
      person.id,
      'new.person@example.com',
    ]);
    expect(expiresAt).toEqual(result.expires_at);

    const [event] = emittedEvents();
    expect(event?.type).toBe(AUTH_EVENT.EMAIL_VERIFICATION_CODE_REQUESTED);
    expect(event?.payload).toMatchObject({
      email: 'new.person@example.com',
      purpose: 'email_change',
      expires_in_minutes: 15,
      locale: 'es',
    });
    const code = event?.payload.verification_code as string;
    expect(code).toMatch(/^\d{6}$/);
    expect(tokenHash).toBe(
      hashVerificationCode({ tokenType: 'EMAIL_CHANGE', userId: person.id, code }),
    );
    // A new request restores the confirm's tries but not the new address's day counter (D-CL1);
    // the answer is held to the 300 ms floor.
    expect(redis.del).toHaveBeenCalledWith(attemptKey);
    expect(redis.del.mock.calls.flat()).not.toContain(dayKey('new.person@example.com'));
    expect(enforceMinimumDuration).toHaveBeenCalledOnce();
  });

  it.each([
    ['a verified account', { ...person, id: 99, email: 'taken@example.com' }, 'taken@example.com'],
    [
      'an unverified placeholder',
      { ...person, id: 98, email: 'placeholder@example.com', is_email_verified: false },
      'placeholder@example.com',
    ],
    ['a global-admin address without an account', null, 'ops@example.com'],
  ])(
    'a taken address (%s) runs the same steps and answers the same body — no code (EM3, EM4)',
    async (_label, holder, newEmail) => {
      const free = buildService();
      const freeResult = await free.service.request({ scope, body: { email: 'free@example.com' } });

      const taken = buildService();
      taken.userService.findByEmail.mockResolvedValue(holder);
      vi.mocked(eventBus.emitStrict).mockClear();
      const takenResult = await taken.service.request({ scope, body: { email: newEmail } });

      expect(Object.keys(takenResult).sort()).toEqual(Object.keys(freeResult).sort());
      expect(takenResult).toMatchObject({
        email_change_requested: true,
        new_email: newEmail,
        resend_after_seconds: 60,
      });
      // The same writes: the earlier change ends and one token holds the new address.
      expect(taken.repository.invalidateAllForUser).toHaveBeenCalledWith(person.id, 'EMAIL_CHANGE');
      const [tokenType, , email, tokenHash] = taken.repository.create.mock.calls[0]!;
      expect([tokenType, email]).toEqual(['EMAIL_CHANGE', newEmail]);
      expect(tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(enforceMinimumDuration).toHaveBeenCalledTimes(2);

      const events = emittedEvents();
      expect(
        events.some((event) => event.type === AUTH_EVENT.EMAIL_VERIFICATION_CODE_REQUESTED),
      ).toBe(false);
      const takenMails = events.filter(
        (event) => event.type === AUTH_EVENT.EMAIL_CHANGE_ADDRESS_TAKEN,
      );
      // The "already has an account" mail only when an account is there.
      expect(takenMails).toHaveLength(holder === null ? 0 : 1);
      if (holder !== null) expect(takenMails[0]?.payload).toMatchObject({ email: newEmail });
    },
  );

  it('the token of a taken address matches no six-digit code', async () => {
    const { service, userService, repository } = buildService();
    userService.findByEmail.mockResolvedValue({ ...person, id: 99, email: 'taken@example.com' });
    await service.request({ scope, body: { email: 'taken@example.com' } });
    const [, , , tokenHash] = repository.create.mock.calls[0]!;
    for (const code of ['000000', '123456', '999999']) {
      expect(tokenHash).not.toBe(
        hashVerificationCode({ tokenType: 'EMAIL_CHANGE', userId: person.id, code }),
      );
    }
  });

  it('503 for a global-admin address without an account when mail is off — like a free one', async () => {
    const { service } = buildService();
    vi.mocked(isMailConfigured).mockReturnValue(false);
    await expect(
      service.request({ scope, body: { email: 'ops@example.com' } }),
    ).rejects.toBeInstanceOf(ServiceUnavailableError);
  });

  it('400 email_unchanged for the current address, whatever its case', async () => {
    const { service, repository } = buildService();
    const error = await service
      .request({ scope, body: { email: 'PERSON@example.com' } })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ValidationError);
    expect(error).toMatchObject({ reason: 'email_unchanged' });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('400 disposable_email for a disposable domain', async () => {
    const { service, repository } = buildService();
    await expect(
      service.request({ scope, body: { email: 'someone@mailinator.com' } }),
    ).rejects.toMatchObject({ reason: 'disposable_email' });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('403 email_change_not_allowed when the current address is a global-admin one', async () => {
    const { service, userService, repository } = buildService();
    userService.requireUserRecordByPublicId.mockResolvedValue({
      ...person,
      email: 'ops@example.com',
    });
    const error = await service
      .request({ scope, body: { email: 'elsewhere@example.com' } })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error).toMatchObject({ reason: 'email_change_not_allowed' });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('429 email_change_resend_too_soon within 60 s of the last request — before any address lookup', async () => {
    const { service, userService, repository } = buildService();
    repository.findNewestForUser.mockResolvedValue({
      created_at: new Date(Date.now() - 20_000),
      expires_at: new Date(Date.now() + 60_000),
      used_at: null,
    });
    const error = await service
      .request({ scope, body: { email: 'new@example.com' } })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RateLimitedError);
    expect(error).toMatchObject({ reason: 'email_change_resend_too_soon' });
    const seconds = (error as RateLimitedError).fields?.retry_after_seconds;
    expect(seconds).toBeGreaterThanOrEqual(39);
    expect(seconds).toBeLessThanOrEqual(40);
    expect(userService.findByEmail).not.toHaveBeenCalled();
    expect(repository.create).not.toHaveBeenCalled();
  });
});

describe('EmailChangeService.confirm (route 14, EM6–EM7)', () => {
  const pending = { user_id: person.id, email: 'new@example.com' };

  it('the right code moves the address, ends every open token and clears the try and day counters', async () => {
    const { service, userService, repository, redis } = buildService();
    repository.consumeOtpForUser.mockResolvedValue(pending);

    const result = await service.confirm({ scope, body: { code: '123456' }, ...thisBrowser });

    expect(result).toEqual({
      email: 'new@example.com',
      is_email_verified: true,
      previous_email: person.email,
      revoked_trusted_device_ids: ['td_otherbrowser00000000000'],
    });
    expect(repository.consumeOtpForUser).toHaveBeenCalledWith(
      person.id,
      'EMAIL_CHANGE',
      hashVerificationCode({ tokenType: 'EMAIL_CHANGE', userId: person.id, code: '123456' }),
    );
    expect(userService.updateEmail).toHaveBeenCalledWith({
      public_id: person.public_id,
      email: 'new@example.com',
    });
    expect(repository.invalidateAllByUser).toHaveBeenCalledWith(person.id);
    // Cleared on success, as a sign-in success clears its own (D-CL1).
    expect(redis.del).toHaveBeenCalledWith(attemptKey, dayKey('new@example.com'));
  });

  it('ends every other session and trusted device INSIDE the unit of work; the cache purge follows the commit (D-CL2)', async () => {
    const { service, repository, authSessionService, sessionCalls } = buildService();
    repository.consumeOtpForUser.mockResolvedValue(pending);

    await service.confirm({ scope, body: { code: '123456' }, ...thisBrowser });

    expect(authSessionService.endOtherSessionsAndTrustedDevices).toHaveBeenCalledWith({
      owner: { id: person.id, public_id: person.public_id },
      currentAccessToken: 'this-access-token',
      keepTrustedDeviceToken: 'this-device',
    });
    expect(sessionCalls.endedInsideUnitOfWork).toEqual([true]);
    expect(authSessionService.purgeSessionTokenCaches).toHaveBeenCalledWith(['other-session-hash']);
    expect(sessionCalls.purgedInsideUnitOfWork).toEqual([false]);
    expect(withAppDatabaseContext).toHaveBeenCalledOnce();
  });

  it('a failure ending the sessions fails the confirm from inside the unit of work: no purge, the tries stay', async () => {
    const { service, repository, authSessionService, redis } = buildService();
    repository.consumeOtpForUser.mockResolvedValue(pending);
    authSessionService.endOtherSessionsAndTrustedDevices.mockRejectedValueOnce(
      new Error('database unavailable'),
    );

    await expect(
      service.confirm({ scope, body: { code: '123456' }, ...thisBrowser }),
    ).rejects.toThrow('database unavailable');
    expect(authSessionService.purgeSessionTokenCaches).not.toHaveBeenCalled();
    expect(redis.del).not.toHaveBeenCalled();
  });

  it("a wrong try against a pending change also counts on the new address's sign-in day counter (D-CL1)", async () => {
    const { service, repository, redis } = buildService();
    repository.findNewestForUser.mockResolvedValue({
      email: 'new@example.com',
      created_at: new Date(),
      expires_at: new Date(Date.now() + 600_000),
      used_at: null,
    });

    await expect(
      service.confirm({ scope, body: { code: '000000' }, ...thisBrowser }),
    ).rejects.toMatchObject({ reason: 'code_wrong' });
    expect(countedKeys(redis)).toEqual([attemptKey, dayKey('new@example.com')]);
    expect(redis.get).toHaveBeenCalledWith(dayKey('new@example.com'));
  });

  it('nothing pending, or a used or expired change, counts on no day counter', async () => {
    for (const newest of [
      null,
      {
        email: 'new@example.com',
        created_at: new Date(),
        expires_at: new Date(Date.now() + 600_000),
        used_at: new Date(),
      },
      {
        email: 'new@example.com',
        created_at: new Date(),
        expires_at: new Date(Date.now() - 1_000),
        used_at: null,
      },
    ]) {
      const { service, repository, redis } = buildService();
      repository.findNewestForUser.mockResolvedValue(newest);
      await expect(
        service.confirm({ scope, body: { code: '000000' }, ...thisBrowser }),
      ).rejects.toBeInstanceOf(UnauthorizedError);
      expect(countedKeys(redis)).toEqual([attemptKey]);
    }
  });

  it('at 20 wrong tries a day on the pending address: 429 code_day_limit with the wait, as the sign-in — before the try is counted, even with the right code', async () => {
    const { service, repository, userService, redis } = buildService();
    repository.findNewestForUser.mockResolvedValue({
      email: 'new@example.com',
      created_at: new Date(),
      expires_at: new Date(Date.now() + 600_000),
      used_at: null,
    });
    repository.consumeOtpForUser.mockResolvedValue(pending);
    redis.get.mockResolvedValue('20');
    redis.ttl.mockResolvedValue(3_600);

    const error = await service
      .confirm({ scope, body: { code: '123456' }, ...thisBrowser })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RateLimitedError);
    expect(error).toMatchObject({
      statusCode: 429,
      reason: 'code_day_limit',
      retryAfterSeconds: 3_600,
      fields: { retry_after_seconds: 3_600 },
    });
    expect(redis.eval).not.toHaveBeenCalled();
    expect(repository.consumeOtpForUser).not.toHaveBeenCalled();
    expect(userService.updateEmail).not.toHaveBeenCalled();
  });

  it('a wrong code (or nothing pending) is 401 code_wrong with the tries left', async () => {
    const { service, repository, userService } = buildService();
    const error = await service
      .confirm({ scope, body: { code: '000000' }, ...thisBrowser })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(UnauthorizedError);
    expect(error).toMatchObject({ reason: 'code_wrong' });
    expect((error as UnauthorizedError).fields?.tries_left).toBe(4);
    expect(repository.findNewestForUser).toHaveBeenCalledWith(person.id, 'EMAIL_CHANGE');
    expect(userService.updateEmail).not.toHaveBeenCalled();
  });

  it('401 code_expired when the pending change is unused and past its 15 minutes', async () => {
    const { service, repository } = buildService();
    repository.findNewestForUser.mockResolvedValue({
      email: 'new@example.com',
      created_at: new Date(Date.now() - 20 * 60_000),
      expires_at: new Date(Date.now() - 5 * 60_000),
      used_at: null,
    });
    await expect(
      service.confirm({ scope, body: { code: '000000' }, ...thisBrowser }),
    ).rejects.toMatchObject({
      reason: 'code_expired',
    });
  });

  it('the 5th wrong try is code_used_up, and the 6th is refused before the code is checked', async () => {
    const { service, repository } = buildService();
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await expect(
        service.confirm({ scope, body: { code: '000000' }, ...thisBrowser }),
      ).rejects.toMatchObject({
        reason: 'code_wrong',
      });
    }
    await expect(
      service.confirm({ scope, body: { code: '000000' }, ...thisBrowser }),
    ).rejects.toMatchObject({
      reason: 'code_used_up',
    });
    repository.consumeOtpForUser.mockClear();
    repository.consumeOtpForUser.mockResolvedValue(pending);
    await expect(
      service.confirm({ scope, body: { code: '123456' }, ...thisBrowser }),
    ).rejects.toMatchObject({
      reason: 'code_used_up',
    });
    expect(repository.consumeOtpForUser).not.toHaveBeenCalled();
  });

  it('409 email_change_address_taken when the address got an account since — the change ends, nothing moves', async () => {
    const { service, userService, repository } = buildService();
    repository.consumeOtpForUser.mockResolvedValue(pending);
    userService.findByEmail.mockResolvedValue({ ...person, id: 99, email: pending.email });

    const error = await service
      .confirm({ scope, body: { code: '123456' }, ...thisBrowser })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConflictError);
    expect(error).toMatchObject({ reason: 'email_change_address_taken' });
    expect(repository.invalidateAllForUser).toHaveBeenCalledWith(person.id, 'EMAIL_CHANGE');
    expect(userService.updateEmail).not.toHaveBeenCalled();
  });

  it('a same-instant race on the unique email index answers the same 409 and ends the change', async () => {
    const { service, userService, repository } = buildService();
    repository.consumeOtpForUser.mockResolvedValue(pending);
    userService.updateEmail.mockRejectedValue(
      Object.assign(new Error('duplicate key value'), { code: '23505' }),
    );

    await expect(
      service.confirm({ scope, body: { code: '123456' }, ...thisBrowser }),
    ).rejects.toMatchObject({
      reason: 'email_change_address_taken',
    });
    // The failed unit of work rolled back; a second one ends the change.
    expect(withAppDatabaseContext).toHaveBeenCalledTimes(2);
    expect(repository.invalidateAllForUser).toHaveBeenCalledWith(person.id, 'EMAIL_CHANGE');
  });

  it('403 email_change_not_allowed when the current or the new address is a global-admin one', async () => {
    const fromAdmin = buildService();
    fromAdmin.userService.requireUserRecordByPublicId.mockResolvedValue({
      ...person,
      email: 'ops@example.com',
    });
    await expect(
      fromAdmin.service.confirm({ scope, body: { code: '123456' }, ...thisBrowser }),
    ).rejects.toMatchObject({ reason: 'email_change_not_allowed' });
    expect(fromAdmin.redis.eval).not.toHaveBeenCalled();

    const toAdmin = buildService();
    toAdmin.repository.consumeOtpForUser.mockResolvedValue({
      ...pending,
      email: 'ops@example.com',
    });
    await expect(
      toAdmin.service.confirm({ scope, body: { code: '123456' }, ...thisBrowser }),
    ).rejects.toMatchObject({ reason: 'email_change_not_allowed' });
    expect(toAdmin.userService.updateEmail).not.toHaveBeenCalled();
  });

  it('400 for a code that is not six digits', async () => {
    const { service, redis } = buildService();
    await expect(
      service.confirm({ scope, body: { code: '12ab' }, ...thisBrowser }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(redis.eval).not.toHaveBeenCalled();
  });
});

describe('EmailChangeService.cancel (route 15, EM9)', () => {
  it('ends the pending change and clears the tries', async () => {
    const { service, repository, redis } = buildService();
    await expect(service.cancel({ scope })).resolves.toEqual({ ended: true });
    expect(repository.invalidateAllForUser).toHaveBeenCalledWith(person.id, 'EMAIL_CHANGE');
    expect(redis.del).toHaveBeenCalledWith(attemptKey);
  });

  it('nothing pending is not an error — it answers that nothing ended', async () => {
    const { service, repository } = buildService();
    repository.invalidateAllForUser.mockResolvedValue(0);
    await expect(service.cancel({ scope })).resolves.toEqual({ ended: false });
  });
});

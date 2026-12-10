import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Redis } from 'ioredis';
import { ForbiddenError } from '@/shared/errors/index.js';
import { STEP_UP_FACTORS, type StepUpFactor } from '@/shared/utils/auth/recent-step-up.util.js';
import { PROVISIONAL_FACTOR_PERIOD_SECONDS } from '@/shared/constants/security.constants.js';
import {
  isProvisionalFactor,
  provisionalFieldsForEnrollment,
} from '@/domains/auth/shared/provisional-factor.util.js';

/**
 * change-sign-in D-F1, K2: one settle rule for both second factors. A factor added under an
 * `email_code`, `provisional_mfa` or `provisional_passkey` window — or with no readable window —
 * is not settled for 72 hours and never on the session that added it; one added under `mfa` or
 * `passkey` is settled at once.
 */
describe('provisional-factor util', () => {
  const NOW = new Date('2026-12-09T12:00:00.000Z');
  let store: Map<string, string>;
  const redis = {
    get: vi.fn(async (key: string) => store.get(key) ?? null),
  } as unknown as Redis;

  beforeEach(() => {
    store = new Map();
    vi.clearAllMocks();
  });

  describe('provisionalFieldsForEnrollment', () => {
    const SETTLED_UNDER: readonly StepUpFactor[] = ['mfa', 'passkey'];
    const PROVISIONAL_UNDER: readonly StepUpFactor[] = [
      'email_code',
      'provisional_mfa',
      'provisional_passkey',
    ];

    it('classifies every step-up factor (a new factor must be placed on purpose)', () => {
      expect([...SETTLED_UNDER, ...PROVISIONAL_UNDER].sort()).toEqual([...STEP_UP_FACTORS].sort());
    });

    it.each(SETTLED_UNDER)(
      'a factor added under a %s window is settled at once',
      async (factor) => {
        store.set('step-up:usr_owner:ses_current', factor);
        await expect(
          provisionalFieldsForEnrollment({
            redis,
            userPublicId: 'usr_owner',
            sessionPublicId: 'ses_current',
            now: NOW,
          }),
        ).resolves.toEqual({});
      },
    );

    it.each(PROVISIONAL_UNDER)(
      'a factor added under a %s window is not settled for 72 hours, bound to its session',
      async (factor) => {
        store.set('step-up:usr_owner:ses_current', factor);
        await expect(
          provisionalFieldsForEnrollment({
            redis,
            userPublicId: 'usr_owner',
            sessionPublicId: 'ses_current',
            now: NOW,
          }),
        ).resolves.toEqual({
          provisional_until: new Date(NOW.getTime() + PROVISIONAL_FACTOR_PERIOD_SECONDS * 1000),
          enrolled_on_session_public_id: 'ses_current',
        });
      },
    );

    it('fails closed: no readable window marks the factor not settled', async () => {
      const fields = await provisionalFieldsForEnrollment({
        redis,
        userPublicId: 'usr_owner',
        sessionPublicId: 'ses_current',
        now: NOW,
      });
      expect(fields.enrolled_on_session_public_id).toBe('ses_current');
      expect(fields.provisional_until?.getTime()).toBe(
        NOW.getTime() + PROVISIONAL_FACTOR_PERIOD_SECONDS * 1000,
      );
    });

    it('fails closed on a stored value that is not a known factor', async () => {
      store.set('step-up:usr_owner:ses_current', 'password');
      const fields = await provisionalFieldsForEnrollment({
        redis,
        userPublicId: 'usr_owner',
        sessionPublicId: 'ses_current',
        now: NOW,
      });
      expect(fields.enrolled_on_session_public_id).toBe('ses_current');
    });

    it('refuses without a session id (the marks bind the factor to its session)', async () => {
      await expect(
        provisionalFieldsForEnrollment({
          redis,
          userPublicId: 'usr_owner',
          sessionPublicId: undefined,
        }),
      ).rejects.toBeInstanceOf(ForbiddenError);
      expect(redis.get).not.toHaveBeenCalled();
    });
  });

  describe('isProvisionalFactor', () => {
    const LATER = new Date(NOW.getTime() + 60_000);
    const EARLIER = new Date(NOW.getTime() - 60_000);

    it('a factor without marks is settled', () => {
      expect(
        isProvisionalFactor({
          factor: { provisional_until: null, enrolled_on_session_public_id: null },
          sessionPublicId: 'ses_current',
          now: NOW,
        }),
      ).toBe(false);
    });

    it('is provisional on every session until provisional_until', () => {
      expect(
        isProvisionalFactor({
          factor: { provisional_until: LATER, enrolled_on_session_public_id: 'ses_adder' },
          sessionPublicId: 'ses_other',
          now: NOW,
        }),
      ).toBe(true);
    });

    it('after provisional_until, stays provisional only on the session that added it', () => {
      const factor = { provisional_until: EARLIER, enrolled_on_session_public_id: 'ses_adder' };
      expect(isProvisionalFactor({ factor, sessionPublicId: 'ses_adder', now: NOW })).toBe(true);
      expect(isProvisionalFactor({ factor, sessionPublicId: 'ses_other', now: NOW })).toBe(false);
    });

    it('fails closed on an unknown session', () => {
      expect(
        isProvisionalFactor({
          factor: { provisional_until: EARLIER, enrolled_on_session_public_id: 'ses_adder' },
          sessionPublicId: undefined,
          now: NOW,
        }),
      ).toBe(true);
    });
  });
});

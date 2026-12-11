import type { Redis } from 'ioredis';
import { ForbiddenError } from '@/shared/errors/index.js';
import {
  findRecentStepUpFactor,
  type StepUpFactor,
} from '@/shared/utils/auth/recent-step-up.util.js';
import { PROVISIONAL_FACTOR_PERIOD_SECONDS } from '@/shared/constants/security.constants.js';
import { MILLISECONDS_PER_SECOND } from '@/shared/constants/ttl.constants.js';

/**
 * The step-up windows under which a newly added second factor (authenticator app or passkey) is
 * NOT settled (change-sign-in D-F1, K2): an email code, or a factor that is not settled itself.
 *
 * @remarks
 * - **Notes:** a factor added under `mfa` or `passkey` (a settled factor) is settled at once; a
 *   session with no readable window is not settled either — {@link provisionalFieldsForEnrollment}
 *   fails closed there.
 */
export const PROVISIONAL_ENROLLMENT_WINDOW_FACTORS: readonly StepUpFactor[] = [
  'email_code',
  'provisional_mfa',
  'provisional_passkey',
];

/** The two "not settled" marks a second factor carries (both `null` = settled). */
export type ProvisionalFactorMarks = {
  provisional_until: Date | null;
  enrolled_on_session_public_id: string | null;
};

/** The marks to store on a second factor added now: both set (not settled) or neither (settled). */
export type ProvisionalEnrollmentFields = {
  provisional_until?: Date;
  enrolled_on_session_public_id?: string;
};

/**
 * Whether a second factor is still provisional for a step-up on `sessionPublicId` (A-1, K2): it was
 * added under a not-settling window and its `provisional_until` has not passed, or this is the
 * session that added it.
 *
 * @remarks
 * - **Algorithm:** no `provisional_until` → settled; a future `provisional_until` → provisional; a
 *   past one → provisional only on the session that added it (or when the session is unknown).
 * - **Failure modes:** none — pure; fails closed (provisional) on an unknown session.
 * - **Side effects:** none.
 * - **Notes:** one rule for authenticator apps and passkeys. `enrolled_on_session_public_id` is a
 *   plain value: once retention deletes that session it never matches again.
 */
export function isProvisionalFactor({
  factor,
  sessionPublicId,
  now = new Date(),
}: {
  factor: ProvisionalFactorMarks;
  sessionPublicId: string | undefined;
  now?: Date;
}): boolean {
  if (factor.provisional_until === null) return false;
  if (factor.provisional_until > now) return true;
  return sessionPublicId === undefined || factor.enrolled_on_session_public_id === sessionPublicId;
}

/**
 * The "not settled" marks for a second factor added now on `sessionPublicId` (A-1, D-F1, K2).
 *
 * @remarks
 * - **Algorithm:** reads the session's step-up window; under `mfa` or `passkey` returns `{}`
 *   (settled at once); under `email_code`, `provisional_mfa`, `provisional_passkey` — or with no
 *   readable window (fail closed) — returns `provisional_until` = now +
 *   `PROVISIONAL_FACTOR_PERIOD_SECONDS` (72 hours) and `enrolled_on_session_public_id` = this session.
 * - **Failure modes:** `ForbiddenError('errors:recentStepUpRequired')` without a session id — the
 *   marks bind the factor to its session, and the enrollment routes' step-up gate already refuses a
 *   token without one.
 * - **Side effects:** one Redis read (the step-up sentinel).
 * - **Notes:** shared by the passkey registration and (from change-sign-in R5) the authenticator-app
 *   enrollment, so both factors follow one rule.
 */
export async function provisionalFieldsForEnrollment({
  redis,
  userPublicId,
  sessionPublicId,
  now = new Date(),
}: {
  redis: Redis;
  userPublicId: string;
  sessionPublicId: string | undefined;
  now?: Date;
}): Promise<ProvisionalEnrollmentFields> {
  if (!sessionPublicId) {
    throw new ForbiddenError('errors:recentStepUpRequired');
  }
  const stepUpFactor = await findRecentStepUpFactor({ redis, userPublicId, sessionPublicId });
  if (stepUpFactor !== undefined && !PROVISIONAL_ENROLLMENT_WINDOW_FACTORS.includes(stepUpFactor)) {
    return {};
  }
  return {
    provisional_until: new Date(
      now.getTime() + PROVISIONAL_FACTOR_PERIOD_SECONDS * MILLISECONDS_PER_SECOND,
    ),
    enrolled_on_session_public_id: sessionPublicId,
  };
}

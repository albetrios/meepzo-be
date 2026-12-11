import { ConflictError } from '@/shared/errors/index.js';
import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type { SubscriptionRepository } from './subscription.repository.js';
import type { TrialAccountRepository } from './trial-account.repository.js';

/**
 * `409 trial_used_by_account` — an account picked during a trial already had one elsewhere (MC7, BL7).
 *
 * @remarks
 * Thrown through the trial port inside the pick's unit, so nothing of the pick is kept; detail
 * `errors:trialUsedByAccount`.
 */
export function trialUsedByAccountError(): ConflictError {
  return new ConflictError('errors:trialUsedByAccount').withReason('trial_used_by_account');
}

/**
 * The trial port billing implements for the app's pick (sub-domain 1, `ChannelConnectionTrialPort`,
 * feat-instagram-dm-sending routes-final § 8.10): an Instagram account trials once, ever, in any
 * organization — over `billing.trial_accounts`. No new trial starts (change-flowdm-no-limits SB5,
 * D6): route 102 no longer checks or records a trial, so the port only serves a trial started before
 * release 1 until it ends (at most 7 days); release 2 removes it with the table (D17).
 *
 * @remarks
 * - **Algorithm:** the "had a trial" check reads, across organizations, the `SECURITY DEFINER`
 *   resolver of `billing.trial_accounts`; the write inserts one row per account in the caller's unit
 *   of work against the organization's `TRIALING` subscription, and the unique `instagram_user_id` is
 *   the final guard (a lost race writes fewer rows → `409`).
 * - **Failure modes:** `409 trial_used_by_account` (the pick); a query failure propagates. A thrown
 *   `409` rolls the caller's unit back, so nothing is kept.
 * - **Side effects:** inserts `billing.trial_accounts` rows; reads only otherwise.
 * - **Notes:** every method runs inside the caller's organization database context (the pick's
 *   commit) — none opens its own.
 */
export class SubscriptionTrialService {
  constructor(
    private readonly trialAccountRepository: TrialAccountRepository,
    private readonly subscriptionRepository: SubscriptionRepository,
  ) {}

  /** Trial port (MC7): `409 trial_used_by_account` when one of these provider ids already had a trial. */
  async assertAccountsMayTrial({
    providerAccountIds,
  }: {
    providerAccountIds: readonly string[];
  }): Promise<void> {
    const trialled =
      await this.trialAccountRepository.findTrialledInstagramUserIds(providerAccountIds);
    if (trialled.length > 0) throw trialUsedByAccountError();
  }

  /**
   * Trial port (MC7): records the picked accounts' trial rows in the pick's unit, against the
   * organization's trialing subscription. No trialing subscription (the trial ended meanwhile, or
   * the organization never had one) → no row. A row another organization wrote meanwhile →
   * `409 trial_used_by_account`.
   */
  async recordTrialAccounts({
    organizationId,
    providerAccountIds,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    providerAccountIds: readonly string[];
  }): Promise<void> {
    const subscription = await this.subscriptionRepository.findActiveByOrganization(organizationId);
    if (subscription?.status !== 'TRIALING') return;
    const written = await this.trialAccountRepository.insertMany({
      organizationId,
      planId: subscription.plan_id,
      subscriptionId: subscription.id,
      instagramUserIds: providerAccountIds,
    });
    if (written < providerAccountIds.length) throw trialUsedByAccountError();
  }
}

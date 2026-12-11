import { PLAN_ACCESS_STATE } from '@/domains/billing/sub-domains/subscription/subscription.constants.js';
import {
  CHANNEL_ACCOUNT_PLAN_STOP_REASON,
  type ChannelAccountPlanStopReason,
} from './channel-account.constants.js';
import type { EntitlementSnapshot } from '@/domains/billing/sub-domains/entitlement/entitlement.types.js';
import {
  type ChannelAccountEntitlementService,
  readEntitlementSnapshot,
} from './channel-account-entitlement.util.js';
import type {
  ChannelAccountPlanStopPort,
  ChannelAccountPortScope,
} from './channel-account.types.js';

/**
 * The organization-wide plan stop every live account takes (routes-final § 1B CA3, CA9,
 * `ChannelAccountPlanStopPort`): `plan_ended` while the organization's plan entitlement is
 * `read_only` (sub-domain 8 BL3 — a lapsed or cancelled paid plan; ROUTE row R24), else none.
 *
 * @remarks
 * - **Algorithm:** the organization's entitlement snapshot — the caller's, else one resolve through
 *   the entitlement module (change-plan-gates AP5, P24) in the caller's unit (a surrounding unit of
 *   the same organization lends its transaction); its state `read_only` → `plan_ended`; otherwise
 *   `null`, so the stop reads the plan once.
 * - **Failure modes:** a read failure propagates into the caller's unit.
 * - **Side effects:** none.
 * - **Notes:** neither the month's DM count nor the account count stops an account any more
 *   (change-flowdm-no-limits CA1, CA3) — no `plan_limit` is answered and no account is held as
 *   `plan_downgrade`.
 */
export class ChannelAccountPlanStopService implements ChannelAccountPlanStopPort {
  constructor(private readonly entitlementService: ChannelAccountEntitlementService) {}

  /** The organization's plan stop now: `plan_ended`, else `null`. */
  async readOrganizationPlanStop(
    options: ChannelAccountPortScope & { entitlement?: EntitlementSnapshot | undefined },
  ): Promise<Exclude<ChannelAccountPlanStopReason, 'plan_downgrade'> | null> {
    const entitlement = await readEntitlementSnapshot({
      entitlementService: this.entitlementService,
      scope: options.scope,
      entitlement: options.entitlement,
    });
    if (entitlement.state === PLAN_ACCESS_STATE.READ_ONLY) {
      return CHANNEL_ACCOUNT_PLAN_STOP_REASON.PLAN_ENDED;
    }
    return null;
  }
}

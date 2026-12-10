import { ForbiddenError } from '@/shared/errors/index.js';
import type { EntitlementSwitchKey } from './entitlement.constants.js';

/**
 * The plan refusal reasons (change-plan-gates EN5): one error body each, statuses as built — the
 * two left once the limit refusals went (change-flowdm-no-limits EN6).
 */
export type PlanRefusalReason = 'organization_read_only' | 'plan_lacks_feature';

/**
 * What {@link buildPlanRefusal} needs for each reason (EN5): the read-only refusal its grace end, a
 * feature refusal the switch it reads.
 */
export type PlanRefusalInput =
  | { reason: 'organization_read_only'; graceEndsAt: Date | null }
  | { reason: 'plan_lacks_feature'; feature: EntitlementSwitchKey };

/**
 * Builds the one plan refusal for a reason (change-plan-gates EN5, P6, P7) — the only producer of
 * plan refusals, each body exactly as the code answers it today.
 *
 * @remarks
 * - **Algorithm:** one case per reason:
 *   - `organization_read_only` → `403` `errors:organizationReadOnly` + `grace_ends_at` (ISO 8601 or
 *     `null`), `upgrade_required: true` (the one read-only plan guard, `createPlanReadOnlyGuard`);
 *   - `plan_lacks_feature` → `403` `errors:planLacksFeature` + `feature`, `upgrade_required: true`
 *     (as the channel account's feature check and the automation's PRO-part check).
 *   No limit refuses any more (change-flowdm-no-limits EN6): `message_month_limit_reached` (and its
 *   `resets_on`) left with the DM month limit, `plan_account_limit` (and its `plan_room`) with the
 *   account cap, `seat_limit_reached` (and its `limit`, `used`) with the seat limit.
 * - **Failure modes:** none — it builds the error; the caller throws it.
 * - **Side effects:** none — pure.
 * - **Notes:** no plan id anywhere (P7): the client picks the plan from `GET /billing/plans` by
 *   `feature`. Every field is one of the shared error fields (`APP_ERROR_FIELD_KINDS`).
 */
export function buildPlanRefusal(input: PlanRefusalInput): ForbiddenError {
  switch (input.reason) {
    case 'organization_read_only':
      return new ForbiddenError('errors:organizationReadOnly').withReason(input.reason).withFields({
        grace_ends_at: input.graceEndsAt?.toISOString() ?? null,
        upgrade_required: true,
      });
    case 'plan_lacks_feature':
      return new ForbiddenError('errors:planLacksFeature')
        .withReason(input.reason)
        .withFields({ feature: input.feature, upgrade_required: true });
  }
}

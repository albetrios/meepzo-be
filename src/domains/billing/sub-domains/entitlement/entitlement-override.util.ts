import { z } from 'zod';
import { PLAN_SWITCH_KEYS } from '@/domains/billing/sub-domains/plan/plan.constants.js';
import {
  type PlanFeatures,
  planFeaturesSchema,
} from '@/domains/billing/sub-domains/plan/plan.types.js';
import { PLAN_STATE_CHANGE } from '@/domains/billing/sub-domains/subscription/events/subscription.events.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  ENTITLEMENT_OVERRIDE_KEYS,
  ENTITLEMENT_OVERRIDE_RETIRED_KEYS,
  type EntitlementOverrideKey,
} from './entitlement.constants.js';

/**
 * An override as the plan entitlement reads it — key, value and expiry (P270). Every key is a plan
 * switch, so the value is a boolean (change-flowdm-no-limits EN5).
 */
export interface EntitlementOverrideEntry {
  key: EntitlementOverrideKey;
  value: boolean;
  /** `null` = no end. */
  expiresAt: Date | null;
}

/** The key schema every override passes (`ENTITLEMENT_OVERRIDE_KEYS`). */
export const entitlementOverrideKeySchema = z.enum(ENTITLEMENT_OVERRIDE_KEYS);

/** Whether an override is in force at `now`: no end, or an end still ahead. */
export function isEntitlementOverrideActive({
  override,
  now,
}: {
  override: { expiresAt: Date | null };
  now: Date;
}): boolean {
  return override.expiresAt === null || override.expiresAt.getTime() > now.getTime();
}

/**
 * Reads the stored overrides of the plan entitlement's one query (P270) into typed entries.
 *
 * @remarks
 * - **Algorithm:** each row's key and value are parsed strictly — the key one of the settable keys,
 *   the value a boolean (every key is a switch, change-flowdm-no-limits EN5); a row whose key is
 *   retired (`ENTITLEMENT_OVERRIDE_RETIRED_KEYS`, a limit the registry no longer holds) is skipped.
 * - **Failure modes:** strict like the plan features (BL12): an unknown key or a value of the wrong
 *   type throws — a stored row the database checks let through but the merge cannot type is a loud
 *   error, never a silent skip. A retired key is the one exception (change-flowdm-no-limits EN4):
 *   the release migration soft-deletes those rows, but the old code can still write one during the
 *   rollout, and throwing would break that organization's every plan read.
 * - **Side effects:** a skipped retired row is logged as a warning (key only, no value).
 */
export function parseEntitlementOverrides(
  rows: ReadonlyArray<{ key: unknown; value: unknown; expires_at: unknown }>,
): EntitlementOverrideEntry[] {
  return rows.flatMap((row) => {
    if (typeof row.key === 'string' && ENTITLEMENT_OVERRIDE_RETIRED_KEYS.has(row.key)) {
      logger.warn({ key: row.key }, 'entitlement override with a retired key skipped');
      return [];
    }
    const key = entitlementOverrideKeySchema.parse(row.key);
    const value = z.boolean().parse(row.value);
    const expiresAt =
      row.expires_at === null || row.expires_at === undefined
        ? null
        : new Date(z.union([z.string(), z.date()]).parse(row.expires_at));
    return [{ key, value, expiresAt }];
  });
}

/**
 * Lays an organization's active overrides over its plan's typed features (P270, BL12).
 *
 * @remarks
 * - **Algorithm:** keeps the overrides in force at `now` ({@link isEntitlementOverrideActive}); each
 *   sets `feature_switches[key]` (every override key is a switch since the plan limits left the
 *   registry, change-flowdm-no-limits EN5); the result is parsed again by `planFeaturesSchema`, so
 *   the merged features stay strictly typed.
 * - **Failure modes:** a merged value the plan schema refuses throws (the set validator keeps it from
 *   being stored). With `features` `null` (no plan in the catalog) nothing is laid over — there is no
 *   base to change — and `active` still lists the overrides in force.
 * - **Notes:** pure; one override per key is stored, so the order of `overrides` never matters.
 */
export function applyEntitlementOverrides({
  features,
  overrides,
  now,
}: {
  features: PlanFeatures | null;
  overrides: readonly EntitlementOverrideEntry[];
  now: Date;
}): { features: PlanFeatures | null; active: EntitlementOverrideEntry[] } {
  const active = overrides.filter((override) => isEntitlementOverrideActive({ override, now }));
  if (features === null || active.length === 0) return { features, active };
  const merged = {
    ...features,
    feature_switches: { ...features.feature_switches },
  };
  for (const override of active) {
    merged.feature_switches[override.key] = override.value;
  }
  return { features: planFeaturesSchema.parse(merged), active };
}

/**
 * Which plan-change an override's set or remove is for the app (BL8, P270): `moved_down` when a
 * switch went off, else `upgraded`; `null` when the features did not move (or there is no plan to
 * compare).
 *
 * @remarks
 * One set or remove changes one key, so the two directions never mix; `moved_down` makes the app
 * stop the steps a switch turned off, `upgraded` lets it free them (WC-38). Every switch is compared,
 * `audit_log` included (change-flowdm-no-limits EN2); no limit is compared — the plan limits left
 * the features (change-flowdm-no-limits EN1, EN5).
 */
export function entitlementOverridePlanChange({
  previous,
  current,
}: {
  previous: PlanFeatures | null;
  current: PlanFeatures | null;
}): typeof PLAN_STATE_CHANGE.MOVED_DOWN | typeof PLAN_STATE_CHANGE.UPGRADED | null {
  if (previous === null || current === null) return null;
  if (JSON.stringify(previous) === JSON.stringify(current)) return null;
  const isSwitchLowered = PLAN_SWITCH_KEYS.some(
    (key) => previous.feature_switches[key] && !current.feature_switches[key],
  );
  return isSwitchLowered ? PLAN_STATE_CHANGE.MOVED_DOWN : PLAN_STATE_CHANGE.UPGRADED;
}

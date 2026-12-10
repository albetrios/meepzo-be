import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { parsePlanFeaturesWithDefaults } from '@/domains/billing/sub-domains/plan/plan-features.util.js';
import { parsePlanRow } from '@/domains/billing/sub-domains/plan/plan.repository.js';
import {
  CREATOR_PLAN_FEATURES,
  FREE_PLAN_FEATURES,
} from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';

/** Creator's stored features without the two limits the plan read drops (PL3, PLC3, PLC4). */
const {
  message_month_limit: _storedMonthLimit,
  channel_accounts_max: _storedAccountsMax,
  ...CREATOR_FEATURES_AS_READ
} = CREATOR_PLAN_FEATURES;

/** The plan's switch default on a plan row's read (change-plan-gates EN2, P19, P36). */
describe('parsePlanFeaturesWithDefaults (P19)', () => {
  it('parses a row that carries every switch, audit_log included, as stored but the two limits, nothing defaulted (change-flowdm-no-limits PL3, PL4)', () => {
    const everySwitch = {
      ...CREATOR_PLAN_FEATURES,
      feature_switches: { ...CREATOR_PLAN_FEATURES.feature_switches, audit_log: true },
    };
    expect(parsePlanFeaturesWithDefaults(everySwitch)).toEqual({
      features: { ...CREATOR_FEATURES_AS_READ, feature_switches: everySwitch.feature_switches },
      defaultedKeys: [],
    });
  });

  it('fills the core switch audit_log, off, on a row that lacks it — every stored row today (change-flowdm-no-limits PL4)', () => {
    expect(parsePlanFeaturesWithDefaults(CREATOR_PLAN_FEATURES)).toEqual({
      features: {
        ...CREATOR_FEATURES_AS_READ,
        feature_switches: { ...CREATOR_PLAN_FEATURES.feature_switches, audit_log: false },
      },
      defaultedKeys: ['audit_log'],
    });
  });

  it('fills each switch the row lacks with the switch default, off, and names it', () => {
    const {
      mark_seen: _markSeen,
      broadcasts: _broadcasts,
      ...switches
    } = CREATOR_PLAN_FEATURES.feature_switches;
    const parsed = parsePlanFeaturesWithDefaults({
      ...CREATOR_PLAN_FEATURES,
      feature_switches: switches,
    });
    expect(parsed.features.feature_switches.mark_seen).toBe(false);
    expect(parsed.features.feature_switches.broadcasts).toBe(false);
    expect(parsed.features.feature_switches.segments).toBe(true);
    // In PLAN_SWITCH_KEYS order (the registry's switch order): the channel switches, then the core ones.
    expect(parsed.defaultedKeys).toEqual(['broadcasts', 'mark_seen', 'audit_log']);
  });

  it('never mutates the stored value', () => {
    const { mark_seen: _dropped, ...switches } = FREE_PLAN_FEATURES.feature_switches;
    const stored = { ...FREE_PLAN_FEATURES, feature_switches: switches };
    parsePlanFeaturesWithDefaults(stored);
    expect(Object.hasOwn(stored.feature_switches, 'mark_seen')).toBe(false);
  });

  it('never fills the two limit keys: a row without them parses without them (change-flowdm-no-limits PL3)', () => {
    const {
      message_month_limit: _limit,
      channel_accounts_max: _accountsMax,
      ...withoutLimits
    } = FREE_PLAN_FEATURES;
    const parsed = parsePlanFeaturesWithDefaults(withoutLimits);
    expect(parsed.features).not.toHaveProperty('message_month_limit');
    expect(parsed.features).not.toHaveProperty('channel_accounts_max');
    expect(parsed.defaultedKeys).toEqual(['audit_log']);
  });

  it('keeps the strict read for everything the default does not cover (P36)', () => {
    expect(() => parsePlanFeaturesWithDefaults({ ...FREE_PLAN_FEATURES, audit_log: true })).toThrow(
      ZodError,
    );
    expect(() =>
      parsePlanFeaturesWithDefaults({
        ...FREE_PLAN_FEATURES,
        feature_switches: { ...FREE_PLAN_FEATURES.feature_switches, unknown_feature: true },
      }),
    ).toThrow(ZodError);
    expect(() =>
      parsePlanFeaturesWithDefaults({
        ...FREE_PLAN_FEATURES,
        feature_switches: { ...FREE_PLAN_FEATURES.feature_switches, broadcasts: 1 },
      }),
    ).toThrow(ZodError);
    const { feature_switches: _switches, ...withoutSwitches } = FREE_PLAN_FEATURES;
    expect(() => parsePlanFeaturesWithDefaults(withoutSwitches)).toThrow(ZodError);
    expect(() => parsePlanFeaturesWithDefaults(null)).toThrow(ZodError);
  });

  it('the plan repository read takes the same default', () => {
    const { past_comments: _dropped, ...switches } = CREATOR_PLAN_FEATURES.feature_switches;
    expect(
      parsePlanRow({ id: 1, features: { ...CREATOR_PLAN_FEATURES, feature_switches: switches } })
        .features.feature_switches.past_comments,
    ).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  PLAN_FEATURE_KEYS,
  PRO_PLAN_FEATURE_KEYS,
} from '@/domains/billing/sub-domains/plan/plan.constants.js';
import {
  type PlanFeaturesWrite,
  planFeaturesSchema,
  planFeaturesWriteSchema,
} from '@/domains/billing/sub-domains/plan/plan.types.js';
import { parsePlanRow } from '@/domains/billing/sub-domains/plan/plan.repository.js';
import {
  CREATOR_PLAN_FEATURES,
  DEFAULT_PLANS,
  FREE_PLAN_FEATURES,
  STUDIO_PLAN_FEATURES,
} from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';

/** The features as the plan read answers them: both stored limits dropped (PL3, PLC3, PLC4). */
function asRead<Features extends Partial<PlanFeaturesWrite>>(
  features: Features,
): Omit<Features, 'message_month_limit' | 'channel_accounts_max'> {
  const {
    message_month_limit: _storedMonthLimit,
    channel_accounts_max: _storedAccountsMax,
    ...read
  } = features;
  return read;
}

/** Typed plan features — one switch per feature (routes-final BL12, P83; AC-11.1, AC-11.2). */
describe('planFeaturesSchema (BL12, P83)', () => {
  it('accepts the three plans and pins their stored values', () => {
    for (const features of [FREE_PLAN_FEATURES, CREATOR_PLAN_FEATURES, STUDIO_PLAN_FEATURES]) {
      expect(planFeaturesSchema.parse(features)).toEqual(asRead(features));
    }
    // The seed still writes both limits (chk_plans_features requires them until release 2, PL3).
    expect(FREE_PLAN_FEATURES).toMatchObject({
      message_month_limit: 1000,
      channel_accounts_max: 1,
      has_priority_support: false,
    });
    expect(CREATOR_PLAN_FEATURES).toMatchObject({
      message_month_limit: 10000,
      channel_accounts_max: 3,
      has_priority_support: false,
    });
    expect(STUDIO_PLAN_FEATURES).toMatchObject({
      message_month_limit: 50000,
      channel_accounts_max: 10,
      has_priority_support: true,
    });
  });

  it('Free has every PRO switch on but email_ask, phone_ask and reply_like_person (change-plan-gates P13, change-flowdm-no-limits PL1) and every other switch on; Creator and Studio have all on', () => {
    const onForFree: readonly string[] = [
      'multiple_public_reply_lines',
      'message_versions',
      'broadcasts',
      'segments',
      'past_comments',
      'extra_delay',
    ];
    for (const key of PLAN_FEATURE_KEYS) {
      const isPro = (PRO_PLAN_FEATURE_KEYS as readonly string[]).includes(key);
      expect(FREE_PLAN_FEATURES.feature_switches[key], key).toBe(!isPro || onForFree.includes(key));
      expect(CREATOR_PLAN_FEATURES.feature_switches[key]).toBe(true);
      expect(STUDIO_PLAN_FEATURES.feature_switches[key]).toBe(true);
    }
    // No seed writes the core switch `audit_log`: it reads its default, off (change-flowdm-no-limits PL4).
    for (const features of [FREE_PLAN_FEATURES, CREATOR_PLAN_FEATURES, STUDIO_PLAN_FEATURES]) {
      expect(Object.keys(features.feature_switches).sort()).toEqual([...PLAN_FEATURE_KEYS].sort());
    }
  });

  it('has no PRO bundle — the switches are per feature', () => {
    expect(FREE_PLAN_FEATURES).not.toHaveProperty('is_pro_enabled');
    expect(FREE_PLAN_FEATURES).not.toHaveProperty('pro_features');
    expect(Object.keys(FREE_PLAN_FEATURES).sort()).toEqual([
      'channel_accounts_max',
      'feature_switches',
      'has_priority_support',
      'message_month_limit',
    ]);
  });

  it('refuses a missing top-level key', () => {
    const { has_priority_support: _support, ...withoutSupport } = FREE_PLAN_FEATURES;
    expect(() => planFeaturesSchema.parse(withoutSupport)).toThrow(ZodError);
    const { feature_switches: _switches, ...withoutSwitches } = FREE_PLAN_FEATURES;
    expect(() => planFeaturesSchema.parse(withoutSwitches)).toThrow(ZodError);
  });

  it('accepts a row without either limit key (change-flowdm-no-limits PL3)', () => {
    const { message_month_limit: _limit, ...withoutMessageLimit } = FREE_PLAN_FEATURES;
    const { channel_accounts_max: _accountsMax, ...withoutAccountsMax } = FREE_PLAN_FEATURES;
    const { channel_accounts_max: _bothLimits, ...withoutLimits } = withoutMessageLimit;
    for (const features of [withoutMessageLimit, withoutAccountsMax, withoutLimits]) {
      expect(planFeaturesSchema.parse(features)).toEqual(asRead(features));
    }
    expect(planFeaturesSchema.parse(withoutLimits)).toEqual(withoutLimits);
  });

  it('accepts the stored message_month_limit and channel_accounts_max and drops both from the parsed features (change-flowdm-no-limits PL3, PLC3, PLC4)', () => {
    const parsed = planFeaturesSchema.parse(FREE_PLAN_FEATURES);
    expect(parsed).not.toHaveProperty('message_month_limit');
    expect(parsed).not.toHaveProperty('channel_accounts_max');
    expect(Object.keys(parsed).sort()).toEqual(['feature_switches', 'has_priority_support']);
  });

  it('the write shape still requires both limit keys (change-flowdm-no-limits PL3)', () => {
    for (const features of [FREE_PLAN_FEATURES, CREATOR_PLAN_FEATURES, STUDIO_PLAN_FEATURES]) {
      expect(planFeaturesWriteSchema.parse(features)).toEqual(features);
    }
    const { message_month_limit: _limit, ...withoutMessageLimit } = FREE_PLAN_FEATURES;
    const { channel_accounts_max: _accountsMax, ...withoutAccountsMax } = FREE_PLAN_FEATURES;
    expect(() => planFeaturesWriteSchema.parse(withoutMessageLimit)).toThrow(ZodError);
    expect(() => planFeaturesWriteSchema.parse(withoutAccountsMax)).toThrow(ZodError);
  });

  it('accepts the core switch feature_switches.audit_log, on, off or absent (change-flowdm-no-limits PL4)', () => {
    const switches = FREE_PLAN_FEATURES.feature_switches;
    for (const auditLog of [true, false]) {
      const features = {
        ...FREE_PLAN_FEATURES,
        feature_switches: { ...switches, audit_log: auditLog },
      };
      expect(planFeaturesSchema.parse(features)).toEqual(asRead(features));
      expect(planFeaturesWriteSchema.parse(features)).toEqual(features);
    }
    expect(planFeaturesSchema.parse(FREE_PLAN_FEATURES).feature_switches).not.toHaveProperty(
      'audit_log',
    );
    expect(() =>
      planFeaturesSchema.parse({
        ...FREE_PLAN_FEATURES,
        feature_switches: { ...switches, audit_log: 'yes' },
      }),
    ).toThrow(ZodError);
  });

  it('refuses an unknown top-level key (the old bundle and a top-level audit_log among them, change-flowdm-no-limits PL4)', () => {
    expect(() => planFeaturesSchema.parse({ ...FREE_PLAN_FEATURES, is_pro_enabled: true })).toThrow(
      ZodError,
    );
    expect(() => planFeaturesSchema.parse({ ...FREE_PLAN_FEATURES, audit_log: true })).toThrow(
      ZodError,
    );
  });

  it('refuses a wrong type or an out-of-range limit', () => {
    // Both limits are checked by the write shape the seed parses (PL3); the read no longer answers them.
    expect(() =>
      planFeaturesWriteSchema.parse({ ...FREE_PLAN_FEATURES, message_month_limit: '1000' }),
    ).toThrow(ZodError);
    expect(() =>
      planFeaturesWriteSchema.parse({ ...FREE_PLAN_FEATURES, message_month_limit: -1 }),
    ).toThrow(ZodError);
    expect(() =>
      planFeaturesWriteSchema.parse({ ...FREE_PLAN_FEATURES, channel_accounts_max: 0 }),
    ).toThrow(ZodError);
    expect(() =>
      planFeaturesWriteSchema.parse({ ...FREE_PLAN_FEATURES, channel_accounts_max: 101 }),
    ).toThrow(ZodError);
    expect(() =>
      planFeaturesSchema.parse({ ...FREE_PLAN_FEATURES, has_priority_support: 'no' }),
    ).toThrow(ZodError);
  });

  it('refuses a switch not in PLAN_FEATURE_KEYS, a missing switch and a non-boolean switch', () => {
    const switches = FREE_PLAN_FEATURES.feature_switches;
    expect(() =>
      planFeaturesSchema.parse({
        ...FREE_PLAN_FEATURES,
        feature_switches: { ...switches, unknown_feature: true },
      }),
    ).toThrow(ZodError);
    const { broadcasts: _dropped, ...missingSwitch } = switches;
    expect(() =>
      planFeaturesSchema.parse({ ...FREE_PLAN_FEATURES, feature_switches: missingSwitch }),
    ).toThrow(ZodError);
    expect(() =>
      planFeaturesSchema.parse({
        ...FREE_PLAN_FEATURES,
        feature_switches: { ...switches, broadcasts: 1 },
      }),
    ).toThrow(ZodError);
  });

  it('the repository read refuses a malformed row loudly (AC-11.2, read half)', () => {
    expect(() => parsePlanRow({ id: 1, features: { priority_support: true } })).toThrow(ZodError);
    // A well-formed row reads as stored, plus the core switch it lacks filled off (change-flowdm-no-limits PL4).
    // The stored limits are dropped (change-flowdm-no-limits PL3).
    expect(parsePlanRow({ id: 1, features: CREATOR_PLAN_FEATURES })).toEqual({
      id: 1,
      features: {
        ...asRead(CREATOR_PLAN_FEATURES),
        feature_switches: { ...CREATOR_PLAN_FEATURES.feature_switches, audit_log: false },
      },
    });
  });

  it("the reference seed holds Free, Creator and Studio active and the three old rows off with Free's features (P80)", () => {
    expect(
      DEFAULT_PLANS.filter((plan) => plan.is_active !== false).map((plan) => plan.name),
    ).toEqual(['Free', 'Creator', 'Studio']);
    const off = DEFAULT_PLANS.filter((plan) => plan.is_active === false);
    expect(off.map((plan) => plan.name)).toEqual(['Starter', 'Growth', 'Pro']);
    for (const plan of off) expect(plan.features).toEqual(FREE_PLAN_FEATURES);
  });
});

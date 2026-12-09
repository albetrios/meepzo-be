import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CREATOR_PLAN_FEATURES,
  FREE_PLAN_FEATURES,
} from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';
import type { PlanFeatures } from '@/domains/billing/sub-domains/plan/plan.types.js';
import {
  applyEntitlementOverrides,
  entitlementOverridePlanChange,
  parseEntitlementOverrides,
} from '@/domains/billing/sub-domains/entitlement/entitlement-override.util.js';
import { resolvePlanAccess } from '@/domains/billing/sub-domains/subscription/subscription-entitlement.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const NOW = new Date('2026-11-26T12:00:00.000Z');
const LATER = new Date('2026-12-26T12:00:00.000Z');
const EARLIER = new Date('2026-11-25T12:00:00.000Z');

/** The merge of per-organization overrides over the plan (plan-gating close, P270, BL12). */
describe('entitlement overrides (P270)', () => {
  it('lays feature switches over the plan, leaving the rest', () => {
    const { features, active } = applyEntitlementOverrides({
      features: FREE_PLAN_FEATURES,
      overrides: [
        // A switch Free keeps off (only the three Creator-only ones, change-flowdm-no-limits PL1).
        { key: 'email_ask', value: true, expiresAt: null },
        { key: 'phone_ask', value: true, expiresAt: LATER },
      ],
      now: NOW,
    });
    expect(features?.feature_switches.email_ask).toBe(true);
    expect(features?.feature_switches.phone_ask).toBe(true);
    // The merge is parsed by the plan read, which drops both retired limits (change-flowdm-no-limits PL3).
    expect(features).not.toHaveProperty('message_month_limit');
    expect(features).not.toHaveProperty('channel_accounts_max');
    expect(features?.feature_switches.segments).toBe(FREE_PLAN_FEATURES.feature_switches.segments);
    expect(active.map((override) => override.key)).toEqual(['email_ask', 'phone_ask']);
    // The plan's own object is never changed.
    expect(FREE_PLAN_FEATURES.feature_switches.email_ask).toBe(false);
  });

  it('lays audit_log over a plan row that does not carry it (change-flowdm-no-limits EN2)', () => {
    const { features } = applyEntitlementOverrides({
      features: FREE_PLAN_FEATURES,
      overrides: [{ key: 'audit_log', value: true, expiresAt: null }],
      now: NOW,
    });
    expect(features?.feature_switches.audit_log).toBe(true);
    expect(FREE_PLAN_FEATURES.feature_switches.audit_log).toBeUndefined();
  });

  it('can turn a plan feature off', () => {
    const { features } = applyEntitlementOverrides({
      features: CREATOR_PLAN_FEATURES,
      overrides: [{ key: 'broadcasts', value: false, expiresAt: null }],
      now: NOW,
    });
    expect(features?.feature_switches.broadcasts).toBe(false);
    expect(features?.feature_switches.segments).toBe(true);
  });

  it('skips an expired override (an end at or before now)', () => {
    const { features, active } = applyEntitlementOverrides({
      features: FREE_PLAN_FEATURES,
      overrides: [
        { key: 'email_ask', value: true, expiresAt: EARLIER },
        { key: 'phone_ask', value: true, expiresAt: NOW },
      ],
      now: NOW,
    });
    expect(features).toEqual(FREE_PLAN_FEATURES);
    expect(active).toEqual([]);
  });

  it('has no base to change without a plan, and lists the overrides in force', () => {
    const result = applyEntitlementOverrides({
      features: null,
      overrides: [{ key: 'broadcasts', value: true, expiresAt: null }],
      now: NOW,
    });
    expect(result.features).toBeNull();
    expect(result.active).toHaveLength(1);
  });

  it('parses stored rows strictly: an unknown key or a value that is not a boolean throws (BL12, change-flowdm-no-limits EN5)', () => {
    expect(
      parseEntitlementOverrides([
        { key: 'broadcasts', value: true, expires_at: null },
        { key: 'email_ask', value: false, expires_at: '2026-12-01T00:00:00+00:00' },
      ]),
    ).toEqual([
      { key: 'broadcasts', value: true, expiresAt: null },
      { key: 'email_ask', value: false, expiresAt: new Date('2026-12-01T00:00:00.000Z') },
    ]);
    expect(() =>
      parseEntitlementOverrides([{ key: 'has_priority_support', value: true, expires_at: null }]),
    ).toThrow();
    expect(() =>
      parseEntitlementOverrides([{ key: 'broadcasts', value: 1, expires_at: null }]),
    ).toThrow();
    expect(() =>
      parseEntitlementOverrides([{ key: 'broadcasts', value: 'true', expires_at: null }]),
    ).toThrow();
  });

  it('parses an audit_log row as a boolean switch (change-flowdm-no-limits EN2)', () => {
    expect(
      parseEntitlementOverrides([{ key: 'audit_log', value: true, expires_at: null }]),
    ).toEqual([{ key: 'audit_log', value: true, expiresAt: null }]);
    expect(() =>
      parseEntitlementOverrides([{ key: 'audit_log', value: 1, expires_at: null }]),
    ).toThrow();
  });

  it('skips a row with a retired key (message_month_limit, channel_accounts_max) and logs its key, keeping the rest (change-flowdm-no-limits EN1, EN4)', () => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    expect(
      parseEntitlementOverrides([
        { key: 'message_month_limit', value: 5000, expires_at: null },
        { key: 'channel_accounts_max', value: 3, expires_at: '2026-12-01T00:00:00+00:00' },
        { key: 'broadcasts', value: true, expires_at: null },
      ]),
    ).toEqual([{ key: 'broadcasts', value: true, expiresAt: null }]);
    expect(warnSpy).toHaveBeenCalledTimes(2);
    expect(warnSpy).toHaveBeenCalledWith(
      { key: 'message_month_limit' },
      'entitlement override with a retired key skipped',
    );
    expect(warnSpy).toHaveBeenCalledWith(
      { key: 'channel_accounts_max' },
      'entitlement override with a retired key skipped',
    );
  });

  it('still throws on an unknown key that is not retired (change-flowdm-no-limits EN4)', () => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    expect(() =>
      parseEntitlementOverrides([{ key: 'seats', value: 3, expires_at: null }]),
    ).toThrow();
    expect(() =>
      parseEntitlementOverrides([{ key: 'not_a_key', value: true, expires_at: null }]),
    ).toThrow();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('names the plan change: moved_down when a switch goes off, else upgraded', () => {
    const raised = applyEntitlementOverrides({
      features: FREE_PLAN_FEATURES,
      overrides: [{ key: 'email_ask', value: true, expiresAt: null }],
      now: NOW,
    }).features;
    expect(entitlementOverridePlanChange({ previous: FREE_PLAN_FEATURES, current: raised })).toBe(
      'upgraded',
    );
    expect(entitlementOverridePlanChange({ previous: raised, current: FREE_PLAN_FEATURES })).toBe(
      'moved_down',
    );
    expect(
      entitlementOverridePlanChange({ previous: FREE_PLAN_FEATURES, current: FREE_PLAN_FEATURES }),
    ).toBeNull();
    expect(
      entitlementOverridePlanChange({ previous: null, current: FREE_PLAN_FEATURES }),
    ).toBeNull();
  });

  it('an audit_log override set then removed reads moved_down (change-flowdm-no-limits EN2)', () => {
    const withAuditLog = applyEntitlementOverrides({
      features: FREE_PLAN_FEATURES,
      overrides: [{ key: 'audit_log', value: true, expiresAt: null }],
      now: NOW,
    }).features;
    expect(
      entitlementOverridePlanChange({ previous: FREE_PLAN_FEATURES, current: withAuditLog }),
    ).toBe('upgraded');
    expect(
      entitlementOverridePlanChange({ previous: withAuditLog, current: FREE_PLAN_FEATURES }),
    ).toBe('moved_down');
  });

  it('never compares a limit: a stored limit lowered, gained or lost alone never reads moved_down (change-flowdm-no-limits EN1, EN5)', () => {
    const {
      message_month_limit: _messageMonthLimit,
      channel_accounts_max: _channelAccountsMax,
      ...withoutLimits
    } = CREATOR_PLAN_FEATURES;
    const unlimited: PlanFeatures = withoutLimits;
    const lowered = { ...CREATOR_PLAN_FEATURES, channel_accounts_max: 1 };
    expect(
      entitlementOverridePlanChange({ previous: CREATOR_PLAN_FEATURES, current: lowered }),
    ).toBe('upgraded');
    expect(
      entitlementOverridePlanChange({ previous: CREATOR_PLAN_FEATURES, current: unlimited }),
    ).toBe('upgraded');
    expect(
      entitlementOverridePlanChange({ previous: unlimited, current: CREATOR_PLAN_FEATURES }),
    ).toBe('upgraded');
  });

  it('resolvePlanAccess merges after the plan state: a lapsed paid plan reads Free plus the override', () => {
    const free = {
      public_id: 'pln_free',
      name: 'Free',
      is_active: true,
      price_monthly: '0.00',
      price_yearly: '0.00',
      features: FREE_PLAN_FEATURES,
      included_seats: null,
      defaulted_keys: [],
    };
    const access = resolvePlanAccess({
      subject: {
        organization: { type: 'TEAM' },
        subscription: {
          status: 'CANCELED',
          current_period_end: EARLIER,
          trial_end: null,
          plan: {
            ...free,
            public_id: 'pln_creator',
            name: 'Creator',
            price_monthly: '29.00',
            price_yearly: '276.00',
            features: CREATOR_PLAN_FEATURES,
          },
        },
        freePlan: free,
        overrides: [
          { key: 'email_ask', value: true, expiresAt: null },
          { key: 'phone_ask', value: true, expiresAt: EARLIER },
        ],
      },
      now: NOW,
      isReadOnlyEnforced: true,
    });
    // The override never changes the state; it lays over whichever plan applies (Free here).
    expect(access.state).toBe('read_only');
    expect(access.plan?.publicId).toBe('pln_free');
    expect(access.features?.feature_switches.email_ask).toBe(true);
    expect(access.features?.feature_switches.phone_ask).toBe(false);
    expect(access.overrides).toEqual([{ key: 'email_ask', value: true, expiresAt: null }]);
  });
});

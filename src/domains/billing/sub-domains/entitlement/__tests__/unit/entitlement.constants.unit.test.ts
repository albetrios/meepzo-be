import { describe, expect, it } from 'vitest';
import {
  ENTITLEMENT_LIMIT_KEYS,
  ENTITLEMENT_OVERRIDE_KEYS,
  ENTITLEMENT_OVERRIDE_LIMIT_KEYS,
  ENTITLEMENT_OVERRIDE_RETIRED_KEYS,
  ENTITLEMENT_OVERRIDE_STORED_KEYS,
  ENTITLEMENT_REGISTRY,
  ENTITLEMENT_SWITCH_KEYS,
} from '@/domains/billing/sub-domains/entitlement/entitlement.constants.js';
import {
  PLAN_FEATURE_KEYS,
  PLAN_SWITCH_KEYS,
} from '@/domains/billing/sub-domains/plan/plan.constants.js';

/**
 * The entitlement key registry (change-plan-gates EN1, ENC1, P17–P19, P21, P36): every gated key,
 * the switches built from the plan's own list, and the override lists derived from it.
 */
describe('ENTITLEMENT_REGISTRY (EN1)', () => {
  it('holds the 11 channel switches, audit_log, channel_accounts_max and seats, in that order (change-flowdm-no-limits EN1, EN2)', () => {
    expect(ENTITLEMENT_REGISTRY.map((entry) => entry.key)).toEqual([
      ...PLAN_FEATURE_KEYS,
      'audit_log',
      'channel_accounts_max',
      'seats',
    ]);
    expect(ENTITLEMENT_SWITCH_KEYS).toEqual([...PLAN_SWITCH_KEYS]);
    expect(ENTITLEMENT_SWITCH_KEYS).toEqual([...PLAN_FEATURE_KEYS, 'audit_log']);
    expect(ENTITLEMENT_SWITCH_KEYS).toHaveLength(12);
    expect(ENTITLEMENT_LIMIT_KEYS).toEqual(['channel_accounts_max', 'seats']);
  });

  it('every channel switch is an Instagram switch, off by default and overridable (P19, P36)', () => {
    const channelKeys: ReadonlySet<string> = new Set(PLAN_FEATURE_KEYS);
    const channelSwitches = ENTITLEMENT_REGISTRY.filter((candidate) =>
      channelKeys.has(candidate.key),
    );
    expect(channelSwitches).toHaveLength(11);
    for (const entry of channelSwitches) {
      expect(entry).toEqual({
        key: entry.key,
        kind: 'switch',
        product: 'instagram',
        default: false,
        overridable: true,
      });
    }
  });

  it('audit_log is a core switch, off by default and overridable (change-flowdm-no-limits EN2)', () => {
    expect(ENTITLEMENT_REGISTRY.find((entry) => entry.key === 'audit_log')).toEqual({
      key: 'audit_log',
      kind: 'switch',
      product: 'core',
      default: false,
      overridable: true,
    });
  });

  it('channel_accounts_max has no default and is overridable; seats are core, unlimited and not overridable (P18, P36)', () => {
    const byKey = new Map(ENTITLEMENT_REGISTRY.map((entry) => [entry.key, entry]));
    expect(byKey.get('channel_accounts_max')).toEqual({
      key: 'channel_accounts_max',
      kind: 'cap',
      product: 'instagram',
      default: undefined,
      overridable: true,
    });
    expect(byKey.get('seats')).toEqual({
      key: 'seats',
      kind: 'cap',
      product: 'core',
      default: null,
      overridable: false,
    });
  });

  it('message_month_limit is no registry key: sending has no month limit (change-flowdm-no-limits EN1)', () => {
    expect(ENTITLEMENT_REGISTRY.map((entry) => entry.key)).not.toContain('message_month_limit');
    expect(ENTITLEMENT_REGISTRY.some((entry) => entry.kind === 'metered')).toBe(false);
  });
});

/** The 13 settable override keys after R2, in registry order: the 12 switches, then the plan limit. */
const OVERRIDE_KEYS_IN_ORDER = [
  'email_ask',
  'phone_ask',
  'reply_like_person',
  'multiple_public_reply_lines',
  'message_versions',
  'broadcasts',
  'segments',
  'past_comments',
  'extra_delay',
  'starter_questions',
  'mark_seen',
  'audit_log',
  'channel_accounts_max',
];

/**
 * The settable override keys are derived from the registry; the stored keys are the fixed list
 * `chk_organization_entitlement_overrides_key` pins — a change there is a billing migration
 * (change-flowdm-no-limits EN3, EN4).
 */
describe('derived override key lists (EN1, change-flowdm-no-limits EN3)', () => {
  it('ENTITLEMENT_OVERRIDE_KEYS is exactly the 13 settable keys, audit_log after the channel switches (EN1, EN2)', () => {
    expect([...ENTITLEMENT_OVERRIDE_KEYS]).toEqual(OVERRIDE_KEYS_IN_ORDER);
    expect(ENTITLEMENT_OVERRIDE_KEYS).toHaveLength(13);
  });

  it('ENTITLEMENT_OVERRIDE_STORED_KEYS is still the 14 keys the database check pins (EN3)', () => {
    expect(ENTITLEMENT_OVERRIDE_STORED_KEYS).toHaveLength(14);
    expect([...ENTITLEMENT_OVERRIDE_STORED_KEYS]).toEqual([
      ...PLAN_SWITCH_KEYS,
      'message_month_limit',
      'channel_accounts_max',
    ]);
  });

  it('ENTITLEMENT_OVERRIDE_RETIRED_KEYS is message_month_limit, the stored key the registry dropped (EN1, EN4)', () => {
    expect([...ENTITLEMENT_OVERRIDE_RETIRED_KEYS]).toEqual(['message_month_limit']);
  });

  it('ENTITLEMENT_OVERRIDE_LIMIT_KEYS is the plan limit channel_accounts_max; seats are never overridable', () => {
    expect([...ENTITLEMENT_OVERRIDE_LIMIT_KEYS]).toEqual(['channel_accounts_max']);
    expect(ENTITLEMENT_OVERRIDE_KEYS).not.toContain('seats');
  });
});

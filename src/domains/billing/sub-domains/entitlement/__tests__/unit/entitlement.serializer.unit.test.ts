import { describe, expect, it } from 'vitest';
import {
  serializeEntitlementOverride,
  serializeEntitlements,
} from '@/domains/billing/sub-domains/entitlement/entitlement.serializer.js';
import { buildEntitlementSnapshot } from '@/domains/billing/sub-domains/entitlement/entitlement-snapshot.util.js';
import { PLAN_FEATURE_KEYS } from '@/domains/billing/sub-domains/plan/plan.constants.js';
import { parsePlanFeaturesWithDefaults } from '@/domains/billing/sub-domains/plan/plan-features.util.js';
import {
  CREATOR_PLAN_FEATURES,
  FREE_PLAN_FEATURES,
} from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';
import type { OrganizationEntitlementOverrideRow } from '@/domains/billing/sub-domains/entitlement/entitlement-override.schema.js';
import type { PlanAccess } from '@/domains/billing/sub-domains/subscription/subscription.types.js';

const NOW = new Date('2026-11-26T12:00:00.000Z');

/**
 * Creator's and Free's rows as the plan read parses them: no stored row carries `audit_log` yet, so
 * the read fills it off and names it in the defaulted keys (change-flowdm-no-limits PL4, EN2).
 */
const CREATOR_READ = parsePlanFeaturesWithDefaults(CREATOR_PLAN_FEATURES);
const FREE_READ = parsePlanFeaturesWithDefaults(FREE_PLAN_FEATURES);

function row(overrides: Partial<OrganizationEntitlementOverrideRow> = {}) {
  return {
    id: 7,
    public_id: 'ovr_a1b2c3d4e5f6g7h8i9j0k',
    organization_id: 3,
    key: 'broadcasts',
    value: true,
    expires_at: null,
    reason: 'Support deal',
    created_by_user_id: 1,
    updated_by_user_id: 1,
    deleted_at: null,
    created_at: new Date('2026-11-20T00:00:00.000Z'),
    updated_at: new Date('2026-11-21T00:00:00.000Z'),
    ...overrides,
  } satisfies OrganizationEntitlementOverrideRow;
}

/** The admin override body (P270): public ids only, ISO times, `is_active` at `now`. */
describe('serializeEntitlementOverride', () => {
  it('shapes the row with the organization public id and no internal id', () => {
    const body = serializeEntitlementOverride({
      row: row(),
      organization_public_id: 'org_a1b2c3d4e5f6g7h8i9j0k',
      now: NOW,
    });
    expect(body).toEqual({
      id: 'ovr_a1b2c3d4e5f6g7h8i9j0k',
      organization_id: 'org_a1b2c3d4e5f6g7h8i9j0k',
      key: 'broadcasts',
      value: true,
      expires_at: null,
      is_active: true,
      reason: 'Support deal',
      created_at: '2026-11-20T00:00:00.000Z',
      updated_at: '2026-11-21T00:00:00.000Z',
    });
  });

  it('is not active once expired or removed', () => {
    const organization_public_id = 'org_a1b2c3d4e5f6g7h8i9j0k';
    expect(
      serializeEntitlementOverride({
        row: row({ expires_at: new Date('2026-11-25T00:00:00.000Z') }),
        organization_public_id,
        now: NOW,
      }),
    ).toMatchObject({ is_active: false, expires_at: '2026-11-25T00:00:00.000Z' });
    expect(
      serializeEntitlementOverride({
        row: row({ deleted_at: NOW }),
        organization_public_id,
        now: NOW,
      }).is_active,
    ).toBe(false);
  });
});

/** `GET /billing/entitlements` (P271): the one plan read and the usage, shaped — no seats (EN7). */
describe('serializeEntitlements', () => {
  const planAccess: PlanAccess = {
    state: 'grace' as const,
    graceEndsAt: new Date('2026-12-10T00:00:00.000Z'),
    trialEndsAt: null,
    plan: { publicId: 'pln_creator', name: 'Creator' },
    features: {
      ...CREATOR_READ.features,
      feature_switches: { ...CREATOR_READ.features.feature_switches, broadcasts: false },
    },
    defaultedKeys: CREATOR_READ.defaultedKeys,
    overrides: [
      {
        key: 'broadcasts' as const,
        value: false,
        expiresAt: new Date('2026-12-31T00:00:00.000Z'),
      },
    ],
    isPlanChoiceRequired: false,
  };

  it('answers the merged features, the usage, the dates and the overrides — the DMs and the channel accounts as a count, no limit (change-flowdm-no-limits EN7, D9)', () => {
    expect(
      serializeEntitlements({
        snapshot: buildEntitlementSnapshot({ planAccess }),
        usage: {
          directMessagesUsed: 120,
          directMessagesResetsOn: '2026-12-01',
          channelAccountsUsed: 2,
        },
      }),
    ).toEqual({
      state: 'grace',
      plan: { id: 'pln_creator', name: 'Creator' },
      features: planAccess.features,
      limits: {
        direct_messages: { used: 120, resets_on: '2026-12-01' },
        channel_accounts: { used: 2 },
      },
      trial_ends_at: null,
      grace_ends_at: '2026-12-10T00:00:00.000Z',
      is_plan_choice_required: false,
      overrides: [{ key: 'broadcasts', expires_at: '2026-12-31T00:00:00.000Z' }],
      sources: {
        ...Object.fromEntries(PLAN_FEATURE_KEYS.map((key) => [key, 'plan'])),
        broadcasts: 'override',
        audit_log: 'default',
      },
    });
    // The stored Creator row still carries both limits; the plan read drops them (PL3, PLC3, PLC4).
    expect(CREATOR_PLAN_FEATURES).toHaveProperty('message_month_limit');
    expect(CREATOR_PLAN_FEATURES).toHaveProperty('channel_accounts_max');
    expect(planAccess.features).not.toHaveProperty('message_month_limit');
    expect(planAccess.features).not.toHaveProperty('channel_accounts_max');
  });

  it('reports audit_log off from its default, in registry order after the channel switches (change-flowdm-no-limits EN2)', () => {
    const output = serializeEntitlements({
      snapshot: buildEntitlementSnapshot({ planAccess }),
      usage: {
        directMessagesUsed: 0,
        directMessagesResetsOn: '2026-12-01',
        channelAccountsUsed: 0,
      },
    });
    expect(output.features?.feature_switches.audit_log).toBe(false);
    expect(CREATOR_READ.defaultedKeys).toEqual(['audit_log']);
    expect(Object.keys(output.sources)).toEqual([...PLAN_FEATURE_KEYS, 'audit_log']);
  });

  it("shapes Free's switches: only the three Creator-only ones off (change-flowdm-no-limits PL1)", () => {
    const output = serializeEntitlements({
      snapshot: buildEntitlementSnapshot({
        planAccess: {
          ...planAccess,
          state: 'active',
          graceEndsAt: null,
          plan: { publicId: 'pln_free', name: 'Free' },
          features: FREE_READ.features,
          defaultedKeys: FREE_READ.defaultedKeys,
          overrides: [],
        },
      }),
      usage: {
        directMessagesUsed: 0,
        directMessagesResetsOn: '2026-12-01',
        channelAccountsUsed: 0,
      },
    });
    expect(output.features?.feature_switches).toEqual({
      email_ask: false,
      phone_ask: false,
      reply_like_person: false,
      multiple_public_reply_lines: true,
      message_versions: true,
      broadcasts: true,
      segments: true,
      past_comments: true,
      extra_delay: true,
      starter_questions: true,
      mark_seen: true,
      audit_log: false,
    });
    expect(output.sources).toMatchObject({
      email_ask: 'plan',
      past_comments: 'plan',
      audit_log: 'default',
    });
  });

  it('answers the channel accounts used only, never a limit — there is no account cap (change-flowdm-no-limits EN7)', () => {
    const output = serializeEntitlements({
      snapshot: buildEntitlementSnapshot({
        planAccess: { ...planAccess, features: CREATOR_READ.features, overrides: [] },
      }),
      usage: {
        directMessagesUsed: 5,
        directMessagesResetsOn: '2026-12-01',
        channelAccountsUsed: 2,
      },
    });
    expect(output.limits.direct_messages).toEqual({ used: 5, resets_on: '2026-12-01' });
    expect(output.limits.channel_accounts).toEqual({ used: 2 });
    expect(output.limits.channel_accounts).not.toHaveProperty('limit');
    expect(output.features).not.toHaveProperty('channel_accounts_max');
    expect(output.sources).not.toHaveProperty('channel_accounts_max');
  });

  it('answers no seats — a team has any number of members (change-flowdm-no-limits EN7, D15)', () => {
    const output = serializeEntitlements({
      snapshot: buildEntitlementSnapshot({ planAccess }),
      usage: {
        directMessagesUsed: 0,
        directMessagesResetsOn: '2026-12-01',
        channelAccountsUsed: 0,
      },
    });
    expect(Object.keys(output.limits).sort()).toEqual(['channel_accounts', 'direct_messages']);
    expect(output.sources).not.toHaveProperty('seats');
  });

  it('has no limits without a plan in the catalog', () => {
    const output = serializeEntitlements({
      snapshot: buildEntitlementSnapshot({
        planAccess: { ...planAccess, plan: null, features: null, overrides: [] },
      }),
      usage: {
        directMessagesUsed: 0,
        directMessagesResetsOn: '2026-12-01',
        channelAccountsUsed: 0,
      },
    });
    expect(output.plan).toBeNull();
    expect(output.limits.direct_messages).toEqual({ used: 0, resets_on: '2026-12-01' });
    expect(output.limits.channel_accounts).toEqual({ used: 0 });
    expect(new Set(Object.values(output.sources))).toEqual(new Set(['default']));
  });
});

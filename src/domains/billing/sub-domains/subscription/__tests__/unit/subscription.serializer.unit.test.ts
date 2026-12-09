import { describe, expect, it } from 'vitest';
import {
  SubscriptionSerializer,
  serializeChangePlanPreview,
} from '@/domains/billing/sub-domains/subscription/subscription.serializer.js';

describe('subscription.serializer', () => {
  it('SubscriptionSerializer maps public_id → id, surfaces plan_public_id as plan_id, drops bigserials/provider ids (sec-T #17 + sec-re-07)', () => {
    const input = {
      id: 17,
      public_id: 'sub_publicpublicpublic',
      organization_id: 7,
      plan_id: 3, // bigserial — must NOT leak
      plan_public_id: 'pln_publicpublicpublic', // sec-re-07: surfaced as `plan_id` in the output
      // Stray seat counters are never answered: a team has any number of members
      // (change-flowdm-no-limits SB3).
      seats_total: 25,
      seats_used: 4,
      provider: 'stripe',
      provider_subscription_id: 'sub_xxx',
      provider_customer_id: 'cus_yyy',
      billing_cycle: 'monthly',
      status: 'ACTIVE',
      current_period_start: '2026-06-01T00:00:00.000Z',
      current_period_end: '2026-07-01T00:00:00.000Z',
      trial_end: null,
      cancel_at_period_end: false,
      canceled_at: null,
      last_stripe_event_created_at: '2026-06-05T00:00:00.000Z',
      created_at: '2026-06-01T00:00:00.000Z',
      updated_at: '2026-06-05T00:00:00.000Z',
      created_by_user_id: 9,
      updated_by_user_id: null,
    };

    const out = SubscriptionSerializer.one(input as never);

    expect(out).toEqual({
      id: 'sub_publicpublicpublic',
      status: 'ACTIVE',
      billing_cycle: 'monthly',
      current_period_start: '2026-06-01T00:00:00.000Z',
      current_period_end: '2026-07-01T00:00:00.000Z',
      trial_end: null,
      cancel_at_period_end: false,
      canceled_at: null,
      provider: 'stripe',
      plan_id: 'pln_publicpublicpublic',
      scheduled_change: null,
      is_trial: false,
      created_at: '2026-06-01T00:00:00.000Z',
      updated_at: '2026-06-05T00:00:00.000Z',
    });
    // Belt-and-braces: confirm every leak-class field is absent. `plan_id` IS
    // present but holds the joined public id, NOT the bigserial.
    expect(out).not.toHaveProperty('organization_id');
    expect(out).not.toHaveProperty('plan_public_id');
    expect((out as { plan_id: unknown }).plan_id).not.toBe(3);
    expect(out).not.toHaveProperty('provider_subscription_id');
    expect(out).not.toHaveProperty('provider_customer_id');
    expect(out).not.toHaveProperty('last_stripe_event_created_at');
    expect(out).not.toHaveProperty('created_by_user_id');
    expect(out).not.toHaveProperty('updated_by_user_id');
    expect(out).not.toHaveProperty('seats_total');
    expect(out).not.toHaveProperty('seats_used');
    expect(SubscriptionSerializer.many([input as never])).toEqual([out]);
  });

  it('R24: surfaces the scheduled move down and the trial (8.B.6)', () => {
    const out = SubscriptionSerializer.one({
      public_id: 'sub_publicpublicpublic',
      status: 'TRIALING',
      billing_cycle: 'MONTHLY',
      current_period_start: new Date('2026-06-01T00:00:00.000Z'),
      current_period_end: new Date('2026-06-08T00:00:00.000Z'),
      trial_end: new Date('2026-06-08T00:00:00.000Z'),
      cancel_at_period_end: false,
      canceled_at: null,
      provider: 'stripe',
      plan_public_id: 'pln_studiostudiostudio',
      scheduled_plan_public_id: 'pln_creatorcreatorcre',
      scheduled_change_at: new Date('2026-06-08T00:00:00.000Z'),
      created_at: new Date('2026-06-01T00:00:00.000Z'),
      updated_at: new Date('2026-06-01T00:00:00.000Z'),
    });
    expect(out.is_trial).toBe(true);
    // change-flowdm-no-limits SB1: a move down keeps every account — no kept ids in the answer.
    expect(out.scheduled_change).toStrictEqual({
      plan_id: 'pln_creatorcreatorcre',
      // A change scheduled before the interval column moves on the row's own interval.
      billing_cycle: 'monthly',
      change_at: '2026-06-08T00:00:00.000Z',
    });
  });

  it('a scheduled yearly → monthly move names the interval it moves to (change-billing-and-team SB4, D10)', () => {
    const out = SubscriptionSerializer.one({
      public_id: 'sub_publicpublicpublic',
      status: 'ACTIVE',
      billing_cycle: 'YEARLY',
      current_period_start: new Date('2026-01-01T00:00:00.000Z'),
      current_period_end: new Date('2027-01-01T00:00:00.000Z'),
      trial_end: null,
      cancel_at_period_end: false,
      canceled_at: null,
      provider: 'stripe',
      plan_public_id: 'pln_studiostudiostudio',
      scheduled_plan_public_id: 'pln_studiostudiostudio',
      scheduled_billing_cycle: 'MONTHLY',
      scheduled_change_at: new Date('2027-01-01T00:00:00.000Z'),
      created_at: new Date('2026-01-01T00:00:00.000Z'),
      updated_at: new Date('2026-01-01T00:00:00.000Z'),
    });
    expect(out.scheduled_change).toStrictEqual({
      plan_id: 'pln_studiostudiostudio',
      billing_cycle: 'monthly',
      change_at: '2027-01-01T00:00:00.000Z',
    });
    expect(out).not.toHaveProperty('scheduled_billing_cycle');
  });
});

describe('serializeChangePlanPreview (change-billing-and-team SB3)', () => {
  it('answers snake_case keys, money as two-place strings and the date as ISO', () => {
    expect(
      serializeChangePlanPreview({
        planPublicId: 'pln_studiostudiostudio',
        billingCycle: 'yearly',
        currency: 'INR',
        direction: 'up',
        takesEffect: 'now',
        takesEffectAt: new Date('2026-12-09T10:00:00.000Z'),
        amountDueNowInMinorUnits: 2216300,
        recurringAmount: '23988',
      }),
    ).toStrictEqual({
      plan_id: 'pln_studiostudiostudio',
      billing_cycle: 'yearly',
      currency: 'INR',
      direction: 'up',
      takes_effect: 'now',
      takes_effect_at: '2026-12-09T10:00:00.000Z',
      amount_due_now: '22163.00',
      recurring_amount: '23988.00',
    });
  });

  it('a move down charges 0.00 now', () => {
    expect(
      serializeChangePlanPreview({
        planPublicId: 'pln_creatorcreatorcre',
        billingCycle: 'monthly',
        currency: 'USD',
        direction: 'down',
        takesEffect: 'period_end',
        takesEffectAt: new Date('2027-01-01T00:00:00.000Z'),
        amountDueNowInMinorUnits: 0,
        recurringAmount: '29.00',
      }),
    ).toMatchObject({
      amount_due_now: '0.00',
      recurring_amount: '29.00',
      takes_effect: 'period_end',
    });
  });
});

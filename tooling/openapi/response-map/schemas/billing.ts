/** Billing resource schemas. */
// ── Plan ──
export const planSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    name: { type: 'string' },
    description: { type: 'string', nullable: true },
    price_monthly: { type: 'string' },
    price_yearly: { type: 'string', nullable: true },
    price_yearly_per_month: {
      type: 'string',
      nullable: true,
      description: '`price_yearly` ÷ 12, two decimals; null without a yearly price.',
    },
    billing_cycles: { type: 'array', items: { type: 'string', enum: ['monthly', 'yearly'] } },
    currency: {
      type: 'string',
      description: 'The currency of the single price fields above — always `USD`.',
    },
    prices: {
      type: 'array',
      description:
        'Every offered price of the plan, per currency and interval — INR before USD, monthly before yearly; empty for Free.',
      items: {
        type: 'object',
        properties: {
          currency: { type: 'string', enum: ['INR', 'USD'] },
          billing_cycle: { type: 'string', enum: ['monthly', 'yearly'] },
          amount: {
            type: 'string',
            description: 'The whole interval, two decimals (a yearly price is the whole year).',
          },
          amount_per_month: {
            type: 'string',
            description:
              '`amount` ÷ 12 for a yearly price, `amount` for a monthly one; two decimals.',
          },
        },
      },
    },
    is_active: { type: 'boolean' },
    features: {
      type: 'object',
      description:
        'The typed plan features: priority support and one on / off switch per plan switch (the channel features, then `audit_log`) — no limit.',
      properties: {
        has_priority_support: { type: 'boolean' },
        feature_switches: {
          type: 'object',
          additionalProperties: { type: 'boolean' },
          description:
            'One boolean per plan switch (`PLAN_SWITCH_KEYS`: the channel features, then `audit_log`); a switch the plan row lacks reads off.',
        },
      },
    },
    created_at: { type: 'string', format: 'date-time' },
    updated_at: { type: 'string', format: 'date-time' },
  },
};

export const planExample = {
  id: 'pln_j5h8t3rwy6m1k9n2a1b2c',
  name: 'Creator',
  description: null,
  price_monthly: '29.00',
  price_yearly: '276.00',
  price_yearly_per_month: '23.00',
  billing_cycles: ['monthly', 'yearly'],
  currency: 'USD',
  prices: [
    { currency: 'INR', billing_cycle: 'monthly', amount: '2499.00', amount_per_month: '2499.00' },
    { currency: 'INR', billing_cycle: 'yearly', amount: '23988.00', amount_per_month: '1999.00' },
    { currency: 'USD', billing_cycle: 'monthly', amount: '29.00', amount_per_month: '29.00' },
    { currency: 'USD', billing_cycle: 'yearly', amount: '276.00', amount_per_month: '23.00' },
  ],
  is_active: true,
  features: {
    has_priority_support: false,
    feature_switches: {
      email_ask: true,
      phone_ask: true,
      reply_like_person: true,
      multiple_public_reply_lines: true,
      message_versions: true,
      broadcasts: true,
      segments: true,
      past_comments: true,
      extra_delay: true,
      starter_questions: true,
      mark_seen: true,
      audit_log: false,
    },
  },
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
};

// ── Subscription ──
export const subscriptionSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    organization_id: { type: 'string' },
    plan_id: { type: 'string' },
    status: {
      type: 'string',
      enum: ['TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELED', 'PAUSED'],
      description: 'Possible values: TRIALING | ACTIVE | PAST_DUE | CANCELED | PAUSED',
      example: 'ACTIVE',
    },
    billing_cycle: {
      type: 'string',
      enum: ['monthly', 'yearly'],
      description: 'Possible values: monthly | yearly',
      example: 'monthly',
    },
    current_period_start: { type: 'string', format: 'date-time' },
    current_period_end: { type: 'string', format: 'date-time' },
    cancel_at_period_end: { type: 'boolean' },
    trial_end: { type: 'string', format: 'date-time', nullable: true },
    is_trial: {
      type: 'boolean',
      description:
        'An earlier 7-day trial still runs (`status` is `TRIALING`). New subscriptions never start a trial, so this is false for them.',
    },
    scheduled_change: {
      type: 'object',
      nullable: true,
      description:
        'A change waiting for the period end (null when none) — a move to a smaller plan, or yearly → monthly at the end of the paid year: the plan and the billing interval it moves to, and when. Every channel account stays.',
      properties: {
        plan_id: { type: 'string' },
        billing_cycle: {
          type: 'string',
          enum: ['monthly', 'yearly'],
          description: 'The billing interval the change moves to.',
        },
        change_at: { type: 'string', format: 'date-time' },
      },
      required: ['plan_id', 'billing_cycle', 'change_at'],
    },
    created_at: { type: 'string', format: 'date-time' },
    updated_at: { type: 'string', format: 'date-time' },
  },
};

export const subscriptionExample = {
  id: 'sub_w1r4x9k3m7n2p5q8a1b2c',
  organization_id: 'org_k7x9m2pqr4w8n1v3a1b2c',
  plan_id: 'pln_j5h8t3rwy6m1k9n2a1b2c',
  status: 'ACTIVE',
  billing_cycle: 'monthly',
  current_period_start: '2026-02-01T00:00:00.000Z',
  current_period_end: '2026-03-01T00:00:00.000Z',
  cancel_at_period_end: false,
  trial_end: null,
  is_trial: false,
  scheduled_change: {
    plan_id: 'pln_k2m8q4r6t1v3x5z7a1b2c',
    billing_cycle: 'monthly',
    change_at: '2026-03-01T00:00:00.000Z',
  },
  created_at: '2026-01-15T10:30:00.000Z',
  updated_at: '2026-02-01T00:00:00.000Z',
};

// ── Change preview (change-billing-and-team routes-final § 3.6, D9) ──
export const changePlanPreviewSchema = {
  type: 'object',
  description:
    'What change-plan would do with this plan and interval — nothing is changed. Amounts are two-place decimal strings in the workspace currency.',
  properties: {
    plan_id: { type: 'string', description: 'The target plan.' },
    billing_cycle: {
      type: 'string',
      enum: ['monthly', 'yearly'],
      description: 'The billing interval the change moves to.',
    },
    currency: { type: 'string', enum: ['INR', 'USD'], description: 'The workspace currency.' },
    direction: {
      type: 'string',
      enum: ['up', 'down', 'release'],
      description:
        '`up`: applies at once; `down`: waits for the period end; `release`: the current plan and interval again — takes a scheduled change back.',
    },
    takes_effect: { type: 'string', enum: ['now', 'period_end'] },
    takes_effect_at: { type: 'string', format: 'date-time' },
    amount_due_now: {
      type: 'string',
      description:
        'What is charged at once — a monthly → yearly move, prorated, as Stripe previews it; `0.00` when nothing is (a move down, a take-back, or a move up on the same interval, whose prorated difference Stripe adds to the next invoice).',
    },
    recurring_amount: {
      type: 'string',
      description: "The target plan's price per interval (`0.00` for Free).",
    },
  },
  required: [
    'plan_id',
    'billing_cycle',
    'currency',
    'direction',
    'takes_effect',
    'takes_effect_at',
    'amount_due_now',
    'recurring_amount',
  ],
};

export const changePlanPreviewExample = {
  plan_id: 'pln_j5h8t3rwy6m1k9n2a1b2c',
  billing_cycle: 'yearly',
  currency: 'INR',
  direction: 'up',
  takes_effect: 'now',
  takes_effect_at: '2026-02-10T09:15:00.000Z',
  amount_due_now: '22163.00',
  recurring_amount: '23988.00',
};

// ── Stripe webhook acknowledgement (protocol-owned 200) ──
// ── Plan access (owner decision D3: read-only mode for unpaid organizations) ──
export const planAccessSchema = {
  type: 'object',
  description:
    "The organization's plan access. `active`: a live plan — Free never ends (always for a personal organization, and for every organization while read-only mode is off). `grace`: a lapsed paid plan, writes allowed until `grace_ends_at`. `read_only`: a lapsed or cancelled paid plan since `grace_ends_at`.",
  properties: {
    state: {
      type: 'string',
      enum: ['active', 'grace', 'read_only'],
      description: 'Possible values: active | grace | read_only',
      example: 'grace',
    },
    grace_ends_at: {
      type: 'string',
      format: 'date-time',
      nullable: true,
      description:
        'When the grace ends (`grace`) or ended, i.e. when read-only began (`read_only`); null when `active`.',
    },
    trial_ends_at: {
      type: 'string',
      format: 'date-time',
      nullable: true,
      description: 'When the 7-day trial ends while it runs; null otherwise.',
    },
    plan: {
      type: 'object',
      nullable: true,
      description: 'The plan whose features apply; null only with no Free plan in the catalog.',
      properties: { id: { type: 'string' }, name: { type: 'string' } },
      required: ['id', 'name'],
    },
    features: {
      ...planSchema.properties.features,
      nullable: true,
      description: "That plan's typed features; null exactly when `plan` is.",
    },
    is_plan_choice_required: {
      type: 'boolean',
      description:
        'True while the subscription is on a switched-off plan (Starter, Growth, Pro): the organization is held to Free until it picks Creator or Studio.',
    },
  },
  required: [
    'state',
    'grace_ends_at',
    'trial_ends_at',
    'plan',
    'features',
    'is_plan_choice_required',
  ],
};

export const planAccessExample = {
  state: 'grace',
  grace_ends_at: '2026-10-31T09:30:00.000Z',
  trial_ends_at: null,
  plan: { id: 'pln_j5h8t3rwy6m1k9n2a1b2c', name: 'Creator' },
  features: planExample.features,
  is_plan_choice_required: false,
};

// ── Payment method (a card — Stripe-proxied, routes-final § 8.C.6) ──
export const paymentMethodSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', description: "Stripe's card id (`pm_…`)." },
    brand: { type: 'string' },
    last4: { type: 'string' },
    exp_month: { type: 'integer' },
    exp_year: { type: 'integer' },
    is_default: { type: 'boolean' },
  },
};

export const paymentMethodExample = {
  id: 'pm_1QExampleCardA1b2C3d4',
  brand: 'visa',
  last4: '4242',
  exp_month: 12,
  exp_year: 2030,
  is_default: true,
};

export const webhookReceivedSchema = {
  type: 'object',
  properties: { received: { type: 'boolean' } },
};

export const webhookReceivedExample = { received: true };

// ── Entitlement override (plan-gating close, P270) ──
export const entitlementOverrideSchema = {
  type: 'object',
  description:
    "One organization's override of a plan feature switch (`value` boolean), set by a global admin.",
  properties: {
    id: { type: 'string', description: '`ovr_…`' },
    organization_id: { type: 'string', description: '`org_…`' },
    key: {
      type: 'string',
      description: 'A plan switch (a channel feature key or `audit_log`).',
    },
    value: {
      type: 'boolean',
      description:
        'On or off. Only a row the previous release wrote for a retired limit key during the rollout may still show an integer; it limits nothing.',
    },
    expires_at: { type: 'string', format: 'date-time', nullable: true },
    is_active: { type: 'boolean', description: 'In force now (not past `expires_at`).' },
    reason: { type: 'string' },
    created_at: { type: 'string', format: 'date-time' },
    updated_at: { type: 'string', format: 'date-time' },
  },
  required: [
    'id',
    'organization_id',
    'key',
    'value',
    'expires_at',
    'is_active',
    'reason',
    'created_at',
    'updated_at',
  ],
};

export const entitlementOverrideExample = {
  id: 'ovr_a1b2c3d4e5f6g7h8i9j0k',
  organization_id: 'org_a1b2c3d4e5f6g7h8i9j0k',
  key: 'broadcasts',
  value: true,
  expires_at: '2026-12-31T00:00:00.000Z',
  is_active: true,
  reason: 'Support deal',
  created_at: '2026-11-26T12:00:00.000Z',
  updated_at: '2026-11-26T12:00:00.000Z',
};

// ── Entitlements (plan-gating close, P271) ──
export const entitlementsSchema = {
  type: 'object',
  description:
    "The active organization's entitlements: plan state, plan, features after overrides, usage counts, dates and the overrides in force.",
  properties: {
    state: planAccessSchema.properties.state,
    plan: planAccessSchema.properties.plan,
    features: {
      ...planSchema.properties.features,
      nullable: true,
      description: "The plan's typed features with the active overrides laid over them.",
    },
    limits: {
      type: 'object',
      properties: {
        direct_messages: {
          type: 'object',
          description: "This period's DMs — the count only; sending has no month limit.",
          properties: {
            used: { type: 'integer' },
            resets_on: {
              type: 'string',
              format: 'date',
              description:
                "When the DM count starts again — the next 1st, or the billing period's end with billing-period counting.",
            },
          },
          required: ['used', 'resets_on'],
        },
        channel_accounts: {
          type: 'object',
          description: 'The connected channel accounts — the count only; there is no account cap.',
          properties: { used: { type: 'integer' } },
          required: ['used'],
        },
      },
      description:
        'What the organization uses — counts only: no DM month limit, no account cap and no seats (a team has any number of members).',
      required: ['direct_messages', 'channel_accounts'],
    },
    trial_ends_at: planAccessSchema.properties.trial_ends_at,
    grace_ends_at: planAccessSchema.properties.grace_ends_at,
    is_plan_choice_required: planAccessSchema.properties.is_plan_choice_required,
    overrides: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          key: { type: 'string' },
          expires_at: { type: 'string', format: 'date-time', nullable: true },
        },
        required: ['key', 'expires_at'],
      },
    },
    sources: {
      type: 'object',
      description:
        'Where each value came from (change-plan-gates EN6), one entry per entitlement key — the 11 feature switches and `audit_log`: `override` (an active override set it), `plan` (the plan row carried it) or `default` (the registry default filled it — a switch the plan row lacks reads off).',
      additionalProperties: { type: 'string', enum: ['override', 'plan', 'default'] },
    },
  },
  required: [
    'state',
    'plan',
    'features',
    'limits',
    'trial_ends_at',
    'grace_ends_at',
    'is_plan_choice_required',
    'overrides',
    'sources',
  ],
};

export const entitlementsExample = {
  state: 'active',
  plan: { id: 'pln_j5h8t3rwy6m1k9n2a1b2c', name: 'Creator' },
  features: planExample.features,
  limits: {
    direct_messages: { used: 1240, resets_on: '2026-12-01' },
    channel_accounts: { used: 2 },
  },
  trial_ends_at: null,
  grace_ends_at: null,
  is_plan_choice_required: false,
  overrides: [{ key: 'broadcasts', expires_at: '2026-12-31T00:00:00.000Z' }],
  sources: {
    email_ask: 'plan',
    phone_ask: 'plan',
    reply_like_person: 'plan',
    multiple_public_reply_lines: 'plan',
    message_versions: 'plan',
    broadcasts: 'override',
    segments: 'plan',
    past_comments: 'plan',
    extra_delay: 'plan',
    starter_questions: 'plan',
    mark_seen: 'plan',
    audit_log: 'default',
  },
};

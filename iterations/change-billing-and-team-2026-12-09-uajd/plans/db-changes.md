# Data changes — change-billing-and-team-2026-12-09-uajd

Mode `brief` · Intake hash `073381e3a335` · 2026-12-09 · Baseline none (builds on the frozen B1,
`change-flowdm-no-limits-2026-12-08-rmdc`, on its branch).

| Change | Count | Tables |
| --- | --- | --- |
| NEW | 1 | `billing.plan_prices` |
| CHANGED | 4 | `tenancy.organizations` (currency), `billing.subscriptions` (scheduled interval), `auth.users` (activity time written), the user-summary reader (returns the activity time) |
| REMOVED | 0 | — (the plan's own price fields stop being read; they leave in a later release, like B1's release 2) |

## Overview

```mermaid
erDiagram
  plan["plan · CHANGED · billing.plans"] ||--o{ plan_price["plan_price · NEW · billing.plan_prices"] : "ADDED: priced in"
  organization["organization · CHANGED · tenancy.organizations"] ||--o{ subscription["subscription · CHANGED · billing.subscriptions"] : pays
  plan ||--o{ subscription : "is on"
  organization ||--o{ membership["membership · EXISTING · tenancy.memberships"] : has
  user["user · CHANGED · auth.users"] ||--o{ membership : "is"
  user ||--o{ session["session · EXISTING · auth.sessions"] : "signs in with"
```

## Stage 1 — prices

### plan_price · NEW · `billing.plan_prices`

- **Holds:** one price of one plan in one currency for one billing interval, with the payment
  provider's price for it. Four rows per paid plan (INR / USD × monthly / yearly); Free has none.
- **Table:** `billing.plan_prices` — global reference data like `billing.plans` (not organization-owned).
- **Sources:** `BRIEF.md` What changes 1, Rules (prices); decisions D1, D2.
- **Added:** the yearly amount is the whole year (as `plans.price_yearly` today); one **active** price
  per plan × currency × interval (pre-merge review RV-8, migration `20261209175348`): a price change
  switches the old row off and adds the new one, and the old row keeps its provider price for the
  webhook's price → plan lookup. A plain `plan_id` index serves the foreign key.
- **Open:** none (INR amounts are AMBER until the owner confirms them — D2).

```mermaid
erDiagram
  plan_price["plan_price · NEW · billing.plan_prices"] {
    bigint id PK "ADDED"
    string public_id "ADDED"
    bigint plan_id FK "ADDED → plan"
    string currency "ADDED: INR or USD"
    string billing_cycle "ADDED: MONTHLY or YEARLY"
    decimal amount "ADDED: the price for the whole interval"
    string stripe_price_id "ADDED: empty until the provider catalog has it"
    boolean is_active "ADDED"
    timestamp created_at "ADDED"
    timestamp updated_at "ADDED"
  }
```

### plan · CHANGED · `billing.plans`

- **Holds:** unchanged — the plan, its features and its provider product.
- **Replaced:** `price_monthly`, `price_yearly`, `currency`, `stripe_price_monthly_id` and
  `stripe_price_yearly_id` are no longer read: prices come from `plan_prices` (D1). They stay stored in
  this release and are copied into the USD rows; their removal is a later release.

```mermaid
erDiagram
  plan["plan · CHANGED · billing.plans"] {
    bigint id PK
    string public_id
    string name
    decimal price_monthly "CHANGED: no longer read (copied to plan_prices USD)"
    decimal price_yearly "CHANGED: no longer read (copied to plan_prices USD)"
    string currency "CHANGED: no longer read"
    string stripe_price_monthly_id "CHANGED: no longer read"
    string stripe_price_yearly_id "CHANGED: no longer read"
    jsonb features
    boolean is_active
  }
```

## Stage 2 — the workspace currency

### organization · CHANGED · `tenancy.organizations`

- **Holds:** the workspace's one currency, now INR **or** USD (today INR only, by a check).
- **Sources:** `BRIEF.md` Rules (currency); decisions D3, D4, D5.
- **Changed:** `currency` accepts INR and USD; it is set when the workspace is created, from the
  country of the address it was created from (India → INR, else USD), and never changes after.
  Existing rows are recomputed once: a workspace with a provider subscription → USD (what it pays
  today); otherwise its owner's latest sign-in place decides. The default becomes USD.

```mermaid
erDiagram
  organization["organization · CHANGED · tenancy.organizations"] {
    bigint id PK
    string public_id
    string currency "CHANGED: INR or USD, set at creation from its country (was INR only)"
  }
```

## Stage 3 — the interval switch

### subscription · CHANGED · `billing.subscriptions`

- **Holds:** adds the billing interval a scheduled change moves to, beside the scheduled plan.
- **Sources:** `BRIEF.md` What changes 2, Rules (interval switch); decisions D7, D10.
- **Added:** `scheduled_billing_cycle` — set with `scheduled_plan_id` when a yearly → monthly move
  waits for the end of the paid year; cleared with it. `billing_cycle` now also changes on an
  interval switch and follows the provider's price on sync.

```mermaid
erDiagram
  subscription["subscription · CHANGED · billing.subscriptions"] {
    bigint id PK
    bigint plan_id FK "→ plan"
    string billing_cycle "CHANGED: changes on an interval switch; kept in step with the provider"
    bigint scheduled_plan_id FK "→ plan"
    timestamp scheduled_change_at
    string scheduled_billing_cycle "ADDED: the interval a scheduled change moves to"
  }
```

## Stage 4 — last seen

### user · CHANGED · `auth.users`

- **Holds:** when the user was last active — the column exists and nothing writes it today.
- **Sources:** `BRIEF.md` What changes 4; decision D12.
- **Changed:** `last_active_at` is written when the user's sign-in is refreshed, at most once per
  five minutes; the user-summary reader the member list uses returns it.

```mermaid
erDiagram
  user["user · CHANGED · auth.users"] {
    bigint id PK
    string public_id
    timestamp last_active_at "CHANGED: written on sign-in refresh, throttled (was never written)"
  }
```

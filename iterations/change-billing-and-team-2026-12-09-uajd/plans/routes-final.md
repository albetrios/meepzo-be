# meepzo-be API — final routes for change-billing-and-team, sub-domain by sub-domain

Started from branch `feat/billing-and-team` at `7af0736` (B1 frozen). Shaped by
[`routes-final-template.md`](../../../docs/design-workflow/process/routes-final-template.md).

**Route review final — 2026-12-09.** Every sub-domain is confirmed (under the user's `/goal`
"decide yourself" — trial decision T4: all sub-domains reviewed at once, no stop).

## Legend

Paths are under `/api/v1`; `{x_id}` is a public id; **Gate** is the permission the caller needs;
**Idem** `req` = `X-Idempotency-Key` required; `*` = required. Amounts are decimal strings with two
places in the currency's major unit (as the plan list answers today); `billing_cycle` is `monthly` or
`yearly` on the wire.

## Sub-domains (in build order)

| # | Sub-domain | Folder (`src/domains/…`) | Paths | Routes changed / new | Builds on | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Plans | `billing/sub-domains/plan/` | `billing/plans` | 2 / 0 | — | **final (rev 1, confirmed 2026-12-09)** |
| 2 | Organization | `tenancy/sub-domains/organization/` | `tenancy/organization`, `tenancy/organizations` | 2 / 0 | — | **final (rev 1, confirmed 2026-12-09)** |
| 3 | Subscriptions | `billing/sub-domains/subscription/` (+ `stripe-webhook/` sync) | `billing/subscriptions` | 4 / 1 | 1, 2 | **final (rev 1, confirmed 2026-12-09)** |
| 4 | Sessions | `auth/sub-domains/auth-session/` | `auth/refresh` | 1 / 0 | — | **final (rev 1, confirmed 2026-12-09)** |
| 5 | Members | `tenancy/sub-domains/membership/` | `tenancy/organization/memberships` | 2 / 0 | 4 | **final (rev 1, confirmed 2026-12-09)** |
| 6 | Operations | — (configuration and runbooks) | — | 0 / 0 | — | **final (rev 1, confirmed 2026-12-09)** |

Domain total: **1 new route, 11 changed, 0 removed** — 1 adds prices to the plan reads; 2 lets the
workspace currency be INR or USD, set at creation; 3 charges in that currency, adds the interval to
change-plan and the preview; 4 records activity on refresh; 5 shows it and refuses own-role edits;
6 changes no route.

## Code layout and tables without routes

| Sub-domain | Table | Lives in | Written by |
| --- | --- | --- | --- |
| 1 | `billing.plan_prices` | `plan/` (folder root: schema + repository) | the migration and the plan seed; the provider catalog sync writes its provider price |

## Rules for every sub-domain

- **K1 — one money format.** Every amount on the wire is a two-place decimal string in the major unit
  of its `currency`; the payment provider's minor units (paise, cents) never reach a response.
- **K2 — one currency per workspace.** Every price a workspace is charged or shown in a preview is in
  its `currency`; nothing converts between currencies.
- **K3 — the interval on the wire is lowercase** (`monthly` / `yearly`); stored upper-case as today.
- **K4 — no new permission codes.** Every route keeps its gate; the preview takes change-plan's.

## Connections

```text
1) WHO POINTS AT WHOM
   billing.plans ◄──────── billing.plan_prices (plan_id)
   billing.plans ◄──────── billing.subscriptions (plan_id, scheduled_plan_id)
   tenancy.organizations ◄ billing.subscriptions (organization)

2) WHAT ONE ACTION SETS OFF
   POST tenancy/organizations ─► organization.currency from the creating address's country
   POST billing/subscriptions ─► price = plan_prices(plan, organization.currency, cycle)
   POST …/change-plan ─────────► monthly→yearly: provider price swap now (invoiced now)
                                 yearly→monthly: provider schedule at period end + scheduled_billing_cycle
   provider subscription event ► billing_cycle from the provider's price (any currency)   [webhook]
   POST auth/refresh ──────────► users.last_active_at (at most once per 5 minutes)
```

---

## 1. Plans — rev 1 (2026-12-09) — final

### 1.1 Decisions
D1 (a price table), D2 (INR amounts, AMBER), D6 (every price on every plan; public cache kept).
Today: `billing.plans` carries `price_monthly`, `price_yearly`, one `currency` (USD) and two provider
prices. After: amounts and provider prices come from `billing.plan_prices`; the plan's old fields are
no longer read (kept stored, copied to the USD rows).

### 1.2 Open questions
None. INR amounts AMBER until the owner confirms (D2).

### 1.3 Tables and relations
`billing.plan_prices` — `id`, `public_id` (prefix `pprc`), `plan_id` → `billing.plans` (RESTRICT),
`currency` (`INR` | `USD`), `billing_cycle` (`MONTHLY` | `YEARLY`), `amount` (≥ 0, the whole
interval), `stripe_price_id` (nullable, unique when set), `is_active`, `created_at`, `updated_at`.
Unique (`plan_id`, `currency`, `billing_cycle`). Global reference data like `billing.plans`: the same
row-security shape as `billing.plans` (readable by the application role, written by migrations and
the maintenance role). Seeded: Creator and Studio × INR/USD × monthly/yearly (8 rows); inactive
legacy plans get their USD rows only; Free none.

### 1.4 Permissions
Unchanged — both reads public.

### 1.5 Common to every route
Public, no auth; the shared public cache (5 minutes + ETag) and the in-process list copy stay.

### 1.6 Objects returned
Plan — unchanged fields (`price_monthly`, `price_yearly`, `price_yearly_per_month`, `currency` stay
USD) **plus** `prices`: `[{ currency, billing_cycle, amount, amount_per_month }]`, ordered INR before
USD, monthly before yearly; Free answers `[]`. Only active prices with a known amount are listed.

### 1.7 Routes
| # | Method | Path | Gate | Idem | Change |
| --- | --- | --- | --- | --- | --- |
| PL1 | GET | `/billing/plans` | public | – | adds `prices` |
| PL2 | GET | `/billing/plans/{plan_id}` | public | – | adds `prices` |

### 1.8 Request details
Unchanged.

### 1.9 Errors
Unchanged.

### 1.10 Rules worth knowing
The provider lookup by price (webhook) and the price pick (subscribe, change plan) read `plan_prices`;
the catalog sync (`db:seed:stripe-catalog`, test accounts only) creates one provider price per row
with the row's currency and a lookup key that includes the currency.

### 1.11 Code changes
`plan/plan-price.schema.ts` (new), `plan.repository.ts` (prices per plan, find by provider price),
`plan.service.ts` + serializer/types (`prices`), `plan.reference.seed.ts`, a migration (table, copy of
the USD prices and provider ids, INR rows), the Stripe catalog sync, `plan.factory.ts`, tests.

### 1.12 Nested sub-domains
None (`plan_prices` has no routes; it lives at the folder root).

---

## 2. Organization — rev 1 (2026-12-09) — final

### 2.1 Decisions
D3 (the creating address's country), D4 (fixed at creation), D5 (one-off recompute of existing rows).
Today: `currency` is forced to INR by a check. After: INR or USD.

### 2.2 Open questions
None. A route to change a currency before the first payment is out of scope (AMBER, D4).

### 2.3 Tables and relations
`tenancy.organizations.currency` — accepts `INR` and `USD` (check widened), default `USD`. Migration:
rows with a provider subscription → `USD`; others → `INR` when the owner's latest session place is
`IN`, else `USD`.

### 2.4 Permissions
Unchanged.

### 2.5 Common to every route
Unchanged.

### 2.6 Objects returned
Organization — `currency` is `INR` or `USD` (was always `INR`). Still server-set, never client-written.

### 2.7 Routes
| # | Method | Path | Gate | Idem | Change |
| --- | --- | --- | --- | --- | --- |
| OR1 | GET | `/tenancy/organization` | member | – | `currency` INR or USD |
| OR2 | POST | `/tenancy/organizations` | authenticated | req | sets `currency` from the creating address's country |

### 2.8 Request details
Unchanged — no new input; the country comes from the request's address through the existing offline
IP-to-place lookup (the auth container builds it once; the tenancy container receives it).

### 2.9 Errors
Unchanged.

### 2.10 Rules worth knowing
India → `INR`; any other country, a private address or no lookup file → `USD`. A personal workspace
(never subscribes) takes the default `USD`.

### 2.11 Code changes
`organization.constants.ts` (currencies, default, India's country code), `organization.schema.ts`
(check, default), `organization-provisioning.ts` / `organization.service.ts` / controller (the creating
address), the tenancy container wiring, a migration, tests.

### 2.12 Nested sub-domains
None.

---

## 3. Subscriptions — rev 1 (2026-12-09) — final

### 3.1 Decisions
D7 (monthly → yearly now and charged now; yearly → monthly at the end of the paid year), D8 (the
current plan and interval again = take back), D9 (the preview), D10 (the scheduled interval, the sync).

### 3.2 Open questions
None.

### 3.3 Tables and relations
`billing.subscriptions.scheduled_billing_cycle` (`MONTHLY` | `YEARLY`, nullable) — set only together
with `scheduled_plan_id`; cleared with it. `billing_cycle` changes on an interval switch and on sync.

### 3.4 Permissions
Unchanged; the preview takes `subscription:manage` (as change-plan).

### 3.5 Common to every route
Team workspaces; the organization rate limit; the paying plan gate on writes and on the preview.

### 3.6 Objects returned
Subscription — `scheduled_change` adds `billing_cycle` (the interval it moves to).
Change preview (new):
`{ plan_id, billing_cycle, currency, direction, takes_effect, takes_effect_at, amount_due_now, recurring_amount }`
— `direction` `up` | `down` | `release`; `takes_effect` `now` | `period_end`; `amount_due_now` is what
is charged at once (`0.00` when nothing is); `recurring_amount` is the new plan's price per interval.

### 3.7 Routes
| # | Method | Path | Gate | Idem | Change |
| --- | --- | --- | --- | --- | --- |
| SB1 | POST | `/billing/subscriptions` | subscription:manage | req | the price in the workspace currency |
| SB2 | POST | `/billing/subscriptions/{subscription_id}/change-plan` | subscription:manage | req | takes `billing_cycle` |
| SB3 | GET | `/billing/subscriptions/{subscription_id}/change-plan/preview` | subscription:manage | – | **NEW** |
| SB4 | GET | `/billing/subscriptions` | subscription:read | – | `scheduled_change.billing_cycle` |
| SB5 | GET | `/billing/subscriptions/{subscription_id}` | subscription:read | – | `scheduled_change.billing_cycle` |

### 3.8 Request details
SB2 body: `plan_id`* (as today), `billing_cycle` (optional, `monthly` | `yearly`; default the current
one), `keep_channel_account_ids` (accepted and ignored, as today). SB3 query: `plan_id`*,
`billing_cycle` (optional, default the current one).

### 3.9 Errors
SB2 / SB3: 400 (validation), 401, 403 (gate, plan gate), 404 (subscription or plan), 422
`plan_not_available_for_billing_cycle` (no active price for the workspace currency × interval —
reused key), 422 `subscription_required` / terminal subscription (as today); SB2 also 409
`subscription_change_in_progress` (as today).

### 3.10 Rules worth knowing
- Direction: a cycle change decides first — monthly → yearly is `up` (provider price swap now, the
  provider invoices at once because the interval changed); yearly → monthly is `down` (a provider
  schedule at period end, no proration, records `scheduled_plan_id` + `scheduled_billing_cycle`);
  with the same cycle, today's rule (cheaper → down at period end, else up now).
- The current plan and cycle again → `release` (takes back a scheduled change).
- The preview asks the provider for the invoice the change would make, changes nothing, and answers
  `amount_due_now` from it; a `down` or `release` previews `0.00` due now.
- Subscribe picks the row for the workspace currency × the chosen interval; a missing provider price
  answers 422 as today.
- The provider sync writes `billing_cycle` from the provider's price and clears a scheduled change
  that has taken effect.

### 3.11 Code changes
`subscription.dto.ts` (cycle on change-plan, preview query), validator, controller, routes (+ schema
doc), `subscription.service.ts` (price pick by currency, direction with cycle, preview),
`subscription-plan-change.util.ts`, the schema + a migration, serializer/types, the payment port +
Stripe provider + client (preview), the fake provider, `stripe-webhook.service.ts` (cycle on sync),
locale keys, `docs/routes.txt`, OpenAPI, tests (unit, integration, contract).

### 3.12 Nested sub-domains
None.

---

## 4. Sessions — rev 1 (2026-12-09) — final

### 4.1 Decisions
D12. Today: refresh rotates the session and stamps the session's activity; the user's own activity
time is never written. After: refresh also writes the user's `last_active_at`, at most once per
5 minutes.

### 4.2 Open questions
None.

### 4.3 Tables and relations
`auth.users.last_active_at` (exists, nullable) — written; no schema change.

### 4.4–4.9
Permissions, common rules, objects, request details and errors unchanged. Route: AU1 `POST /auth/refresh`
(behaviour only).

### 4.10 Rules worth knowing
The write is skipped when the stored time is younger than the window (a guarded update); a failed
write never fails the refresh. The write respects the users table's row security (the user's own
context).

### 4.11 Code changes
`auth-session.service.ts` / `auth.service.ts` (refresh), the user repository or a guarded writer, a
policy constant (`LAST_ACTIVE_WRITE_INTERVAL_SECONDS = 300`) in `src/POLICIES.md`, tests.

### 4.12 Nested sub-domains
None.

---

## 5. Members — rev 1 (2026-12-09) — final

### 5.1 Decisions
D11 (own role), D12 (last seen).

### 5.2 Open questions
None.

### 5.3 Tables and relations
No table change. The user-summary reader (`auth.resolve_user_summaries_by_ids`) also returns
`last_active_at` (a migration recreates it and its grants).

### 5.4 Permissions
Unchanged.

### 5.5 Common to every route
Unchanged.

### 5.6 Objects returned
Membership — its embedded `user` adds `last_active_at` (ISO time or null).

### 5.7 Routes
| # | Method | Path | Gate | Idem | Change |
| --- | --- | --- | --- | --- | --- |
| MB1 | GET | `/tenancy/organization/memberships` | membership:read | – | `user.last_active_at` |
| MB2 | PATCH | `/tenancy/organization/memberships/{membership_id}` | membership:update | – | own-role refusal |

(`GET …/memberships/{membership_id}` shares the serializer and carries the field too.)

### 5.8 Request details
Unchanged.

### 5.9 Errors
MB2: 403 reason `own_role_fixed` (new key `errors:cannotChangeOwnRole`) when the caller's own
membership's role list would change and the caller is not the owner.

### 5.10 Rules worth knowing
Sending one's own current roles (same set) alongside other fields is not a change and passes. API
keys are not members. The owner's main role stays fixed (existing rule); the owner's extra roles stay
editable by the owner.

### 5.11 Code changes
`membership.service.ts` (self check), locale keys (`en`, `es`), the route description, the
user-summary migration, `membership.repository.ts` / types / serializer (`last_active_at`), tests
(unit, integration, security).

### 5.12 Nested sub-domains
None.

---

## 6. Operations — rev 1 (2026-12-09) — final

### 6.1 Decisions
D13. The lapsed-plan read-only switch is on in production through the hosted production environment
(production environment file + `pnpm github:sync production`); the schema default stays off.

### 6.2–6.9
No route, table, permission or error change.

### 6.10 Rules worth knowing
Setting the hosted value is an outside write: it is prepared here and done by the owner, or by Claude
only after the owner's yes.

### 6.11 Code changes
`docs/deployment/runbooks/environment-variables.md` (production column → on), `docs/deployment/launch-checklist.md`,
`plans/pending-and-deferred.md` (the exact command).

### 6.12 Nested sub-domains
None.

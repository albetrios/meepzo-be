# FlowDM API — final routes, sub-domain by sub-domain (change-flowdm-no-limits, release 1)

**Route review final — 2026-12-08.** Every sub-domain is confirmed (D35); the build follows these routes.

Started on branch `change/flowdm-no-limits` from `main` 5a3cd47, 2026-12-08. Release **1 of 2** (D12).
B1 adds no table, no column and no route; it removes limits, a trial, seats and one route. Most
sections therefore say "None" or "No change".

### Legend

Paths are under `/api/v1`; `{x_id}` is a public id. **Gate** is the permission the caller needs;
**Plan gate** is the route's plan-gate declaration (`limit:*`, `feature:*`, `read_only` or
`open: '<reason>'`). **Idem** `req` = `X-Idempotency-Key` header required. **Today → after** is what the
code does on 5a3cd47 and what it does once the row is built. `RC-n` = the row in
[route-changes.md](route-changes.md); `WC-n` = the row in [worker-changes.md](worker-changes.md); `D-n` =
[decisions.md](decisions.md); `Rn` = the ROUTE row in [KICKOFF.md](../KICKOFF.md); Dev A = a Developer A
folder (D10: minimal edits allowed, each listed as a code change).

### Sub-domains (in build order)

| # | Sub-domain | Folder (`src/domains/…`) | Paths | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Plan | `billing/sub-domains/plan/` | `/billing/plans` | 2 | — | **final (rev 1, confirmed 2026-12-08)** |
| 2 | Entitlement | `billing/sub-domains/entitlement/` | `/billing/entitlements`, `/billing/entitlement-overrides`, the organization context (`/auth/me/context`, `/auth/switch-to-*`) | 6 | 1 | **final (rev 1, confirmed 2026-12-08)** |
| 3 | Subscription | `billing/sub-domains/subscription/` | `/billing/subscriptions` (+ `change-plan`, `cancel`, `resume`) | 6 | 1, 2 | **final (rev 1, confirmed 2026-12-08)** |
| 4 | Stripe webhook | `billing/sub-domains/stripe-webhook/` | `/billing/webhook` (Stripe-sent) | 1 | 3 | **final (rev 1, confirmed 2026-12-08)** |
| 5 | Membership | `tenancy/sub-domains/membership/` | `/tenancy/organization/memberships` (+ `restore`, `invitation/resend`), `/tenancy/membership-invitations` (`accept`, `decline`) | 6 | 2, 3 | **final (rev 1, confirmed 2026-12-08)** |
| 6 | Organization (audit log) | `tenancy/sub-domains/organization/` | `/tenancy/organization/audit-logs` | 0 (release 2) | 2 | **final (rev 1, confirmed 2026-12-08)** |
| 7 | Channel account (Dev A) | `app/sub-domains/channel-account/` | `/app/social/channel-accounts` (+ `pause`, `resume`, `capabilities`; `activate` removed) | 5 + 1 removed | 2, 3 | **final (rev 1, confirmed 2026-12-08)** |
| 8 | Channel connection (Dev A) | `app/sub-domains/channel-connection/` | `/app/social/channel-connections` (+ `accounts`, `callback`, `shared-assets`, `connect-options`) | 4 | 2, 7 | **final (rev 1, confirmed 2026-12-08)** |
| 9 | Instagram sending (Dev A) | `app/sub-domains/instagram-sending/` | `/app/social/instagram/accounts/{channel_account_id}/sending-status`, `/app/usage` | 2 | 2, 7 | **final (rev 1, confirmed 2026-12-08)** |
| 10 | Automation (Dev A) | `app/sub-domains/automation/` (+ `automation-outcome/`) | `/app/automations/{automation_id}/go-live`, `…/failed-messages/retry` | 2 | 2, 9 | **final (rev 1, confirmed 2026-12-08)** |
| 11 | Broadcast | `app/sub-domains/broadcast/` | `/app/broadcasts/{broadcast_id}/send` | 1 | 2, 9 | **final (rev 1, confirmed 2026-12-08)** |
| 12 | Contact | `app/sub-domains/contact/` | `/app/contacts/{contact_id}/failed-messages/retry` | 1 | 2, 9 | **final (rev 1, confirmed 2026-12-08)** |
| 13 | Notification (Dev A) | `notify/sub-domains/notification/` + `src/shared/constants/notification.constants.ts` | `/users/me/notification-preferences` | 2 | 9 | **final (rev 1, confirmed 2026-12-08)** |

Total: **39 routes** — 38 changed, 1 removed, 0 new. Plan 2 (features lose the two limit keys) ·
Entitlement 6 (limits leave the entitlement and context answers; overrides refuse the two keys and take
`audit_log`) · Subscription 6 (trial flag and picker ignored; seats leave the answers) · Stripe webhook 1
(no kept accounts, one seat) · Membership 6 (no seat refusal; 3 of them wording only) · Channel account
5 + 1 removed (`activate`: nothing is held back, so nothing to swap in) · Channel connection 4 (no count on
connect; `plan_room` leaves the answers) · Instagram sending 2 (usage shows DMs used only; no limit stops)
· Automation 2 (go-live without the month; the retry gate opens) · Broadcast 1 · Contact 1 · Notification
2 (the kind `direct_message_limit` goes) · Organization 0 in release 1 (RC-18 reserved for release 2).

### Code layout and tables without routes

No folder is added or moved. One route goes (sub-domain 7). The tables below have no routes of their own
and are touched by this release:

| Sub-domain | Table | Lives in | Written by | Release 1 |
| --- | --- | --- | --- | --- |
| 3 | `billing.trial_accounts` | `subscription/` | the subscription service (trial start), the connect step (accounts connected during a trial) | no new trial; an account connected during a trial still running is recorded as today (D6); dropped in release 2 (D17) |
| 9 | `app.message_month_counts` | `instagram-sending/` | the send claim | still written every DM (K6); never compared with a limit |
| 9 | `app.instagram_send_stops` | `instagram-sending/` | the send lanes | no new `plan_limit` stop; open ones ended by the month wake (WC-4, D27) |

### Rules for every sub-domain (K1–K8)

- **K1 Two releases (D12).** Release 1 never removes a stored key, column, table or allowed value that the
  running code still reads strictly; production migrates before rollout.
- **K2 Developer A's folders (D10).** Minimal edits are allowed; nothing is sent to Developer A; every
  edit is a code change here and a line in `AS-BUILT.md`. `automation.validator.ts` is never changed.
- **K3 History values stay (D21).** `plan_limit` and `plan_downgrade` stay allowed in history checks and
  reason lists; nothing writes them.
- **K4 Removed request fields (D13).** `is_trial` and `keep_channel_account_ids` are accepted and ignored
  for one release.
- **K5 Plan-gate declarations.** A route whose only gate was a removed limit (`limit:message_month_limit`,
  `limit:channel_accounts_max`, `limit:seats`) declares `{ open: '<reason>' }` — the declaration type and
  `plan-gate-coverage.global.test.ts` require one; the `limit:` gate kind goes with its last key.
- **K6 Keep counting DMs.** `app.message_month_counts`, its writers and its 13-month retention stay; nothing
  blocks on the count.
- **K7 Each row moves its mirrors** (be-change-completeness-guard): its tests, locale keys (en + es),
  OpenAPI response-map sources, overviews and system narratives, reference docs, `docs/routes.txt` and
  agent-os mentions.
- **K8 Shared code touched.** `src/infrastructure/queue/worker-runtime/worker-registration.registry.ts` (the send-claim
  gate, job gates, the seat-sync worker), the scheduler (the month-notice check stops being scheduled — its job name and declaration stay one release as a no-op, D34 — and the seat reconcile goes; the
  month wake stays in release 1), `src/infrastructure/database/resource-quota-lock.util.ts` (`MESSAGE_MONTH_LIMIT` and
  `MEMBERSHIP_SEAT` go; `CHANNEL_ACCOUNT_LIMIT` stays — the token check uses it), `src/shared/errors/app.error.ts` (the
  `resets_on`, `plan_room`, `limit` and `used` fields — their only producer is the entitlement refusal), the error handler. These put the Close on the full suite.

### Connections

```text
1) WHERE EACH LIMIT WAS READ (today)            plan features ──► entitlement ──► reader

   message_month_limit ──► send claim (every lane) · broadcast send · go-live / resume
                           · retry gates · usage read · month notices · weekly summary
   channel_accounts_max ─► connect pick · move-down pick · activate swap · plan_room / is_in_plan
   seats (members) ──────► invite · reactivate · restore · Stripe quantity (create, sync, reconcile)
   trial ────────────────► subscribe (is_trial) · Stripe trial · trial record · trial-ending notice

2) AFTER RELEASE 1

   message_month_limit ──► (none)   the count is still written; the month wake only drains
   channel_accounts_max ─► (none)
   seats ────────────────► Stripe quantity = 1 (create, scheduled change; one-off reset WC-13)
   trial ────────────────► (none for new subscriptions)   running trials end as today
   audit_log (new) ──────► registered, off, overridable   gate in release 2

3) WHAT ONE DEPLOY SETS OFF

   migrate (switches on for Free + retired plans) ──► rollout ──► WC-6 / WC-4 release held accounts, lanes (≤ 15 min)
                                                               └─► WC-13 Stripe seats → 1 (owner runs, dry run first)
```

---

## 1. Plan — final (rev 1, confirmed 2026-12-08)

Code: the **`plan` sub-domain folder** — `src/domains/billing/sub-domains/plan/` (with `seed/`), plus one new billing migration in `migrations/`.

The global plan catalog (`billing.plans`): prices, `has_priority_support` and one on / off switch per feature, read by every
plan decision through `parsePlanRow` and answered by the two public plan routes. B1 turns four switches on for Free (and the
three switched-off rows that carry Free's features), makes the plan read accept a row without the two limit keys, registers
`audit_log` as a known switch (off everywhere in release 1), and drops the seat-ceiling read. Nothing is stripped from stored rows.

### 1.1 Decisions (whole sub-domain)

| # | Decision (today → after) | Lands |
| --- | --- | --- |
| PL1 | **Free gets four switches**: today Free has `multiple_public_reply_lines`, `message_versions`, `past_comments`, `extra_delay` off (`FREE_PLAN_FEATURES`, `seed/plan.reference.seed.ts:36-45`; stored by migrations `20261124060244` + `20261126150200`) → on for Free and for Starter, Growth and Pro, which carry Free's features (seed `:86-106`, P80). Only `email_ask`, `phone_ask`, `reply_like_person` stay behind Creator; Creator and Studio are not touched. Written by a new forward-only migration shaped like `20261126150200` (the seed inserts `ON CONFLICT DO NOTHING`, seed `:140`, so only a migration reaches a hosted database); `FREE_PLAN_FEATURES` says the same and `plan-catalog-migration.unit.test.ts` pins seed = migrations. `PRO_PLAN_FEATURE_KEYS` (`plan.constants.ts:6-16`) keeps its nine keys — "PRO" is a label, Free simply turns four on, as change-plan-gates P13 did for `broadcasts` / `segments`. Other option: shrink the PRO list to the three Creator-only keys (changes the seed helper's meaning and a Developer A test for no gain). | job 4–5, D18, R1 · `data.plan-switch-values` |
| PL2 | **No notice when Free gains features**: the migration emits nothing; the next plan read sees the new values (as P13). | D19, R1 |
| PL3 | **Tolerant read of the two limit keys**: today `planFeaturesSchema` is `.strict()` at both levels and requires `message_month_limit` and `channel_accounts_max` (`plan.types.ts:21-28`); a row without them throws in `parsePlanFeaturesWithDefaults` (`plan-features.util.ts:33-51`, read by `parsePlanRow`, `plan.repository.ts:17-21`, and the plan-access query) → the read accepts a row with or without them and stays strict for every other key. The **write shape** (the seed's `seedPlans` parse, seed `:138`, and the test plan factory) keeps both keys with today's numbers, because `chk_plans_features` (`plan.schema.ts:79-82`) requires them until release 2. Each key leaves the **parsed** features — and so every answer and every reader — in the row that removes its last reader: `message_month_limit` in R2, `channel_accounts_max` in R3 (`PLAN_CHANNEL_ACCOUNTS_MAX_LIMIT`, `plan.constants.ts:50`, then bounds only the write shape, until release 2). Why: release 2's migration strips the keys while release-1 code is still running (migrations run before rollout). Other option: strip them in release 1 — the old code then fails every plan read during the rollout (D12). | D12, K1, R1 (R2, R3) · `data.plan-limit-keys-tolerated` |
| PL4 | **`audit_log` is a known switch, off**: today `feature_switches` is strict over the 11 `PLAN_FEATURE_KEYS` (`plan.constants.ts:29-33`, `plan.types.ts:8-10`), so a row carrying `audit_log` throws → a separate core switch list (`audit_log`) joins the switch shape; the read fills it with the switch default, off, like any switch a row lacks (P19, it shows in `defaultedKeys`); no row and no seed writes it in release 1. Not added to `PLAN_FEATURE_KEYS`: `channel-account-capabilities.constants.unit.test.ts:22-31` (Developer A) pins that set to the channel features. Why now: release 2 writes `audit_log: true` into Studio while release-1 code runs, so release 1 must already read the key. Studio's value and the gate are release 2. Other option: one data write after the release-1 rollout (D26, breaks "billing changes ship only as migrations", AC-11.14). **Confirm at approval (D26).** | job 6 part 1, D26, R1 · `data.audit-log-switch` |
| PL5 | **Seat-ceiling read goes**: `findFreePlanSeatCeiling` (`plan.repository.ts:85-105`) and `PlanService.getFreePlanSeatCeiling` (`plan.service.ts:56-67`) serve only subscription's seat ceiling (3, SB3) → deleted; `seedPlans` stops taking `included_seats` (seed `:123`, `:137`). The `included_seats` column and `chk_plans_included_seats` (`plan.schema.ts:39`, `:74-77`) stay until release 2. | job 8, D15, R4 |
| PL6 | **Prices and plan text**: verify only — Free $0 (monthly only), Creator $29 / $276 (`price_yearly_per_month` 23.00), Studio $79 / $756 (63.00) (seed `:72-85`, `yearlyPricePerMonth` in `plan.service.ts`) match the prototype; `description` stays `NULL` — the frontend builds the feature list from `features` (D8). Backend copy loses its limit wording: the list route's description (`plan.routes.ts:24` names "the monthly message limit, the connected-account limit"), the OpenAPI plan example (`tooling/openapi/response-map/schemas/billing.ts:20-55`), `plan.overview.md:13-16` and the seed comments (seed `:25-61`). Stripe price ids are unchanged (live by hand, P37). | job 9, D8, R8 |

### 1.2 Open questions

None blocking. Confirm at approval: PL4 (D26 — `audit_log` registered off in release 1, turned on for Studio in release 2).

### 1.3 Tables and relations

| Table | Holds | B1 change |
| --- | --- | --- |
| `billing.plans` | the global catalog (no organization column; RLS forced, so data migrations use the `NO FORCE` / `FORCE` bracket) | data only: four switches on for Free, Starter, Growth, Pro (PL1). `features` keeps both limit keys and `chk_plans_features` is unchanged; `included_seats` stops being read (PL5) |

| Switch | Free today | Free after | Creator, Studio |
| --- | --- | --- | --- |
| `email_ask`, `phone_ask`, `reply_like_person` | off | off | on |
| `multiple_public_reply_lines`, `message_versions`, `past_comments`, `extra_delay` | off | **on** | on |
| `broadcasts`, `segments`, `starter_questions`, `mark_seen` | on | on | on |
| `audit_log` (new, PL4) | — | off (default) | off (default); Studio on in release 2 |

Pointing at `billing.plans`: `billing.subscriptions.plan_id` and `scheduled_plan_id` (3), `billing.trial_accounts.plan_id` (3) — unchanged.

### 1.4 Permissions

None — both routes are public. No change.

### 1.5 Common to every route

| Item | Value |
| --- | --- |
| Base | `/api/v1/billing` |
| Auth | none (public, `PUBLIC_READ_RATE_LIMIT`) |
| Caching | the list answers from a 60 s in-process memo (`plan-catalog-memo.ts`) with `Cache-Control: max-age=300` — after the deploy a browser may show the old features for up to five minutes |
| Success | `200 { data, meta }`; the list is one page |

### 1.6 Objects returned

**Plan**: `id`, `name`, `description` (null), `price_monthly`, `price_yearly`, `price_yearly_per_month`, `billing_cycles`, `currency`,
`is_active`, `features`, `created_at`, `updated_at`. `features` after B1: `has_priority_support` and `feature_switches` (the 11 switches
plus `audit_log`); `message_month_limit` leaves in R2 and `channel_accounts_max` in R3.

The same `features` object is answered by `plan_access.features` on `GET /auth/me/context` and the two organization switches
(`serializePlanAccess`, `subscription.serializer.ts:123-131`), by `GET /billing/entitlements` (2) and carried in the internal
plan-change event (3) — each changes with it.

### 1.7 Routes

| # | Method | Path | Gate | B1 change | Row |
| --- | --- | --- | --- | --- | --- |
| 1 | GET | `/api/v1/billing/plans` | public | `features`: Free's four switches on (R1, data), `feature_switches.audit_log` added (R1), `message_month_limit` gone (R2), `channel_accounts_max` gone (R3); description without limits | R1–R3, R8 |
| 2 | GET | `/api/v1/billing/plans/{plan_id}` | public | the same `features` change for one active plan | R1–R3 |

### 1.8 Request details

No change — no body, `plan_id` as today.

### 1.9 Errors

None removed or added. A stored row with an unknown key still fails its read loudly (AC-11.2); only the two limit keys become optional.

### 1.10 Rules worth knowing

- `chk_plans_features` is unchanged in release 1: every stored row keeps both limit keys with today's numbers (1,000 / 10,000 / 50,000; 1 / 3 / 10), which nothing reads after R3. Release 2 strips them and rewrites the check.
- The four switches go on in the migration step, before the new code rolls out (D12): Free can use past comments, versions and the extra delay at once; Free's public replies still send line 1 only until R5's sender code is live (sub-domain 9, D11).
- A live organization override set to `false` on one of the four keys keeps that switch off for its organization — Operations runs the override check before the release-1 deploy (D23, `quality.override-check-before-deploy`).
- The release-1 acceptance searches (R8) still find `message_month_limit` and `channel_accounts_max` in the write shape, the seed values, `chk_plans_features`, the override check list (2) and the migrations — all removed in release 2.

### 1.11 Code changes (whole sub-domain)

| # | Row | Change | Moves with it |
| --- | --- | --- | --- |
| PLC1 | R1 | PL3, PL4: `plan.types.ts` — the read accepts the two limit keys as optional (still passed through until R2 / R3); the switch shape = `PLAN_FEATURE_KEYS` + the core list; a write shape (read shape + both limit keys required) for `seedPlans` and the test plan factory, which fills the two keys with Free's numbers when a test passes features without them (`src/tests/factories/plan.factory.ts:38`). `plan.constants.ts` — the core switch list (`audit_log`) and an all-switches key type. `plan-features.util.ts` — fills core switches too, in registry order after `mark_seen`. `parsePlanRow` remarks; `PlanAccessPlan.defaulted_keys` / `PlanAccess.defaultedKeys` take the wider key type (`subscription.types.ts:146-148`, `:212-213`) | tests: `plan-features.unit.test.ts` (a row without limit keys parses; `feature_switches.audit_log` parses; a top-level `audit_log` and an unknown switch still throw), `plan-features.util.unit.test.ts` (`audit_log` defaulted), `plan.repository.db.unit.test.ts`; OpenAPI `planSchema` features (`schemas/billing.ts:20-55`); `plan.overview.md` |
| PLC2 | R1 | PL1, PL2: new `migrations/<next prefix>_billing_free_plan_reply_lines_versions_comments_delay.sql` — `NO FORCE` bracket on `billing.plans`; `features = jsonb_set(features, '{feature_switches}', (features -> 'feature_switches') \|\| '{"multiple_public_reply_lines": true, "message_versions": true, "past_comments": true, "extra_delay": true}')`; `updated_at = GREATEST(now(), created_at)`; `WHERE name IN ('Free', 'Starter', 'Growth', 'Pro') AND NOT … @> …` (idempotent, forward-only). `FREE_PLAN_FEATURES` turns the four on; its comment | `plan-catalog-migration.unit.test.ts` (reads the new file too: exactly these four, exactly these rows); `plan-features.unit.test.ts` (`onForFree`); tests that used Free as the "switch off" plan re-aimed with a `false` override or a test plan: `channel-account-feature-check.service.unit.test.ts:146-158` (Developer A, K2), `automation-backfill.integration` (`past_comments`), `instagram-account-settings.integration` (`extra_delay`), `entitlement-snapshot.util.unit.test.ts`, `entitlement-override.util.unit.test.ts`, `entitlement-override.integration`, `instagram-plan-change.integration`, `src/tests/e2e/plan-move-down.e2e.test.ts`; OpenAPI plan example |
| PLC3 | R2 | PL3: `message_month_limit` leaves the parsed features (still accepted in a stored row, still written by the seed) | `plan-features.unit.test.ts` (no longer pins it in the read); route description `plan.routes.ts:24`; OpenAPI plan schema and example; `route-examples.json` |
| PLC4 | R3 | PL3: `channel_accounts_max` leaves the parsed features; `PLAN_CHANNEL_ACCOUNTS_MAX_LIMIT` stays for the write shape only (the override bounds, its other reader, go in ENC4) | as PLC3 |
| PLC5 | R4 | PL5: delete `findFreePlanSeatCeiling`, `getFreePlanSeatCeiling` and `seedPlans`' `included_seats` input; the test plan factory's `includedSeats` (`src/tests/factories/plan.factory.ts:41`) | `plan.repository.db.unit.test.ts:82-106`, `plan.service.unit.test.ts`, `subscription.service.seats.unit.test.ts` (deleted in SBC3) |
| PLC6 | R8 | PL6: verify the prices (seed, migration `20261124060244`, the live `GET /billing/plans` answer); sweep backend copy for limit wording; `plan.overview.md`; regenerate OpenAPI (`pnpm docs:check`); `docs/routes.txt` unchanged | `docs/reference/api/frontend-auth-guide.md:170` example features |

Release 2 follow-ups (not in this iteration): strip `message_month_limit` and `channel_accounts_max` from stored rows and rewrite
`chk_plans_features`; drop `included_seats` and `chk_plans_included_seats`; `audit_log: true` for Studio (migration + seed).

### 1.12 Nested sub-domains

None — `seed/` is a layer folder, not a nested sub-domain.

---

## 2. Entitlement — final (rev 1, confirmed 2026-12-08)

Code: the **`entitlement` sub-domain folder** — `src/domains/billing/sub-domains/entitlement/`, plus one new billing migration.

The entitlement is billing's one answer to "what may this organization do": a registry of keys (11 switches, the limits
`message_month_limit` and `channel_accounts_max`, and `seats`), a snapshot built from the one plan read with the support
overrides laid over it, the five plan refusals, and `GET /billing/entitlements`. B1 adds the `audit_log` switch, removes the
three limit keys one row at a time (R2, R3, R4) with their refusals and answer fields, and makes the override read survive
the retired keys. Nothing here is plan-gated more than today.

### 2.1 Decisions (whole sub-domain)

| # | Decision (today → after) | Lands |
| --- | --- | --- |
| EN1 | **Limit keys leave the registry, one per row.** Today `ENTITLEMENT_REGISTRY` = the 11 switches + `message_month_limit` (metered) + `channel_accounts_max` (cap) + `seats` (core cap) (`entitlement.constants.ts:40-110`); `limit()` reads a ceiling (`entitlement-snapshot.util.ts:119-127`); seats come from `planAccess.seatLimit` (`:30-34`). After: `message_month_limit` goes in R2, `channel_accounts_max` (with `ENTITLEMENT_OVERRIDE_LIMIT_KEYS`, `EntitlementOverrideLimitKey`, `:80-82`, `:127-132`) in R3, `seats` in R4 — and with the last one `ENTITLEMENT_LIMIT_KEYS`, `EntitlementLimitKey`, `limit()`, the kinds `cap` / `metered` and the `limit:` gate kind (`entitlement.types.ts:19-22`, `src/fastify.d.ts:28-31`, `plan-gate-coverage.global.test.ts:34`) (K5). Each key goes when its last reader goes (sub-domains 7–10 and 5 in the same row). | jobs 1, 3, 8; D15; R2, R3, R4 |
| EN2 | **`audit_log` is a registry switch.** Today there is none. After: `{ key: 'audit_log', kind: 'switch', product: 'core', default: false, overridable: true }`, read from the plan's core switch list (Plan PL4); `can()` answers it; `sources` names it. `entitlementOverridePlanChange` compares only `PLAN_FEATURE_KEYS` (`entitlement-override.util.ts:130-132`), so an `audit_log` override turned off would read as `upgraded` → it compares every switch. Nothing gates on it in release 1 (sub-domain 6). | job 6, D16, D26, R1 · `data.audit-log-switch` |
| EN3 | **The override key check is a stored list, not the registry.** Today `chk_organization_entitlement_overrides_key` is derived from `ENTITLEMENT_OVERRIDE_KEYS` (`entitlement-override.schema.ts:80-83`; stored by `20261126120000_…overrides.sql:39`, 13 keys). After: a fixed `ENTITLEMENT_OVERRIDE_STORED_KEYS` (the 11 switches, `audit_log`, and the two retired limit keys — 14) drives the Drizzle check, and the R1 migration replaces the constraint with it. The keys an admin may **set** follow the registry: 14 after R1, 13 after R2, 12 after R3. Why: the registry shrinks in R2 / R3 while the stored check must keep the old keys for the running code (K1). Other option: keep deriving it — the Drizzle check and the database would differ until release 2. | D12, D26, R1 |
| EN4 | **Retired-key override rows.** Today the plan read parses every not-deleted override strictly — an unknown key throws for the whole organization (`entitlement-override.util.ts:59-71`, query `subscription.repository.ts:404-416`, expired rows included). After: the R1 migration soft-deletes every not-deleted `message_month_limit` / `channel_accounts_max` row (expired ones too), and the read skips a retired-key row with a warning instead of throwing (any other unknown key still throws). Why both: during the rollout the old code can still write such a row after the migration ran. Other option: the migration alone (one row written in the rollout window would break that organization's every plan read). | D12, D23, R1 · `data.override-rows-removed-keys` |
| EN5 | **Override values are switches only.** Today `value` is `z.union([z.boolean(), z.number().int()])` (`entitlement.dto.ts:43`) refined by `entitlementOverrideValueSchema` (`entitlement-override.util.ts:33-38`: boolean for a switch, the plan limit's bounds for a limit), and `applyEntitlementOverrides` has a limit branch (`:100-108`). After R3: `key` = the settable switches, `value` = `z.boolean()`; the value schema, the limit branch and `validation.entitlementOverrideValueInvalid` go. `chk_organization_entitlement_overrides_value` (boolean or number) stays until release 2. | D13, R3 |
| EN6 | **Three refusals go.** Today `buildPlanRefusal` has five reasons (`entitlement-refusal.util.ts:5-10`, `:68-90`). After: `message_month_limit_reached` (R2), `plan_account_limit` with its `plan_room` (R3), `seat_limit_reached` (R4) go; `organization_read_only` and `plan_lacks_feature` stay. Their locale keys go (en + es `errors.json:402`, `:246`, `:267`), and the error field kinds only they use leave `APP_ERROR_FIELD_KINDS` (`src/shared/errors/app.error.ts:52-66`): `resets_on` (R2), `plan_room` (R3), `limit` and `used` (R4) — no other producer sets them (searched `withFields`). `upgrade_required` stays. | jobs 1, 3, 8; K8; R2–R4 |
| EN7 | **`GET /billing/entitlements` answers usage, not limits.** Today `limits` = `direct_messages {used, limit, resets_on}`, `channel_accounts {used, limit}`, `seats {used, limit}` (`entitlement.serializer.ts:64-75`), plus `trial_ends_at` (`:76`) and `sources` for every registry key (`:83`). After: `direct_messages {used, resets_on}` (R2, D9), `channel_accounts {used}` (R3 — the same count route 64 keeps, sub-domain 9), `seats` gone (R4, with tenancy's member count port, `entitlement.service.ts:86`, `:216`); `sources` loses the three keys and gains `audit_log`; `trial_ends_at` stays until release 2 (D6). The object keeps its name `limits`. Other option: rename it `usage` (a breaking change the frontend did not ask for). | D9, D13, D15; R2–R4 · `operations.usage-read-used-only` |
| EN8 | **The seat-ceiling delegation goes.** `reserveSeatCeilingForMemberAdd` (`entitlement.service.ts:154-156`) and its place in `EntitlementPlanAccessService` (`:46-49`) serve membership's seat check only (sub-domain 5, MB1) → deleted in R4 with the wiring in `domain-containers.plugin.ts:73-81`. | D15, R4 |
| EN9 | **Open reasons.** `PLAN_GATE_OPEN_REASON` (`entitlement.constants.ts:167-180`) gains `SENDING` in R2 (written by sub-domain 10's AUC3; reused by 9 and 12); `TEAM` takes membership's seat routes (5, MB4). `META_CALLBACK` ends "the send claim does (month_limit)" (`:175-176`) → "the send claim holds a read-only organization's lanes" (R2). | K5, R2 |
| EN10 | **Unchanged:** the read-only route guard (`entitlement-plan-guard.util.ts`, only its comment on `limit:` goes in R4), `plan_lacks_feature`, the super-admin override routes and their audit actions, `is_plan_choice_required` (D22), `grace_ends_at`. | — |

### 2.2 Open questions

None blocking. Confirm at approval: D26 (EN2 — the switch registered off, the gate in release 2).

### 2.3 Tables and relations

| Table | B1 change |
| --- | --- |
| `billing.organization_entitlement_overrides` (FORCE RLS, one live row per organization and key) | R1 migration: `chk_organization_entitlement_overrides_key` → the 14 stored keys (EN3); retired-key rows soft-deleted (EN4). No column change; the value check stays |

Relations unchanged: `organization_id` → `tenancy.organizations`, `created_by_user_id` / `updated_by_user_id` → `user.users`.

### 2.4 Permissions

No change — `subscription:read` for the entitlements; the global `super_admin` role for the three override routes.

### 2.5 Common to every route

As today: base `/api/v1/billing`; `Authorization: Bearer`; no idempotency header on these routes.

### 2.6 Objects returned

- **Entitlements** — `state`, `plan`, `features` (Plan 1.6), `limits` (EN7), `trial_ends_at`, `grace_ends_at`, `is_plan_choice_required`, `overrides[] {key, expires_at}`, `sources` (EN7).
- **Entitlement override** — unchanged shape; `key` may be `audit_log`; `value` is a boolean for every key set after R3.
- **`plan_access`** on `GET /auth/me/context` and the two switches — `features` changes with Plan (PLC1–PLC4); `trial_ends_at` stays.

### 2.7 Routes

| Method | Path | Gate | B1 change | Row |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/billing/entitlements` | `subscription:read` | `limits` as EN7; `sources` as EN7; `features` as Plan | R1–R4 |
| GET | `/api/v1/billing/entitlement-overrides` | `super_admin` | may list `audit_log`; no retired-key row (soft-deleted) | R1 |
| POST | `/api/v1/billing/entitlement-overrides` | `super_admin` | `key` takes `audit_log` (R1), refuses `message_month_limit` (R2) and `channel_accounts_max` (R3) with `400`; `value` boolean only (R3) | R1–R3 |
| GET | `/api/v1/auth/me/context` | signed in | `plan_access.features` only | R1–R3 |
| POST | `/api/v1/auth/switch-to-personal` | signed in | as above | R1–R3 |
| POST | `/api/v1/auth/switch-to-organization` | signed in | as above | R1–R3 |

`DELETE /api/v1/billing/entitlement-overrides/{entitlement_override_id}`: unchanged.

### 2.8 Request details

`POST …/entitlement-overrides` stays `.strict()`: `organization_id`, `key` (enum of the settable keys), `value` (boolean after R3),
`expires_at`, `reason`. A retired key is a `400` validation error on `key`, like any unknown key.

### 2.9 Errors

Removed: `409 message_month_limit_reached` (R2), `409 plan_account_limit` (R3), `409 seat_limit_reached` (R4) — every route that
built them (sub-domains 5, 7–12). Removed validation message: `entitlementOverrideValueInvalid` (R3). Added: none.

### 2.10 Rules worth knowing

- The migration runs while the old code serves: an organization whose raised limit override is soft-deleted reads its plan's
  old limit for the few rollout minutes. No plan-change event is emitted for these rows (nothing to stop or free).
- The soft-delete writes no audit row (a migration); the release note lists the affected organizations from the migration's count.
- `audit_log` shows `source: default` and `false` everywhere until release 2, unless support sets an override.

### 2.11 Code changes (whole sub-domain)

| # | Row | Change | Moves with it |
| --- | --- | --- | --- |
| ENC1 | R1 | EN2: the `audit_log` registry entry; `EntitlementSwitchKey` = all switches; `entitlementOverridePlanChange` over every switch; snapshot reads the core switch | `entitlement.constants.unit.test.ts` (12 switches, 14 override keys), `entitlement-snapshot.util.unit.test.ts`, `entitlement-override.util.unit.test.ts`; OpenAPI `entitlementsSchema` `sources` (`tooling/openapi/response-map/schemas/billing.ts:280-344`) and the override key description (`:237`) |
| ENC2 | R1 | EN3, EN4: `ENTITLEMENT_OVERRIDE_STORED_KEYS`; `entitlement-override.schema.ts:80-83` reads it; new `migrations/<next prefix>_billing_entitlement_overrides_audit_log_retired_limits.sql` (drop + add the key check with 14 keys; `NO FORCE` bracket; soft-delete the retired-key rows); `parseEntitlementOverrides` skips and logs a retired key | `entitlement-override.util.unit.test.ts` (retired row skipped, unknown row throws), `entitlement-override.integration.test.ts`; `be-db-migration-maintainer` |
| ENC3 | R2 | EN1, EN6, EN7, EN9: `message_month_limit` out of the registry; the month refusal, `messageMonthLimitReached` (en + es), `resets_on` field kind (with `error-handler.middleware.ts`); `limits.direct_messages.limit` out; `META_CALLBACK` reworded | `entitlement-refusal.util.unit.test.ts`, `entitlement.serializer.unit.test.ts`, `entitlements.integration.test.ts`, `src/tests/unit/errors/app.error.unit.test.ts`, `error-handler.middleware.unit.test.ts:73-94`; `responses-builder.ts:125`; `route-examples.json`; `response-codes.md` |
| ENC4 | R3 | EN1, EN5, EN6, EN7: `channel_accounts_max` and the override limit keys out; value boolean only; `plan_account_limit`, `plan_room` kind, `planAccountLimit` (en + es); `limits.channel_accounts.limit` out | `SetEntitlementOverrideDto` tests, `entitlement-override.integration.test.ts`, `channel-connection-error.util.unit.test.ts` (8, CCC1); `responses-builder.ts:103-146`; `src/FLOWS.md` (the pick's refusal) |
| ENC5 | R4 | EN1, EN6, EN7, EN8: `seats` out; `limit()`, `ENTITLEMENT_LIMIT_KEYS`, kinds `cap` / `metered`, the `limit:` gate kind (`entitlement.types.ts`, `src/fastify.d.ts`, `plan-gate-coverage.global.test.ts`, guard comment); `seat_limit_reached`, `seatLimitReached` (en + es), `limit` / `used` kinds; `limits.seats` and the member-count port; `reserveSeatCeilingForMemberAdd` | `entitlement.service.unit.test.ts`, `entitlements.integration.test.ts`, `entitlement-plan-guard.util.unit.test.ts`, `domain-containers.plugin.ts:73-81` (with 5, MBC2); `app.error.unit.test.ts:50-60` |
| ENC6 | R8 | Copy: route descriptions (`entitlement.routes.ts:42`, `:57`, `:78`), `entitlement.overview.md:11-16`, TSDoc naming the limits; OpenAPI regenerated (`pnpm docs:check`) | `src/POLICIES.md`, `docs/reference/api/response-codes.md` |

Release 2 follow-ups: narrow `chk_organization_entitlement_overrides_key` to the 12 live keys (drop the stored-keys list) and
`chk_organization_entitlement_overrides_value` to booleans; drop `trial_ends_at` from the answers.

### 2.12 Nested sub-domains

None.

---

## 3. Subscription — final (rev 1, confirmed 2026-12-08)

Code: the **`subscription` sub-domain folder** — `src/domains/billing/sub-domains/subscription/` (with `queues/`, `workers/`,
`seed/`), plus `src/infrastructure/payment/stripe.client.ts` and one new script in `src/scripts/ops/`.

An organization's Stripe subscription: create (with an optional 7-day no-card trial), change plan (a move down waits for
the period end with the accounts the owner keeps), cancel, resume, the one plan read every gate uses, and the seat
quantity billed in Stripe. B1 ignores the picker (R3), bills quantity 1 and deletes the seat code (R4), starts no new
trial (R6), and resets the existing Stripe quantities once (R7). Trials already running end exactly as today (D6).

### 3.1 Decisions (whole sub-domain)

| # | Decision (today → after) | Lands |
| --- | --- | --- |
| SB1 | **The picker is ignored.** Today `ChangePlanDto.keep_channel_account_ids` (`subscription.dto.ts:52-65`, max 10, `cha_` ids) is checked by `assertKeptChannelAccounts` (`subscription-plan-change.util.ts:67-95`, against `channel_accounts_max` at `:93`; called `subscription.service.ts:1625-1642`), stored as `downgrade_keep` (`:1882-1889`), answered as `scheduled_change.keep_channel_account_ids` (`subscription.serializer.ts:47-54`), audited as `kept_channel_account_count` (`subscription.controller.ts:170-183`) and sent as `kept_channel_account_public_ids` on the plan-change event (`subscription.service.ts:399-432`, `events/subscription.events.ts:55-56`). After: the field is accepted with today's shape check and ignored (K4); the check, the answer field, the metadata and the event field go; `downgrade_keep` is never written with a pick, only cleared to `null` by `CLEARED_SCHEDULED_CHANGE` (`subscription-plan-change.util.ts:13-17`), which `chk_subs_downgrade_keep` (`subscription.schema.ts:128-131`) still needs. Sub-domain 9 writes `null` into the plan-change job meanwhile (IS9). | job 3, D13, R3 · `operations.change-plan-no-picker` |
| SB2 | **Stripe quantity 1.** Today create bills the member count (`subscription.service.ts:1235-1249`, `quantity: Math.max(1, seatsUsed)`) — the live bug; a scheduled move down copies the current quantity into phase 2 (`stripe.client.ts:488`, `:504`). After: one constant `STRIPE_SUBSCRIPTION_QUANTITY = 1` for create and phase 2 (the current phase keeps what was billed). Other option: omit the quantity and rely on Stripe's default of 1 (implicit; the schedule copy would still need a value). | job 8, D15, R4 · `integrations.stripe-quantity-one` |
| SB3 | **Seat code removed.** Today the seat sync (`enqueueSeatQuantitySync` `:750-793`, `syncSeatQuantityForOrganization` `:795-881`), the hourly reconcile and the seat ceiling (`reserveSeatCeilingForMemberAdd` `:639-668`, `requiresFreeSeatCeiling` / `seatLimit` in `subscription-entitlement.util.ts:57-94`, `ACTIVE_PLAN_ACCESS.seatLimit` `subscription.constants.ts:14-24`) exist but are inert (`BILLING_SEAT_SYNC_ENABLED = false`, `:51-56`). After: deleted with `BILLING_SEAT_SYNC_ENABLED`, the six queue / worker files, their registration and schedule (`worker-registration.registry.ts:76-81`, `:455-480`; `scheduler.ts:51-53`, `:530-537`; `queue-catalog.ts:9`; `src/worker.ts:49`, `:149`; `shutdown.middleware.ts:12`, `:81`), the `membershipSeatUsage` dependency (`billing.container.ts:39-104`) and the port's `updateSubscriptionQuantity` (`payment-provider.port.ts:70-78`, `stripe-payment-provider.ts:349-368`). The `seats` column and `chk_subs_seats` stay until release 2. | job 8, D15, R4 · `background.seat-sync-removed` |
| SB4 | **Seats leave the answers.** Today `seats_total` / `seats_used` are added to every subscription answer and the customer webhook payloads (`decorateWithSeatCounts` `:536-566`, called at `:615`, `:1085`, `:1109`, `:1529`, `:1658`, `:2038`, `:2078`, `:2206`; `subscription.serializer.ts:90-93`). After: gone. | D13, D15, R4 |
| SB5 | **No new trial.** Today `is_trial: true` (`subscription.dto.ts:36-42`) checks a paid plan (`422 plan_has_no_trial`, `:1473-1477`) and one trial per organization and account (`409 trial_already_used`, `subscription-trial.service.ts:54-66`), asks Stripe for a trial (`stripe.client.ts:255-262`, `:277-284`), writes `TRIALING`, `trial_end` and the trial rows (`:1341-1414`). After: `is_trial` is accepted and ignored (K4); every create is a paid subscription, `INCOMPLETE` until the first payment, as `is_trial: false` is today. | job 7, D6, D13, R6 · `operations.subscribe-no-trial`, `integrations.stripe-no-new-trial` |
| SB6 | **Dead trial code goes in R6:** `PAID_TRIAL_DAYS` (`subscription.constants.ts:30`), `firstSubscriptionPeriod`'s trial (`:223-244`), `listTrialInstagramUserIds` and its helper `listChannelAccounts` (`:346-365`; the picker's call `:1630` goes in R3), the `TRIAL_STARTED` branch of `createdPlanStateChange` (`:190-204`), `assertOrganizationMayTrial`, `recordTrialStart`, `trialAlreadyUsedError` (`subscription-trial.service.ts:12-14`, `:54-92`), `hasOrganizationTrialled` (`subscription.repository.ts:346-358`), the trial inputs of the port and client (`payment-provider.port.ts:37-41`), `listActiveChannelAccounts` on `BillingChannelAccountsPort` (`subscription.types.ts:193-200`; the app's method `channel-account.service.ts:1416` is left uncalled, no Developer A edit), locales `trialAlreadyUsed`, `planHasNoTrial` (en + es `errors.json:351-352`). | D6, D17, R6 · `data.trial-records-frozen` |
| SB7 | **Local default `ACTIVE`.** Today a create with Stripe switched off is stored `TRIALING` (`subscription.repository.ts:134`, service `:1276`). After: `ACTIVE`. The column default `'TRIALING'` (`subscription.schema.ts:47`) is left until release 2 — every insert sets the status. Other option: change the column default in a release-1 migration. | D20, R6 |
| SB8 | **Audit fixed.** Today a trial create is audited `billing.subscription.trial_start` (WARNING, `channel_account_count`; `subscription.controller.ts:137-150`). After: always `billing.subscription.create`; the catalog row goes (`docs/reference/security/audit-logs.md:92`), as does `kept_channel_account_count` (`:93`, R3). | D20, R6, R3 |
| SB9 | **Running trials end as today (until release 2):** `TRIAL_NOTICE_DAYS` and the notice, `TRIALING` plan access and card statuses (`subscription.constants.ts:36`, `:63-68`), `PLAN_STATE_CHANGE.TRIAL_*` (the app job reasons are built from it, `instagram-plan-change.job.schema.ts:27-31`), the trial-end sweep (`subscription.repository.ts:723-763`), the move-down phase's `trial_end` (`stripe.client.ts:501`), the trial port used by channel connection (`assertAccountsMayTrial`, `recordTrialAccounts`, `subscription-trial.service.ts:95-127` — sub-domain 8, CC4), `is_trial`, `trial_end` and `trial_ends_at` in the answers. | D6, D17, K1 · `background.trial-end-kept` |
| SB10 | **Unchanged:** `billing.plan_choice_required` (D22), cancel, resume, payment setup, invoices, payment methods. | D22 |
| SB11 | **One-off quantity reset (R7).** New `src/scripts/ops/stripe-subscription-quantity-reset.ts` as `pnpm ops:stripe:quantity-reset`, shaped like `stripe-subscription-reconcile.ts`: dry run by default, `--apply` writes. It pages `stripe.subscriptions.list({ status: 'all', limit: 100 })`, skips `canceled` and `incomplete_expired`, and takes those whose one item has quantity > 1 (more than one item: reported, skipped). Without a schedule: quantity 1 with `proration_behavior: 'none'` through `updateStripeSubscriptionQuantity` (its proration becomes `none`; this is its only caller) and Stripe idempotency key `quantity-reset:<subscription id>`. With a schedule (a waiting move down): both phases rewritten with quantity 1, no proration. A rerun finds nothing to change; one failure is reported and the rest continue, exit 1 on any failure. It prints the list for Finance (subscription, customer, organization through the local row, old quantity) and writes nothing locally. Runs after the release-1 deploy. Other option: a Stripe Dashboard bulk edit by hand (no record, no rerun). | D15, R7 · `background.stripe-quantity-reset` |

### 3.2 Open questions

Settled as AMBER defaults, confirm at approval: SB11 → D30 (both schedule phases, Stripe test mode then a dry run first, a list for Finance, no credit); SB7 → D31 (the `TRIALING` default stays until release 2).

### 3.3 Tables and relations

| Table | B1 change |
| --- | --- |
| `billing.subscriptions` | no schema change. `seats` stops being written (R4); `downgrade_keep` only ever `null` (R3); no new `TRIALING` row from the API (R6). Release 2 drops `seats`, `downgrade_keep`, their checks and the two trial indexes |
| `billing.trial_accounts` | no new row from route 102 (R6); rows for accounts connected during a running trial still written (CC4); dropped in release 2 (D17) |

### 3.4 Permissions

No change — `subscription:read`, `subscription:manage`.

### 3.5 Common to every route

As today: base `/api/v1/billing`; `Authorization: Bearer`; `X-Idempotency-Key` required on create, cancel, change-plan,
resume; team organizations only for the writes.

### 3.6 Objects returned

**Subscription** — loses `seats_total`, `seats_used` (R4) and `scheduled_change.keep_channel_account_ids` (R3); keeps `status`,
`trial_end`, `is_trial` (true only for a trial still running), `scheduled_change {plan_id, change_at}`. **Plan-change event**
(internal) — loses `kept_channel_account_public_ids` (R3); `features` as Plan.

### 3.7 Routes

| Method | Path | Gate | B1 change | Row |
| --- | --- | --- | --- | --- |
| POST | `/api/v1/billing/subscriptions` | `subscription:manage` | `is_trial` ignored; no trial, no `422` / `409` trial errors; quantity 1; audited `create`; no seat fields | R4, R6 |
| POST | `/api/v1/billing/subscriptions/{subscription_id}/change-plan` | `subscription:manage` | `keep_channel_account_ids` ignored; no `400` on it; phase 2 quantity 1; no seat sync; answer as 3.6 | R3, R4 |
| GET | `/api/v1/billing/subscriptions` | `subscription:read` | answer as 3.6 | R3, R4 |
| GET | `/api/v1/billing/subscriptions/{subscription_id}` | `subscription:read` | answer as 3.6 | R3, R4 |
| POST | `/api/v1/billing/subscriptions/{subscription_id}/cancel` | `subscription:manage` | answer as 3.6 | R3, R4 |
| POST | `/api/v1/billing/subscriptions/{subscription_id}/resume` | `subscription:manage` | answer as 3.6 | R3, R4 |

`GET …/{subscription_id}/payment-setup`, invoices and payment methods: unchanged.

### 3.8 Request details

Both bodies stay `.strict()` and keep their shape checks for one release (K4): `is_trial` (boolean, optional) and
`keep_channel_account_ids` (up to 10 unique `cha_` ids) — a malformed value is still a `400`; a valid one does nothing.

### 3.9 Errors

Removed: `422 plan_has_no_trial`, `409 trial_already_used` (R6); `400` on `keep_channel_account_ids` from the service check,
`errors:keepChannelAccountsInvalid` (en + es `:354`) (R3). Kept: `409 trial_used_by_account` (sub-domain 8). Added: none.

### 3.10 Rules worth knowing

- R7 runs only once the release-1 deploy (R4) is live: before it, a new create still bills the member count and would need a second reset.
- A move down scheduled before the deploy keeps its stored `downgrade_keep` until it applies; nothing reads it (R3) and the flip clears it.
- `is_trial: true` from an old client now gives an `INCOMPLETE` subscription that needs a card — the frontend must not offer a trial.
- The release-1 acceptance searches still find `TRIALING`, `trial_end` and `PLAN_STATE_CHANGE.TRIAL_*` (SB9) and `seats` (column).

### 3.11 Code changes (whole sub-domain)

| # | Row | Change | Moves with it |
| --- | --- | --- | --- |
| SBC1 | R3 | SB1: `assertKeptChannelAccounts` and its call; `downgrade_keep` written `null`; serializer, controller metadata, `emitPlanStateChanged` / event payload field out; `downgrade_keep` out of the prior-state type (`subscription.types.ts:33`); bulk seed writes `null` (`seed/subscription.bulk.seed.ts:183`) | `subscription-plan-change.util.unit.test.ts`, controller and serializer(.shape) unit tests, `subscription-trial-move-down.integration.test.ts`, `src/tests/e2e/plan-move-down.e2e.test.ts`; locale `keepChannelAccountsInvalid`; OpenAPI `schemas/billing.ts:106-108`, `:129`; `audit-logs.md:93`; `subscription.overview.md` |
| SBC2 | R4 | SB2: `STRIPE_SUBSCRIPTION_QUANTITY`; create and `scheduleStripeSubscriptionPriceChange` phase 2 use it | `src/tests/contract/stripe.contract.test.ts:110-136`; `subscription.service` unit tests; POLICIES.md:277-284 (wrongly says "the quantity stays 1") |
| SBC3 | R4 | SB3, SB4: delete the seat files, wiring, constants, port method, `seatLimit`, `PlanAccessPlan.included_seats` (`subscription.types.ts:202-217`) and its query columns (`subscription.repository.ts:392-465`), `findActiveSeatStateByOrganizationForUpdate` (`:255-285`), `decorateWithSeatCounts` | delete `subscription-seat-sync*` unit tests (4), `subscription.service.seats.unit.test.ts`, `subscription-seat-ceiling` / `-seat-entitlement` integration tests, `subscription-seat-sync-serialization.integration`; edit `enqueue-recovery.global`, `billing-list.performance.test.ts:114`, `request-transaction-budget.integration:38`; `route-examples.json` (12 seat lines); `be-workers-events/SKILL.md:43`, `:49`, `:70`; `billing.overview.md:11-15`, `:56-58`; `subscription.overview.md:35`, `:101`, `:115`; `production-audit-decisions.md` |
| SBC4 | R6 | SB5, SB6: trial branches and dead trial code out of create, the trial service, repository, port, provider and client; route description (`subscription.routes.ts:69`) | `subscription-trial.service.unit.test.ts` (kept cases: the account checks), `src/tests/e2e/trial.e2e.test.ts` (rewritten: a running trial ends; `is_trial` makes a paid subscription), `stripe.contract.test.ts:138-171`; locales; OpenAPI `is_trial` description (`schemas/billing.ts:93-96`); POLICIES.md:247-255 |
| SBC5 | R6 | SB7, SB8: `ACTIVE` default; one audit action | `billing-audit-trail.integration.test.ts:177`, `:197`; `audit-logs.md:92`; `audit-action-catalog.policy.unit.test.ts` passes |
| SBC6 | R7 | SB11: the script, `package.json` script, `updateStripeSubscriptionQuantity` with `proration_behavior: 'none'` | `stripe.contract.test.ts:296-330`; a unit test of the selection and the dry run; new runbook `docs/deployment/runbooks/stripe-subscription-quantity-reset.md`; `docs/reference/commands.md` |
| SBC7 | R8 | Copy sweep (overviews, TSDoc, route descriptions), OpenAPI regenerated, `docs/routes.txt` unchanged | k6 comments that say the local subscription is `TRIALING` and grants seats: `src/tests/load/k6/scenarios/comprehensive-journey.js:468-480`, `fe-full-surface.js:78-80`, `:712-724`, `.github/workflows/scheduled-k6-load-slo.yml:290-293` (`ENTITLED_SUBSCRIPTION_STATUSES` already holds `ACTIVE`, so the runs pass) |

Release 2 follow-ups: drop `seats`, `downgrade_keep`, their checks and the trial indexes; the trial code of SB9; stop
accepting `is_trial` and `keep_channel_account_ids`; the column default.

### 3.12 Nested sub-domains

None.

---

## 4. Stripe webhook — final (rev 1, confirmed 2026-12-08)

Code: the **`stripe-webhook` sub-domain folder** — `src/domains/billing/sub-domains/stripe-webhook/`.

Stripe's signed callback: the event ledger, the subscription sync (status, period, plan, seat quantity) and the plan-state
cases that move an organization between plans (trial end, move down, plan end, upgrade, resume). B1 stops copying the
seat quantity (R4) and stops passing the kept accounts (R3). Trial handling stays: trials running at the deploy still end
here exactly as today (D6). The one-off quantity reset (R7) sends `customer.subscription.updated` events that change nothing.

### 4.1 Decisions (whole sub-domain)

| # | Decision (today → after) | Lands |
| --- | --- | --- |
| SW1 | **Trial handling stays.** Today Stripe's `trialing` maps to `TRIALING` (`stripe-webhook.service.ts:512-521`, `:517`), `TRIALING` counts as paid (`stripe-webhook-plan-state.util.ts:14-15`), and an unpaid trial end says `trial_ended` and inserts the local Free row (`:50-67`; `stripe-webhook.service.ts:998-1036`). After: identical until release 2 — a trial started before the deploy ends within 7 days through this code; no new one starts (Subscription SB5). | D6, D17, K1 · `background.trial-end-kept` |
| SW2 | **No seat copy.** Today the sync reads `firstItem.quantity` into `seats` (`stripe-webhook.service.ts:529-534`, written at `:574-576`) through `SubscriptionUpdateData.seats` (`subscription.types.ts:91-96`). After: not read, not written; the field leaves the update type. The column keeps its last value until release 2 drops it. | job 8, D15, R4 |
| SW3 | **No kept accounts.** Today the ended case passes `previous.downgrade_keep` unless `plan_ended` (`stripe-webhook.service.ts:1034-1035`) and the schedule flip passes it on a scheduled move (`:1126`); the prior state reads the column (`subscription.repository.ts:836`, type `subscription.types.ts:29-34`). After: the event carries no kept accounts (the field leaves the payload, Subscription SB1); `downgrade_keep` leaves the prior-state read; the flip still clears it to `null` through `CLEARED_SCHEDULED_CHANGE` (`:577`), which the check needs. Every account takes the organization's plan (sub-domain 7, CA3). | job 3, D13, R3 |
| SW4 | **The reset's events change nothing.** After R4, a `customer.subscription.updated` whose only change is the quantity (R7's reset) updates the period watermark only: `subscriptionPublicStateChanged` (`subscription.service.ts:248`, status, cancel flags, period, plan) sees no change, so no customer webhook, no plan-state change, no audit row. | D15, R7 |
| SW5 | **Unchanged:** signature check, ledger, same-second re-read, tenant resolution, reclaim, catch-up, retention and their workers; the move-down `isCheaperPlan` case; `plan_ended` without grace. | — |

### 4.2 Open questions

None.

### 4.3 Tables and relations

| Table | Touched by | B1 change |
| --- | --- | --- |
| `billing.stripe_webhook_events` | the ledger | none |
| `billing.subscriptions` | the sync and the plan-state cases | `seats` no longer written (R4); `downgrade_keep` no longer read, still cleared to `null` on the flip (R3); both dropped in release 2 |
| `billing.subscriptions` (local Free row) | the ended cases | none — still inserted `ACTIVE` on a trial end or a move to Free |

### 4.4 Permissions

None — Stripe-sent (`Stripe-Signature`). No change.

### 4.5 Common to every route

As today: raw body, `Stripe-Signature` verified with the tolerance window, `200` on every accepted or duplicate event.

### 4.6 Objects returned

No change — `200` with the acknowledgement (`serializeStripeWebhookAcknowledgement`), as today.

### 4.7 Routes

| Method | Path | Gate | B1 change | Row |
| --- | --- | --- | --- | --- |
| POST | `/api/v1/billing/webhook` | public (`Stripe-Signature`) | none on the wire; inside, no seat copy (R4) and no kept accounts on the plan-change event (R3) | R3, R4 |

### 4.8 Request details

No change — Stripe's event JSON as received.

### 4.9 Errors

None removed or added.

### 4.10 Rules worth knowing

- A move down scheduled before the deploy (with a stored `downgrade_keep`) flips after the deploy with no kept accounts:
  every account stays connected on the new plan (job 3).
- Events already in the ledger or the retry queue at the deploy are applied by the new code: an old quantity is simply not copied.
- `PLAN_STATE_CHANGE.TRIAL_ENDED` stays a valid reason for the app's plan-change job until release 2 (Subscription SB9).

### 4.11 Code changes (whole sub-domain)

| # | Row | Change | Moves with it |
| --- | --- | --- | --- |
| SWC1 | R3 | SW3: `keptChannelAccountPublicIds` out of both emits (`stripe-webhook.service.ts:1034-1035`, `:1126`); `downgrade_keep` out of the prior-state select and type | `stripe-webhook-plan-state.integration.test.ts:225-345` (the kept-account cases rewritten: a scheduled move down applies with no kept accounts); `stripe-webhook.overview.md:27` ("with the row's `downgrade_keep`", "with the kept accounts") |
| SWC2 | R4 | SW2: the quantity read and the `seats` write out; `SubscriptionUpdateData.seats` out | `stripe-webhook.service.unit.test.ts:400-421` (the two REQ-4 seat cases deleted; one case "a quantity-only update emits nothing" added for SW4), `subscription.repository.stripe-sync.unit.test.ts` (seat cases) |
| SWC3 | R8 | Copy sweep: TSDoc and comments naming seats or kept accounts (`stripe-webhook.service.ts:529-530`, `:574-575`); `src/FLOWS.md:324` (the seat-sync sentence) and `:435` ("seat-quantity sync") | OpenAPI unchanged |

Release 2 follow-ups: the trial mapping and the unpaid trial end (SW1), with Subscription's trial code.

### 4.12 Nested sub-domains

None.

---

## 5. Membership — final (rev 1, confirmed 2026-12-08)

Code: the **`membership` sub-domain folder** — `src/domains/tenancy/sub-domains/membership/` (the membership at the
folder root) with `membership-invitation/` and `membership-additional-roles/`.

B1 removes the seat limit from the team (job 8, D15, ROUTE row R4): no seat check when a member is invited, made
active again or restored, no Stripe seat sync from member changes, and the three `limit:seats` plan gates become
`open`. Both mechanisms are already inert in production (every plan's `included_seats` is `NULL`, and the seat sync
is switched off), so users see no change; B1 deletes the dormant code. The daily invitation clean-up stays.

### 5.1 Decisions (whole sub-domain)

| # | Decision |
| --- | --- |
| MB1 | **No seat check.** Today `assertSeatAvailableForMemberAdd` (`membership.service.ts:594-610`) takes the `MEMBERSHIP_SEAT` advisory lock (`:597-601`), reads the ceiling through the billing port, counts ACTIVE + INVITED members and throws `409 seat_limit_reached` (`:608`); it runs for every invited address (`assertMemberAddAllowed`, `:1151`), on `suspended → active` (`:1542-1552`) and on restore when the row takes a seat (`:1852-1853`). In practice it never refuses: every plan's `included_seats` is `NULL` (`migrations/20261124060244_billing_flowdm_plans.sql:31`), so the ceiling is `null`. **After:** the method, its three calls and the lock go; `RESOURCE_QUOTA_LOCK_NAMESPACE.MEMBERSHIP_SEAT` leaves `resource-quota-lock.util.ts:23` (K8). D15, job 8. |
| MB2 | **No seat sync from member changes.** Today nine calls to `enqueueSeatQuantitySync` (`membership.service.ts:1310` create, `:1617` update, `:1736` delete, `:1883` restore, `:1976` revoke invitation, `:2042` decline, `:2103` end expired invitation, `:2253` leave, `:2615` departing user) through the private helper (`:617-626`) — each already a no-op (`BILLING_SEAT_SYNC_ENABLED = false`, `subscription.constants.ts:56`; `subscription.service.ts:770`). **After:** the nine calls, the helper, the port `MembershipSeatEnforcementPort` (`:152-158`), the field and `wireSeatEnforcement` (`:550-555`) and both wirings (`domain-containers.plugin.ts:72-82`, `worker-containers.ts:146-151`) go. D15. |
| MB3 | **Seat counting goes.** `countActiveMembers` (`membership.service.ts:2490-2501`), `MembershipRepository.countActiveByOrganization` (`membership.repository.ts:529-551`), `SEAT_CONSUMING_MEMBERSHIP_STATUSES` and `membershipStatusConsumesSeat` (`membership.types.ts:4-32`) serve seat code only: the seat check (MB1), `seats_used` (`subscription.service.ts:545`, `:850`), the Stripe quantity on create (`:1238`) and the entitlements' seats used (`entitlement.service.ts:216`) — the last three leave in the same row (Subscription and Entitlement sections). **After:** deleted in R4. Other option: keep `countActiveMembers` as a plain member count — nothing would read it. D15. |
| MB4 | **Plan-gate declarations (K5).** Invite, `PATCH` and restore declare `{ gates: ['limit:seats'] }` (`membership.routes.ts:111`, `:131`, `:174`) — the last users of that key. **After:** `{ open: PLAN_GATE_OPEN_REASON.TEAM }` (`entitlement.constants.ts:167-178`, "running the team — never plan-gated"). The resend (`:215`) and accept (`:311`) open reasons that cite the seat move to the same `TEAM` reason. Other option: one inline reason per route (rejected: reuse the shared reason). |
| MB5 | **The daily invitation clean-up stays, without seats.** `membership-invitation-expiry` ends an invited membership 7 days after its invitation expired (`membership-invitation-expiry.processor.ts:42-60`); its names and words say "frees its seat". **After:** same job, same 7 days; `MEMBERSHIP_INVITATION_SEAT_RELEASE_DAYS` → `MEMBERSHIP_INVITATION_RELEASE_DAYS` (`…-expiry.constants.ts:9`), `findInvitedMembershipsDueForSeatRelease` → `findInvitedMembershipsDueForRelease` (`membership-invitation.repository.ts:424`), TSDoc reworded ("a forgotten invite ends"). Other option: keep the names, reword the comments only. |
| MB6 | **Route copy.** The restore description lists "or no free seat" among its `409`s (`membership.routes.ts:181`); decline says it "frees its seat" (`:338`). **After:** both sentences drop the seat. D15, job 9 wording. |

### 5.2 Open questions

None — D15 answers the sub-domain; MB5's renaming is AMBER D29.

### 5.3 Tables and relations

No table change in `tenancy.memberships` or `tenancy.membership_invitations`. The seat inputs live in billing:
`billing.plans.included_seats` and `billing.subscriptions.seats` (and their checks) stop being read and written in R4
(Plan and Subscription sections) and are dropped in **release 2** (K1).

### 5.4 Permissions

No change — `membership:read` · `create` · `update` · `delete` gate the same routes.

### 5.5 Common to every route

As today: base `/api/v1/tenancy`; `Authorization: Bearer`; `X-Idempotency-Key` on invite, restore, resend, accept and
decline.

### 5.6 Objects returned

No change — no membership answer carries seats (`seats_total` / `seats_used` are the subscription's, Subscription section).

### 5.7 Routes

| Method | Path | Gate | What changes |
| --- | --- | --- | --- |
| POST | `/api/v1/tenancy/organization/memberships` | `membership:create` | plan gate `limit:seats` → `open` (TEAM); no seat check per address; `409 seat_limit_reached` gone |
| PATCH | `/api/v1/tenancy/organization/memberships/{membership_id}` | `membership:update` | plan gate `limit:seats` → `open` (TEAM); `suspended → active` has no seat check |
| POST | `/api/v1/tenancy/organization/memberships/{membership_id}/restore` | `membership:delete` | plan gate `limit:seats` → `open` (TEAM); no seat check; description drops "no free seat" |
| POST | `/api/v1/tenancy/organization/memberships/{membership_id}/invitation/resend` | `membership:update` | open reason → TEAM (no seat wording) |
| POST | `/api/v1/tenancy/membership-invitations/{membership_invitation_id}/accept` | signed in | open reason → TEAM (no seat wording) |
| POST | `/api/v1/tenancy/membership-invitations/{membership_invitation_id}/decline` | signed in | description drops "which frees its seat" |

Every other membership route: unchanged.

### 5.8 Request details

No change — no request field is added or removed.

### 5.9 Errors

| Route | Removed | Added |
| --- | --- | --- |
| invite, `PATCH`, restore | `409` · `seat_limit_reached` (`limit`, `used`, `upgrade_required`) | — |

Stays: the pending-invite cap's `409` (`errors:membershipInvitationMaxReached`, 5.10) and every other answer of today.

### 5.10 Rules worth knowing

- The anti-abuse caps are not plan limits and stay: at most `INVITATION_MAX_PENDING_PER_ORG` pending invitations
  (`env-schema.ts:962`, default 100) under its own lock `MEMBERSHIP_INVITATION`
  (`membership-invitation.service.ts:374-381`), and at most 20 emails per invite request.
- A personal workspace still cannot invite (`422`); a read-only organization still runs its team (the TEAM reason).
- An invite that stops on one address still keeps the lines before it; with the seat refusal gone, only the
  pending-invite cap or an unexpected error can stop it part-way.

### 5.11 Code changes (whole sub-domain)

| # | Change |
| --- | --- |
| MBC1 | MB1, R4: delete `assertSeatAvailableForMemberAdd` and its calls in `assertMemberAddAllowed`, `update`, `restore` (`membership.service.ts`); drop `MEMBERSHIP_SEAT` from `resource-quota-lock.util.ts`. Tests: in `membership.integration.test.ts` the `REQ-4 seat enforcement` block (`:283-647`) goes — its plain restore case (`:494`) stays without the seat set-up, and one case becomes the guard "an invite into a plan with `included_seats` 1 still succeeds"; delete `per-organization-row-caps.unit.test.ts:62-80`; drop the seat cases from `membership.service.unit.test.ts` and `membership.service.directory-and-lifecycle.unit.test.ts`; reword the seat comments in `resource-quota-race.security.test.ts:21,109`. Locale: `seatLimitReached` (en + es `errors.json:267`) leaves with Entitlement's refusal change in the same row. OpenAPI: the `PATCH` membership `409` example (`route-examples.json:3129-3226`) becomes `record_changed`; `responses-builder.ts:103-119` with Entitlement. Docs: `membership.overview.md:38,74,114`, `production-audit-decisions.md` §1 (with Subscription), `response-codes.md:77,80` (with Entitlement). |
| MBC2 | MB2, R4: delete the nine `enqueueSeatQuantitySync` calls, the helper, `MembershipSeatEnforcementPort`, the field and `wireSeatEnforcement`; remove the wiring in `src/domains/domain-containers.plugin.ts` and `src/worker-containers.ts`. Tests: drop `wireSeatEnforcement` set-ups and sync expectations in the three membership unit files and `membership.service.invitation-endings.unit.test.ts:17-18,163-182`. |
| MBC3 | MB3, R4 (after the Subscription and Entitlement seat readers go): delete `countActiveMembers`, `countActiveByOrganization`, `SEAT_CONSUMING_MEMBERSHIP_STATUSES`, `membershipStatusConsumesSeat`; reword the `{@link}` in `member-role.repository.ts:36-45` (role `member_count` keeps ACTIVE + INVITED on its own) and the stale seat-shedding comments (`membership.repository.db.unit.test.ts:276`, `organization.repository.ts:143-147`, `membership.overview.md:134`). |
| MBC4 | MB4, MB6, R4: `membership.routes.ts` — five declarations to `PLAN_GATE_OPEN_REASON.TEAM`, two descriptions reworded. `plan-gate-coverage.global.test.ts` passes unchanged (a declaration remains); the `limit:` gate kind itself leaves with Entitlement (K5). OpenAPI regenerated (descriptions). |
| MBC5 | MB5, R4: rename the constant and the repository read; reword `membership-invitation-expiry.{constants,processor,worker}.ts`, `membership-invitation.overview.md:54-55` and the `env-schema.ts:956` comment ("otherwise only seat-bounded"). Tests: `membership-invitation-expiry.processor.unit.test.ts` follows the names. |
| MBC6 | Load tests, R4 (with Subscription's no-trial change): `fe-full-surface.js` and `comprehensive-journey.js` invite a member with no subscription and no seat counter (`seat_limit_hit` goes); `k6-coverage.policy.unit.test.ts:150-152`, `docs/reference/testing/load-testing.md:153`, `src/tests/load/k6/COMPREHENSIVE-JOURNEY.md:191-196` reworded. |

### 5.12 Nested sub-domains

| Nested sub-domain | Folder (`…/membership/…`) | What B1 changes | Status |
| --- | --- | --- | --- |
| 5.A Membership | folder root | MB1–MB4, MB6 (MBC1–MBC4) | final (rev 1, confirmed 2026-12-08) |
| 5.B Membership invitation | `membership-invitation/` | MB5 only — the clean-up's names and words (MBC5) | final (rev 1, confirmed 2026-12-08) |
| 5.C Membership additional roles | `membership-additional-roles/` | nothing | no change |

Release 2 follow-ups: none in this folder (the `billing` seat columns and checks are dropped there, Plan and
Subscription sections).

---

## 6. Organization (audit log) — final (rev 1, confirmed 2026-12-08)

Code: the **`organization` sub-domain folder** — `src/domains/tenancy/sub-domains/organization/` (only the audit-log
read; `organization-settings/`, `organization-api-key/`, `organization-notification-policy/` are untouched).

Job 6 makes the team audit log a Studio feature (D16). **Release 1 changes no code here**: the `audit_log` switch is
registered off by default in R1 (Entitlement section), and nothing reads it yet. The gate below is designed now and
**switched on in release 2**, together with Studio's `audit_log: true` (D26).

### 6.1 Decisions (whole sub-domain)

| # | Decision |
| --- | --- |
| OG1 | **Release 1 leaves the route alone.** Today `GET /api/v1/tenancy/organization/audit-logs` needs sign-in and `audit-log:read` only (`organization.routes.ts:233-247`); the controller calls `auditService.listForOrganization` directly (`organization.controller.ts:130-160`). No `GET` route is plan-gated anywhere: the one route guard refuses read-only writes (`entitlement-plan-guard.util.ts:48-71`, attached in `src/routes.ts`), and the plan-gate coverage test checks non-`GET` routes only. **After release 1:** identical. Turning the gate on now would refuse every team workspace, because no plan carries `audit_log: true` until release 2 can write it safely (the running code parses `feature_switches` strictly). D26. |
| OG2 | **Where the gate goes (release 2).** A service check, not a route guard: a new `OrganizationService.assertAuditLogReadable({ scope })`, called first by `listOrganizationAuditLogs`. It reads the organization (its type); a personal workspace passes; a team workspace asks a late-wired structural port `OrganizationAuditLogAccessPort` — `readAuditLogAccess({ organizationPublicId }): Promise<boolean>` — set with `organizationService.wireAuditLogAccess(...)` in `domain-containers.plugin.ts`, the way `wireOrganizationCounts` (`:62-64`) and the membership seat port (`:72-82`) break the tenancy ↔ billing cycle. The composition root answers it from one `entitlementService.resolve` → `state !== 'read_only' && can({ snapshot, key: 'audit_log' })`. Refused → `buildPlanRefusal({ reason: 'plan_lacks_feature', feature: 'audit_log' })` (`entitlement-refusal.util.ts:64-67`) — the pure util tenancy imported for the seat check until R4 (`membership.service.ts:29`). An unwired port (a minimal test harness) passes. Other option: a billing-built `preHandler` like the read-only guard on this one route — it would need the organization type from tenancy and would be the first guard on a `GET`. D16. |
| OG3 | **Who reads (release 2).** Personal workspace: always its own log (it can never buy a plan, `organization-capability.ts:55`). Team on Studio, or with an `audit_log` override (support): yes. Team on Free or Creator: `403 plan_lacks_feature`, `feature: audit_log`, `upgrade_required: true`. Grace keeps access (grace keeps the paid plan's switches, `subscription-entitlement.util.ts:207`); read-only loses it — **even with an override** (D16 reads "read-only loses it"; confirm in 6.2). Every plan keeps **recording** (no write path changes), so upgrading shows the history. Not gated: the platform `GET /api/v1/audit/logs` (super admin) and the user's own data export. D16. |
| OG4 | **The switch's home.** `audit_log` sits in its own core switch list (R1, Entitlement section), not in `PLAN_FEATURE_KEYS`, which the channel-account capability tests pin as a set (`channel-account-capabilities.constants.unit.test.ts:22-31`). Nothing in this folder changes for it. D26. |

### 6.2 Open questions

1. **D26 timing** — AMBER: release 2; confirm at approval.
2. **An override during read-only** — settled by D16: read-only loses the log, an override included.
3. **Release 2, not this approval:** tell team workspaces on Free or Creator that lose the log (recommended: one in-app notice to owners of teams that read it in the last 90 days), or say nothing (as D19). Carried to the release-2 iteration.

### 6.3 Tables and relations

No change. `audit.logs` keeps every row on every plan; the switch lives in `billing.plans.features.feature_switches`
(Plan section) and in `billing.organization_entitlement_overrides` (Entitlement section, R1).

### 6.4 Permissions

No change — `audit-log:read` (`audit.permissions.ts:3`) stays the permission; the plan gate is a second check in
release 2, after the permission.

### 6.5 Common to every route

As today: base `/api/v1/tenancy`; `Authorization: Bearer`; the active organization from the token.

### 6.6 Objects returned

No change — the audit log entry (`AuditSerializer.many`) is the same in both releases.

### 6.7 Routes

| Method | Path | Gate | What changes |
| --- | --- | --- | --- |
| GET | `/api/v1/tenancy/organization/audit-logs` | `audit-log:read` | release 1: unchanged · release 2: plus the plan check of OG2–OG3 |

Every other organization route: unchanged.

### 6.8 Request details

No change (`ListAuditLogsQueryDto`).

### 6.9 Errors

Release 1: none removed, none added. Release 2 adds on the audit-log read: `403` · `plan_lacks_feature`
(`feature: audit_log`, `upgrade_required: true`) — the existing key `errors:planLacksFeature` (en + es `errors.json:251`),
no new locale key.

### 6.10 Rules worth knowing

- The gate is a read check only: recording, retention and the outbox drain are the same on every plan.
- A personal workspace's owner holds `audit-log:read`; skipping the plan check for personal workspaces is what keeps
  their log (a plain switch check would refuse every one of them — they are always on Free).

### 6.11 Code changes (whole sub-domain)

**Release 1: none.** Nothing in this folder changes, and no test, locale key, OpenAPI source or doc here moves.

Release 2 follow-ups (designed here, built there — no ids in this iteration):

- the service check and the port of OG2 (`organization.service.ts`, `organization.controller.ts`,
  `domain-containers.plugin.ts`; the worker root needs no wiring — no worker reads the log); the route description
  ("a team workspace needs a plan with the audit log — Studio"); `tooling/openapi/response-map/routes/tenancy.ts:135` and
  a `403` example; `organization.overview.md`, `audit.overview.md`, `docs/reference/security/audit-logs.md`,
  `docs/reference/api/response-codes.md`; OpenAPI regenerated.
- new tests: personal reads; team on Free → `403 plan_lacks_feature`; Studio reads; override reads; grace reads;
  read-only refused.
- tests that break when it turns on, to plan for: `src/tests/security/infrastructure/permission-route-matrix.security.test.ts:399`
  (a permitted call must not be `403` — the matrix organization needs Studio or an override);
  `organization-audit-logs.integration.test.ts` (its team organization from `createTestOrganization` defaults to
  `TEAM`, cases `:122-220`); `src/domains/tenancy/__tests__/integration/tenancy-audit-trail.integration.test.ts:519`;
  k6 `daily-ops.js:69-73` and `read-surface.js:127`; `src/scripts/ops/api-smoke-test.ts:414`.
  Not affected (they read `audit.outbox` directly, not the route): `notify-audit-trail` and `billing-audit-trail`
  integrations.

### 6.12 Nested sub-domains

| Nested sub-domain | Folder (`…/organization/…`) | What B1 changes | Status |
| --- | --- | --- | --- |
| 6.A Organization | folder root | nothing in release 1 (OG2–OG3 in release 2) | final (rev 1, confirmed 2026-12-08) |
| 6.B Organization settings · API key · notification policy | `organization-settings/` · `organization-api-key/` · `organization-notification-policy/` | nothing | no change |

---

## 7. Channel account — final (rev 1, confirmed 2026-12-08)

Code: the **`channel-account` sub-domain folder** — `src/domains/app/sub-domains/channel-account/` — **Developer A's
folder — minimal edits, D10** (each edit is listed in 7.11 and recorded in `AS-BUILT.md`; nothing is sent to Developer A).

B1 takes the month limit (job 1, R2) and the account cap (job 3, R3) out of the account's plan stop: the organization's
stop becomes `plan_ended` or nothing, a plan change no longer picks which accounts stay, route 11 (`…/activate`) and
`is_in_plan` go (D13), and the accounts still held by `plan_downgrade` are released right after the deploy (R7, D14).

### 7.1 Decisions (whole sub-domain)

| # | Decision |
| --- | --- |
| CA1 | **The organization's stop no longer reads the month.** Today `ChannelAccountPlanStopService.readOrganizationPlanStop` answers `plan_ended` while read-only, else the month-limit port's `plan_limit` or none (`channel-account-plan-stop.service.ts:33-55`), built with `MessageMonthCountService` (`app.container.ts:1465`). **After:** `plan_ended` or `null`; the constructor takes the entitlement service only. The `plan_limit` branch of `applyOrganizationPlanStops` (`channel-account.service.ts:802-803`) and the lane port's `recordPlanStop?` member (`channel-account.types.ts:140-151`) are then dead and go. Job 1, D14, ROUTE R2. |
| CA2 | **Weekly summary: the count, no limit.** Today `readWeeklySummary` answers `monthLimit` from `limit('message_month_limit')` (`channel-account.service.ts:108-122`, `:1485-1533`) for the weekly email's "used of limit" line. **After:** `monthUsed` only; its entitlement read goes. The period bug (`readMonthPeriod` is not implemented by the plan-stop service, `:1494`) stays out — D25. D9, K6, R2. |
| CA3 | **No pick on a plan change.** Today `applyOrganizationPlanStops` (`:755-817`) reads `channel_accounts_max` and keeps the first N by `pickChannelAccountsInPlan` (`channel-account-plan-stop.util.ts:20-42`: the owner's kept ids, then the accounts in the plan oldest first, then on a move up the downgraded ones); the rest take `plan_downgrade` and their lanes stop. **After:** every live account takes the organization's own stop; the input loses `keptChannelAccountPublicIds` and `mayActivate` (`channel-account.types.ts:262-277`); the account-limit lock stays (`:769`, it keeps the pass and a pick apart). The util and `readChannelAccountsMax` (`channel-account-entitlement.util.ts:41-57`) go; the file stays (`readEntitlementSnapshot` is shared). Job 3, D13, R3. |
| CA4 | **Route 11 deleted.** `POST …/channel-accounts/{channel_account_id}/activate` swaps a "not in your plan" account in under the cap (`channel-account.service.ts:613-728`, `findStopAccount` `:1840-1863`). With no cap there is nothing to activate. **After:** route, controller handler and its audit action `app.channel_account.activate`, body, validator, two errors and the service methods go. D13, R3. |
| CA5 | **`is_in_plan` removed** from the summary (route 6) and the object (routes 7, 9, 10) — `channel-account.serializer.ts:25-28,64,117`, `channel-account.types.ts:33-34,95`. `plan_stop_reason` stays, with its three stored values until release 2 (K1, K3). D13, R3. |
| CA6 | **Capability blockers kept for release 1, fix `none`.** Today `plan_limit` and `plan_downgrade` are blockers with fix `upgrade` (`channel-account-capabilities.constants.ts:212-214,236-238`); route 153 lists the stored `plan_stop_reason` (`channel-account.service.ts:1931-1933`), and a test pins "every plan stop is a blocker, so route 153 never hides one" (`channel-account-capabilities.constants.unit.test.ts:62-68`). **After:** both stay (an account can hold one until R7 or the month wake reaches it) with fix `none` — a stop that ends by itself; upgrading no longer lifts it. Release 2 removes them with the values. Other option: remove them now (the survey's lead) and relax the test — route 153 would hide a held account for those minutes. R3. |
| CA7 | **Release the accounts held by `plan_downgrade` (R7, D14)** — see 7.10 for what, the order and why it is safe to repeat. No new code in this folder: CA3 is what releases them; the 15-minute sweep that finds them is one line in Instagram sending's repair duty (its section). |
| CA8 | **What stays.** `CHANNEL_ACCOUNT_PLAN_STOP_REASON` keeps its three values (`channel-account.constants.ts:26-35`; the comment says nothing writes `plan_limit` / `plan_downgrade` any more); `chk_channel_accounts_plan_stop` (`channel-account.schema.ts:169`); `countActive` — route 64's `used` (`channel-account.repository.ts:77-81,369-375`); both account-limit locks — this folder's (`channel-account.repository.ts:688`, CA3) and the connection's (`channel-connection.repository.ts:716`, the pick and the token check `channel-connection-token-check.processor.ts:312`). K1, K3. |

### 7.2 Open questions

Settled as AMBER defaults, confirm at approval: CA6 → D28 (keep the two blockers, fix `none`, until release 2); CA7 → D27 (the 15-minute sweep, not a one-off).

### 7.3 Tables and relations

No table change. `app.channel_accounts.plan_stop_reason` stops being written with `plan_limit` (R2) and
`plan_downgrade` (R3); R7 and the month wake clear what is stored. `app.instagram_send_stops` keeps both reasons as
history (K3, D21). Release 2 narrows `chk_channel_accounts_plan_stop`.

### 7.4 Permissions

No change — `channel-account:read` and `channel-account:manage` gate the remaining routes.

### 7.5 Common to every route

As today: base `/api/v1/app`; team organizations only (`422` on a write, `404 team_organization_required` on a read).

### 7.6 Objects returned

**Channel account summary** (route 6) and **Channel account** (routes 7, 9, 10): no `is_in_plan`; `plan_stop_reason`
reads `plan_ended` or `null` once R7 has run (`plan_limit` / `plan_downgrade` only on an account not yet released).
**Capabilities** (route 153): same blocker list; `plan_limit` and `plan_downgrade` carry fix `none`.

### 7.7 Routes

| Method | Path | Gate | What changes |
| --- | --- | --- | --- |
| POST | `/api/v1/app/social/channel-accounts/{channel_account_id}/activate` | `channel-account:manage`, `limit:channel_accounts_max` | **deleted** (route 11) — a call answers `404` |
| GET | `/api/v1/app/social/channel-accounts` | `channel-account:read` | rows lose `is_in_plan`; description drops "or in the plan" |
| GET | `/api/v1/app/social/channel-accounts/{channel_account_id}` | `channel-account:read` | answer loses `is_in_plan` |
| POST | `/api/v1/app/social/channel-accounts/{channel_account_id}/pause` · `…/resume` | `channel-account:manage` | answer loses `is_in_plan` |
| GET | `/api/v1/app/social/channel-accounts/{channel_account_id}/capabilities` | `channel-account:read` | `plan_limit`, `plan_downgrade` fix `upgrade` → `none` |

`DELETE /api/v1/app/social/channel-accounts/{channel_account_id}` (route 8): unchanged.

### 7.8 Request details

No change on the routes that remain (route 11's body `stop_channel_account_id` goes with the route).

### 7.9 Errors

| Route | Removed | Added |
| --- | --- | --- |
| 11 (deleted) | `409 channel_account_already_active` · `400 stop_channel_account_id` · `409 plan_account_limit` | — |

Locale keys out (en + es `errors.json`): `channelAccountAlreadyActive` (`:247`), `stopChannelAccountInvalid` (`:248`);
`planAccountLimit` (`:246`) leaves with its last user, the pick (Channel connection), in Entitlement's refusal change.

### 7.10 Rules worth knowing

- **Release of held accounts (CA7).** What: every live account holding `plan_downgrade` takes its organization's stop
  (none; `plan_ended` while read-only), its open `plan_downgrade` stop row ends and its lanes wake. How: the
  `repair-plan-stops` duty (every 15 minutes, `instagram-sending-repair.processor.ts:106-118`) also lists the
  organizations holding `plan_downgrade` (`listOrganizationsHoldingPlanStop({ reason: 'plan_downgrade', isMonthTurned:
  false })`, `channel-account.repository.ts:644-684`, index `idx_channel_accounts_plan_stop`) and adds the existing
  `plan-change` task with `change: 'backup'`. The task runs `applyOrganizationPlanStops` (CA3), then wakes each account
  whose stop got weaker (`instagram-plan-change.processor.ts:42-56,164-177`); the wake ends the stop rows no longer held
  (`endPlanStopsNoLongerHeld`, `instagram-send-stop.repository.ts:131-161`). Order: release-1 rollout (API and workers)
  → the first sweep on new workers releases everyone within 15 minutes → an account an old worker held again during the
  rollout is released by the next sweep → check `SELECT count(*) FROM app.channel_accounts WHERE plan_stop_reason =
  'plan_downgrade' AND connection_status <> 'revoked'` is `0` → release 2 removes the extra reason from the sweep.
  Safe to repeat: one job per organization per 15-minute slot (`instagramPlanStopBackupJobId`), a second run changes
  nothing, an organization with nothing held is not listed. Other option: a one-off command after the deploy adding the
  same tasks — a manual step that misses accounts re-held during the rollout.
- A held account in a read-only organization moves to `plan_ended` (still held, rightly); its `plan_downgrade` history
  row ends when `plan_ended` does. Accounts held by `plan_limit` drain the same way through the month wake (Instagram
  sending section).

### 7.11 Code changes (whole sub-domain)

| # | Change |
| --- | --- |
| CAC1 | **edit** · CA1 · R2: `channel-account-plan-stop.service.ts` (month port out, TSDoc); `channel-account.service.ts:802-803` branch; `channel-account.types.ts` `recordPlanStop?` and the `ChannelAccountPlanStopPort` comment; `channel-account.constants.ts:26-35` comment. Outside the folder: `src/domains/app/app.container.ts:1465` passes one argument. Tests: the `plan_limit` cases of `instagram-plan-change.integration.test.ts:194,211,258` (Instagram sending section). Docs: `channel-account.overview.md:42-43`. |
| CAC2 | **edit** · CA2 · R2: `readWeeklySummary` and `ChannelAccountWeeklySummary` drop `monthLimit` — lands with Notification's `notification-weekly-summary.processor.ts:57,213-217` and its tests (`notification-notices.integration.test.ts:136,177`). |
| CAC3 | **edit** · CA3 · R3: `applyOrganizationPlanStops` without the pick; `ChannelAccountPlanStopsInput` loses two fields — lands with Instagram sending's processor, event handler and job schema (`keptChannelAccountPublicIds` stays in the job, nullable; every writer writes `null` so an old worker in the rollout still parses it; the value is ignored — IS9). Tests: `instagram-plan-change.integration.test.ts:161,173,181` rewritten ("a move down holds no account; a repeat changes nothing"), `src/tests/e2e/plan-move-down.e2e.test.ts` (Subscription section). Docs: `channel-account.overview.md:44-48`. |
| CAC4 | **delete** · CA3 · R3: `channel-account-plan-stop.util.ts` and `__tests__/unit/channel-account-plan-stop.util.unit.test.ts`; **edit** `channel-account-entitlement.util.ts` — `readChannelAccountsMax` and its two imports out. |
| CAC5 | **delete** · CA4 · R3: route 11 — `channel-account.routes.ts:138-158`; `activateChannelAccount` and the `.activate` audit (`channel-account.controller.ts:136-155`, doc `:60-67`); `activateChannelAccountDto` and its type (`channel-account.dto.ts:20-30`); `validateActivateChannelAccount` (`channel-account.validator.ts:51-62`); `channelAccountAlreadyActiveError`, `stopChannelAccountInvalidError` (`channel-account-error.util.ts:27-40`); `activateAccount`, `findStopAccount`; doc lines (`channel-account.service.ts:265`, `channel-account.repository.ts:369`). Outside: `tooling/openapi/schema-map.ts:73,265-266`, `tooling/openapi/response-map/routes/app.ts:135-139`, the three `tooling/openapi/route-catalog/*.json` entries, `docs/routes.txt` (`pnpm routes:catalog`), `docs/reference/security/audit-logs.md:122` (the audit-action catalog test), `docs/reference/api/response-codes.md`, the two locale keys (en + es). Tests: `channel-account.integration.test.ts:669-822`, `channel-account.service.unit.test.ts:410-568`, `channel-account.validator.unit.test.ts:28`, `src/tests/global/authz-runtime-coverage.global.test.ts:207-208`, `src/domains/app/__tests__/unit/app.domain-wiring.unit.test.ts:264`. Docs: `channel-account.overview.md:25,57,69-70,82`. |
| CAC6 | **edit** · CA5 · R3: `is_in_plan` out of the serializer, the two output types and route 6's description (`channel-account.routes.ts:40`). OpenAPI: `tooling/openapi/response-map/schemas/app.ts:121,142,168,229`. Tests: `channel-account.serializer.unit.test.ts:75`, `channel-account.integration.test.ts:92,218,273`. |
| CAC7 | **edit** · CA6 · R3: `CHANNEL_ACCOUNT_BLOCKER_FIXES` — `plan_limit`, `plan_downgrade` → `none`. Tests: `channel-account-capabilities.integration.test.ts:229` expects `none`. OpenAPI regenerated (descriptions only; the blocker enum is unchanged). |
| CAC8 | **no code here** · CA7 · R7: the sweep line is Instagram sending's; this row adds the test "the backup releases an account held by `plan_downgrade`, ends its stop row and wakes its lanes; a second run changes nothing" (`instagram-plan-change.integration.test.ts`) and the count check to `plans/acceptance.md`. |

### 7.12 Nested sub-domains

None — the account is one folder. Release 2 follow-ups: drop `plan_limit` and `plan_downgrade` from
`CHANNEL_ACCOUNT_PLAN_STOP_REASON`, the blockers and `chk_channel_accounts_plan_stop`; drop the `plan_downgrade` filter of
`countActive`; take `plan_downgrade` out of the sweep.

---

## 8. Channel connection — final (rev 1, confirmed 2026-12-08)

Code: the **`channel-connection` sub-domain folder** — `src/domains/app/sub-domains/channel-connection/` — **Developer A's
folder — minimal edits, D10** (each edit is listed in 8.11 and recorded in `AS-BUILT.md`; nothing is sent to Developer A).

B1 removes the account cap from connecting (job 3, ROUTE row R3): the pick connects any number of accounts, the
`plan_room` object leaves the four answers that carry it, and the pick's `limit:channel_accounts_max` gate becomes
`open`. The trial step of the pick and `409 trial_used_by_account` stay until release 2 (D6); the organization lock stays.

### 8.1 Decisions (whole sub-domain)

| # | Decision |
| --- | --- |
| CC1 | **No cap on the pick.** Today `commitPick` counts the organization's not-revoked accounts under the account-limit lock and refuses `liveCount + picks > accountsMax` with `409 plan_account_limit`, nothing saved (`channel-connection.service.ts:1278-1284`); `accountsMax` comes from `readChannelAccountsMax` (`:860`). **After:** no count and no refusal; `commitPick` loses its `accountsMax` input and its `accountsUsed` answer. Stays: the lock (`:1251` — the token check's clean-up takes it too, `:1252-1253`), the connection re-check, the per-pick results, the 1–10 accounts per request (`CHANNEL_ACCOUNT_PICK_MAX`, `channel-connection.constants.ts:80` — a request bound, not a plan limit). Job 3, D13. |
| CC2 | **`plan_room` leaves four answers**: the callback (route 2 — `finishLogin`, `:401`, `:433-436`, the count `:573`), the shared assets' `meta.plan_room` (route 151, `:718-735`), the connect options (route 152, `:759-770`) and the pick (route 3, `:904-907`). With it go `readAccountsMax` (`:1537-1547`), `serializeChannelAccountPlanRoom` (`channel-connection.serializer.ts:92-105`), `ChannelAccountPlanRoomOutput` and its four fields (`channel-connection.types.ts:48-53,91,107,119,134`) and the account port's `countLiveAccounts` member (`:222` — nothing here reads it then; the account service keeps the method for route 64). The shared `plan_room` error field (`app.error.ts:63,84`, `error-handler.middleware.ts:110,143`) goes with Entitlement's refusal change (K8). D13. |
| CC3 | **`CHANNEL_ACCOUNTS_MAX_WITHOUT_PLAN`** (`channel-connection.constants.ts:83`, Free's 1 when no plan is readable) goes with its only reader, `readChannelAccountsMax` (Channel account CA3). |
| CC4 | **The trial step stays until release 2.** `isTrialing` (`:861`), `assertAccountsMayTrial` / `recordTrialAccounts` (`:1286-1288`, `:1323-1329`) and `ChannelConnectionTrialPort` (`channel-connection.types.ts:330-342`) are untouched: a trial already running (at most 7 days) still refuses an account that had a trial (`409 trial_used_by_account`) and records its accounts, exactly as today. No new trial starts after R6, so the step dies out on its own; release 2 deletes it. D6, D17, K1. |
| CC5 | **Plan-gate declarations (K5).** The pick declares `{ gates: ['limit:channel_accounts_max'] }` (`channel-connection.routes.ts:113`). **After:** an inline `{ open: 'connects accounts — every plan connects any number of accounts' }` (a reason one route uses stays inline, `entitlement.constants.ts:163`). The callback's open reason drops "(account_limit)" (`:70-72`). Other option: the shared `PLAN_GATE_OPEN_REASON.ACCOUNT` — its words ("an account already in the plan") do not fit a new account. |
| CC6 | **Route copy.** The descriptions of routes 2, 3, 151 and 152 name the plan's account limit or room (`channel-connection.routes.ts:77,118,164,179`). **After:** reworded without them. Job 9. |

### 8.2 Open questions

None — D6, D13 and job 3 answer the sub-domain.

### 8.3 Tables and relations

No table change. `billing.trial_accounts` keeps being written by a pick during a running trial until release 2 drops
it (D17).

### 8.4 Permissions

No change — `channel-account:manage` (start, callback, reconnect, pick, disconnect) and `channel-account:read`.

### 8.5 Common to every route

As today: base `/api/v1/app`; team organizations only; `X-Idempotency-Key` on the callback and the pick.

### 8.6 Objects returned

**Channel connect result** (route 2), **Channel account pick result** (route 3) and **Channel connect options**
(route 152): no `plan_room`. **Shared asset list** (route 151): `meta` keeps `is_complete` only.

### 8.7 Routes

| Method | Path | Gate | What changes |
| --- | --- | --- | --- |
| POST | `/api/v1/app/social/channel-connections/{channel_connection_id}/accounts` (3) | `channel-account:manage`; `limit:channel_accounts_max` → `open` | no cap, no `409 plan_account_limit`; answer loses `plan_room` |
| POST | `/api/v1/app/social/channel-connections/{provider}/callback` (2) | `channel-account:manage`; `open` | answer loses `plan_room`; open reason and description reworded |
| GET | `/api/v1/app/social/channel-connections/{channel_connection_id}/shared-assets` (151) | `channel-account:read` | `meta.plan_room` leaves |
| GET | `/api/v1/app/social/channel-connections/{provider}/connect-options` (152) | `channel-account:read` | `plan_room` leaves |

Unchanged: start (1), reconnect (40), list (4), get (42), disconnect (5), ad accounts (41), ads (15), deauthorize
(16), data deletion (17), the Instagram webhook (`GET` / `POST …/meta/webhooks/instagram`).

### 8.8 Request details

No change — the pick body stays `provider_account_ids` (1–10).

### 8.9 Errors

| Route | Removed | Added |
| --- | --- | --- |
| 3 | `409` · `plan_account_limit` (`limit`, `used`, `upgrade_required`, `plan_room`) | — |

Stays until release 2: `409 trial_used_by_account` on route 3 during a running trial (`trialUsedByAccount`, en + es
`errors.json:353`). Locale key out: `planAccountLimit` (en + es `errors.json:246`), with Entitlement's refusal change —
route 3 is its last user once route 11 is gone (Channel account CA4).

### 8.10 Rules worth knowing

- The account-limit lock keeps its job without the limit: a pick and the token check's unpicked clean-up (CN9) never
  interleave, so a connection the clean-up revoked is refused (`409 channel_connection_not_connected`), never given
  an account. Its name (`CHANNEL_ACCOUNT_LIMIT`, `resource-quota-lock.util.ts:54`) stays in release 1 (K8).
- One Instagram account is live in one organization at a time (`connected_elsewhere`) — not a plan rule; unchanged.

### 8.11 Code changes (whole sub-domain)

| # | Change |
| --- | --- |
| CCC1 | **edit** · CC1 · R3: `pickAccounts` (`:787-919`) and `commitPick` (`:1217-1332`) without the count and the refusal; TSDoc `:238`, `:781-795`. Tests: `channel-connection.integration.test.ts:474` (refuses picks over the limit) deleted; `:524` (racing picks) rewritten — two racing picks of different accounts both connect, the lock serializes them; one new case "an organization on Free connects a second and a third account"; the cap cases of `channel-connection.service.unit.test.ts`; `channel-connection-error.util.unit.test.ts:74-85` (Entitlement's refusal) deleted. |
| CCC2 | **edit** · CC2 · R3: `channel-connection.service.ts` (`finishLogin` `:354-602`, `listSharedAssets` `:643-744`, `getConnectOptions` `:746-785`, `pickAccounts`, `readAccountsMax` deleted), `channel-connection.serializer.ts`, `channel-connection.types.ts`, controller comment `:71`. OpenAPI: `tooling/openapi/response-map/schemas/app.ts:330-339,369,389,425,434,534,547`, `tooling/openapi/response-map/routes/app.ts:37`, `tooling/openapi/emitters/responses-builder.ts:138-146` (with Entitlement). Shared (K8, with Entitlement): `src/shared/errors/app.error.ts:63,84`, `src/shared/middlewares/core/error-handler.middleware.ts:110,143`, tests `src/tests/unit/errors/app.error.unit.test.ts:50,59`, `src/tests/unit/middleware/error-handler.middleware.unit.test.ts:73-94,261`. Tests: `channel-connection.integration.test.ts:234-241,436-443,493-518,831-834,932`, `channel-connection.serializer.unit.test.ts:101-107`. Docs: `src/FLOWS.md:443,445,472,479,502`, `docs/reference/api/response-codes.md:84`, `channel-connection.overview.md:71,151-153`. |
| CCC3 | **delete** · CC3 · R3: the constant `CHANNEL_ACCOUNTS_MAX_WITHOUT_PLAN` (the constants file stays) — with Channel account CAC4. |
| CCC4 | **edit** · CC5, CC6 · R3: `channel-connection.routes.ts` — the pick's declaration, the callback's open reason, four descriptions. `plan-gate-coverage.global.test.ts` passes (each route still declares). OpenAPI regenerated; `docs/routes.txt` unchanged (it shows no plan gates). |

Trial step: no code change in release 1 (CC4).

### 8.12 Nested sub-domains

| Nested sub-domain | Folder (`…/channel-connection/…`) | What B1 changes | Status |
| --- | --- | --- | --- |
| 8.A Channel connection | folder root | CC1–CC6 (CCC1–CCC4) | final (rev 1, confirmed 2026-12-08) |
| 8.B Meta callbacks, token, usage, checks | `channel-connection-meta/`, `channel-connection-meta-callback*`, `channel-connection-token*`, `channel-connection-usage*`, `channel-connection-check*`, `queues/`, `workers/` | nothing | no change |

Release 2 follow-ups: delete the trial step (`isTrialing`, the trial port and its wiring in `src/domains/app/app.container.ts`
and `src/worker-containers.ts`, `409 trial_used_by_account`, `trialUsedByAccount` en + es); consider renaming the
lock now that no limit is behind it.

---

## 9. Instagram sending — final (rev 1, confirmed 2026-12-08)

Code: `src/domains/app/sub-domains/instagram-sending/` (the root, `queues/`, `workers/`, `events/`; nested
`instagram-outgoing-message/`, `instagram-attachment/`) — **Developer A's folder — minimal edits, D10**. Every change
in 9.11 is marked **delete** or **edit**, nothing is sent to Developer A, and each one is recorded in `AS-BUILT.md`.

B1 here: the send claim keeps counting DMs but never refuses, locks or stops for the month; the 80 % / 100 %
notices and their backup check go; route 64 keeps `used` and `resets_on` only; `plan_limit` is never written again
and the month wake stays one release only to drain it; the 15-minute plan-stop repair also releases `plan_downgrade`
holders for one release (D27); the plan-change job reads the old picker field and ignores it; the reply lane rotates its
lines on `multiple_public_reply_lines`. ROUTE rows R2, R3, R5, R7.

### 9.1 Decisions

| # | Decision (today → after) |
| --- | --- |
| IS1 | **The send claim never refuses on the month** (job 1, K6, R2). Today `instagram-send-gate.service.ts` `guardMonth` (:536-567) reads the month and, near the limit, takes the `MESSAGE_MONTH_LIMIT` advisory lock and every lane row (`instagram-send-lane.repository.ts:474-500`); `checkMonth` (:483-514) refuses `month_limit` (starting `plan_limit` on every live account, :499, :749-773) or `month_busy` (:504) and tells a crossed 80 / 100 % line after commit (:505-512); a claim that fills the month starts `plan_limit` too (:677-679). After: no limit read, no month lock, no refusal, no plan stop, no notice; the claim still adds the DM (`addToMonth`, :654-659) and tombstones the Redis copy. `monthLimit` (:122-123), `isMonthLimitReached` (:148-149), `MonthGuard` (:173) and the `monthNotice` option (:211) go; `monthPeriod` stays. |
| IS2 | **The send core reads no limit** (job 1, R2). Today `instagram-send-core.service.ts` reads `readMonthLimit` before each claim (:243-244, :1285-1287, :1477-1479); a `month_limit` refusal holds the lane as `plan_limit` (:762-770); `month_busy` returns the ticket (:1089, :1101); the reasons are in `instagram-sending.types.ts:383, :395`. After: the read, both branches and both reasons go; `readMonthPeriod` (:250, :1289, :1481) stays. |
| IS3 | **The month count service only counts** (K6, D9, R2). Today `message-month-count.service.ts:81` implements the channel account's plan-stop port: `readOrganizationPlanStop` (:210-214, answers `plan_limit`), `readMonthLimitReached` (:227-249, go-live and broadcast send), `readMonthLimit` (:258-264, send core). After: the three go with the port and the `entitlementService` argument; `readMonth`, `readMonthFromDatabase`, `readMonthPeriod`, the Redis copy, `app.message_month_counts` and its 13-month clean-up stay. `addMessages` (:183-199) stays: the survey notes say delete it as dead, but only tests call it and it is no limit — not B1's. |
| IS4 | **The month notices go** (D7, R2). Today `message-month-notice.service.ts` tells 80 % / 100 % (`billing.usage_threshold`, key `month-limit:<month>:<line>`) from the claim and from the every-minute backup check `workers/message-month-notice-check.{processor,constants}.ts` (scheduler `message-month-notice-check`, `scheduler.ts:683-685`), which reads `listOrganizationsCountedSince` (`message-month-count.repository.ts:272-290`); `MESSAGE_MONTH_NEARLY_SHARE` is `instagram-sending.constants.ts:235`. After: all deleted, except the job name `MESSAGE_MONTH_NOTICE_CHECK_JOB_NAME`, kept one release for 13.1 NT3's no-op branch. Stored notices and preference rows stay (D7). |
| IS5 | **Route 64 keeps the count only** (D9, D13, D6; R2 and R3; RC-30). Today `serializeAppUsage` (`instagram-sending.serializer.ts:196-240`) answers `direct_messages {used, limit, resets_on, state}`, `channel_accounts {used, maximum}` and notices with `direct_message_limit_nearly` / `_reached` (:214-219); the service reads the limit and `readChannelAccountsMax` (`instagram-sending.service.ts:174-181`). After: `direct_messages {used, resets_on}`, `channel_accounts {used}`, notices `payment_failed`, `plan_ended`, `trial_ending` (stays, D6), `being_set_up`, `paused`. The period is today's (D9). `limit`, `state` and the two notices go in R2; `maximum` in R3. |
| IS6 | **`plan_limit` is never written; the month wake drains it for one release** (D14, D27, D12; R2, R7). Today the claim starts `plan_limit` (IS1), the plan-stop read answers it while the month is full (IS3, through `channel-account-plan-stop.service.ts:52-54`), and `repair-month-wake` hands a `month-wake` task only to organizations holding it since before their month turned (`workers/instagram-sending-repair.processor.ts:115`, `isMonthTurned`; in period mode the task itself waits for the period to turn). After: nothing writes it, and in release 1 the month wake lifts every remaining `plan_limit` stop without waiting for the month to turn: the repair passes `isMonthTurned: false` always, so every holder gets one `month-wake` task within a minute (job id per organization and hour, :148-151); the task's `applyOrganizationPlanStops` no longer meets a full month (IS3), so it moves `plan_limit` → none (or `plan_ended` while read-only), closes the open stop rows (`endPlanStopsNoLongerHeld`, `instagram-send-stop.repository.ts:131-161`) and wakes the lanes (`isWeakerPlanStop`). Release 2 removes the month wake. Other option: drain with a one-off only — but old send workers still running in the rollout can write `plan_limit` after it; the wake catches them. |
| IS7 | **Readers that act on the month stop reading `plan_limit`** (D21, R2). The 7-day expiry writes `plan_limit` as the message reason (`instagram-sending-repair.service.ts:125-139`) → `expired` (and from R3 `plan_downgrade` → `expired` too). The repair SQL wakes a `plan_limit` account's reply lane (`instagram-sending-repair.repository.ts:214, :253`) → free accounts only. The watch estimate ends a `plan_limit` hold at the month end (`instagram-sending-watch.service.ts:391-402`; `monthEndsAt`, `instagram-sending-watch.repository.ts:27-28, :230-252`) → any plan stop is endless. `stopStrength` ranks `plan_limit` (`workers/instagram-plan-change.processor.ts:41-56`) → a stop holds (1), none (0). Other option for `stopStrength`: leave it to release 2 (it only ranks a value). |
| IS8 | **Kept in release 1** (correction to the survey notes, which list them for deletion; D21, K3). `PLAN_STOP_REASONS` keeps `plan_limit` (`instagram-send-stop.repository.ts:30-34`) — the drain closes the open stop rows with it. `OWNER_PROBLEM_UNTOLD_STOP_REASONS` keeps it (`workers/instagram-owner-problem-email.constants.ts:43-46`; only the comment :28-31 changes) — else a row still open at deploy is mailed as `long_stop` an hour later. `PLAN_STOP_HELD_LANES.plan_limit` stays (`instagram-sending.constants.ts:244-250`) — rows carry the value until drained and the map is typed by the stop reason. Release 2 removes them with the wake. |
| IS9 | **The plan-change job reads the old picker field** (D13, K4, R3). Today `queues/instagram-plan-change.job.schema.ts:40-48` is `.strict()` with `keptChannelAccountPublicIds` required (nullable); the event handler writes the picked ids (`events/instagram-plan-change.event-handlers.ts:43-46`); the processor passes them and `mayActivate` (:130-136). After: the field stays in the schema, accepted and ignored; every writer writes `null` (an old worker still running in the rollout parses a new job; a new worker parses an old one); the processor passes neither (with sub-domain 7's `applyOrganizationPlanStops`). Release 2 drops the field. |
| IS10 | **Free reply lines rotate** (D11, R5, after R1). Today the line pick (`instagram-reply-lane.service.ts:498-502, :533`) takes line 1 unless `reply_like_person` is on (`canUseReplyLikePerson`, `app.container.ts:1093-1101`), so Free with `multiple_public_reply_lines` on would still send line 1. After: the pick asks `multiple_public_reply_lines` through one more port, `canUseMultiplePublicReplyLines` (the same one feature check, `canChannelAccountUseFeature`); `reply_like_person` keeps its pacing use (:213-284). Other option: one generic `canUseFeature(target, feature)` port in place of `canUseReplyLikePerson`. |
| IS11 | **The send-claim job gate empties** (K5, K8; R2, R3). Today `worker-registration.registry.ts:202-209` `SEND_CLAIM_PLAN_GATE` names `limit:message_month_limit` and `limit:channel_accounts_max` (intake jobs, `broadcast-audience`, `retry-failed`, `repair-broadcast-start`). After: R2 drops the month key; R3 drops the last one → `{ open: PLAN_GATE_OPEN_REASON.SENDING }`, the one shared reason (10.1 AU3). `month-wake` and `repair-month-wake` keep `ENFORCES_PLAN` in release 1. |
| IS12 | **AMBER D27 — held `plan_downgrade` accounts are released by the 15-minute plan-stop repair** (D14, D27, R7, WC-6). Today nothing releases them: `repair-plan-stops` (scheduler `instagram-repair-plan-stops`, every 15 minutes) lists `plan_ended` holders only (`workers/instagram-sending-repair.processor.ts:106-118`, :109-112). After, in release 1: the duty lists `plan_ended` holders and then `plan_downgrade` holders — a second keyset pass with the existing one-reason read (`listOrganizationsHoldingPlanStop({ reason: 'plan_downgrade', isMonthTurned: false })`, `channel-account.repository.ts:644-684`, no repository change), inside the same budget — and adds the same `plan-change` (`backup`) task. The task runs `applyOrganizationPlanStops`, which no longer holds accounts over a count (7.1 CA3), so the account takes its organization's stop and its lanes wake. Safe to repeat: one job per organization per 15-minute slot (`instagramPlanStopBackupJobId`, so an organization holding both reasons gets one task), a second run changes nothing; it also catches an account an old pod holds again during the rollout. Release 2 drops `plan_downgrade` from the duty. Other option: R7's one-off — one `plan-change` (`backup`) task per organization holding `plan_downgrade` or `plan_limit`, through `listOrganizationsHoldingPlanStop` and `enqueueInstagramDatabaseTask`, then a check; a manual step that misses accounts re-held during the rollout. The Stripe quantity reset (WC-13) stays a one-off — section 3's, not this one. |

### 9.2 Open questions

IS12 is **AMBER D27**: confirm the 15-minute repair (recommended), or take the one-off. Every other decision follows the
recommendation; IS8 corrects the survey notes.

### 9.3 Tables and relations

No schema change in release 1 (K1). Data the rows touch: `app.message_month_counts` (kept, K6);
`app.channel_accounts.plan_stop_reason` (`plan_limit` / `plan_downgrade` drained; `chk_channel_accounts_plan_stop`
keeps both — release 2 narrows it); `app.instagram_send_stops` (open plan rows closed by the drain);
`app.instagram_send_lanes` (held lanes woken); `app.instagram_outgoing_messages.reason` (`plan_limit` history, D21).

### 9.4 Permissions

No change: route 63 `instagram-account:read`, route 64 `organization:read`.

### 9.5 Common to every route

As today: base `/api/v1/app`, `Authorization: Bearer`, reads only (no `X-Idempotency-Key`), team organizations
only (`404 team_organization_required`).

### 9.6 Objects returned

**App usage** (route 64) — before: `direct_messages {used, limit, resets_on, state}`, `channel_accounts {used, maximum}`,
`notices[] {kind, ends_on}`. After: `direct_messages {used, resets_on}`, `channel_accounts {used}`, `notices[]` whose
`kind` is `payment_failed` · `plan_ended` · `trial_ending` · `being_set_up` · `paused`.
**Sending status** (route 63): no change in shape.

### 9.7 Routes

| # | Method | Path | Gate | What B1 changes | Row |
| --- | --- | --- | --- | --- | --- |
| 64 | GET | `/api/v1/app/usage` | `organization:read` | drops `limit`, `state`, the two `direct_message_limit_*` notices (RC-30); drops `channel_accounts.maximum` | R2, R3 |
| 63 | GET | `/api/v1/app/social/instagram/accounts/{channel_account_id}/sending-status` | `instagram-account:read` | no code change; once drained, `plan_stop.reason` is never `plan_limit` / `plan_downgrade` (RC-29); its OpenAPI enum keeps them as history until release 2 | R2, R7 |

### 9.8 Request details

No request change. Route 64's response is 9.6.

### 9.9 Errors

No route error is removed (route 64 had none for the limit). The claim's internal refusals `month_limit` and
`month_busy` go (IS1, IS2).

### 9.10 Rules worth knowing

- DMs are counted exactly as today (K6); nothing blocks on the count.
- During the rolling deploy old send workers still enforce the month (plan rows keep `message_month_limit` until
  release 2) and may write `plan_limit`; the month wake drains each holder within a minute (IS6).
- Deploy noise: an in-flight `check-month-limit-notices` job — 13.1 NT3 keeps a no-op branch and its declaration one
  release; its scheduler is removed on boot by `reconcileOrphanSchedulers` (`scheduler.ts:987`). The plan-change / `month-wake`
  schema is tolerant both ways (IS9). `month-wake` and `repair-month-wake` keep their names in release 1, so nothing
  in flight breaks; release 2, which removes them, must plan for a late task failing its schema and a late
  `repair-month-wake` throwing `UnrecoverableError` (:95) into the dead letters.
- Release order for held accounts (IS6, IS12, D27): release-1 rollout (API and workers) → the month wake lifts every
  `plan_limit` holder within a minute and `repair-plan-stops` every `plan_downgrade` holder within 15 minutes → an
  account an old pod holds again is caught by the next run → check `SELECT count(*) FROM app.channel_accounts WHERE
  plan_stop_reason IN ('plan_limit', 'plan_downgrade') AND connection_status <> 'revoked'` is `0` and no open
  `app.instagram_send_stops` row has either reason → release 2 removes the month wake and the second pass.
- Stored notifications keep their rendered text, so deleting the notice copy (13.11 NTC4) changes no old row.
- Out of scope: the weekly summary's always-calendar-month period (D25).

### 9.11 Code changes

| # | Change |
| --- | --- |
| ISC1 | **edit** — IS1 (R2): `instagram-send-gate.service.ts` deletes `guardMonth`, `checkMonth`, `startPlanLimit`, `MonthGuard`, the `monthLimit` input, `isMonthLimitReached`, `month_limit` / `month_busy` and the `monthNotice` and `laneService` options (wiring `app.container.ts:983-987`); **delete** `countOrganizationLanes`, `lockOrganizationLanes` (`instagram-send-lane.repository.ts:474-500`); K8: `MESSAGE_MONTH_LIMIT` leaves `resource-quota-lock.util.ts:68`. Tests: **delete** `__tests__/unit/instagram-send-gate.month-cap.db.unit.test.ts`, `__tests__/e2e/instagram-month-limit.e2e.test.ts` (replaced by one case "the 1,001st DM of a Free month goes and the lanes never stop", in `__tests__/integration/instagram-sending.integration.test.ts`); **edit** `instagram-broadcast-lane.service.db.unit.test.ts:356`. |
| ISC2 | **edit** — IS2 (R2): `instagram-send-core.service.ts` (:243-244, :762-770, :1089, :1101, :1285-1287, :1477-1479), `instagram-sending.types.ts:383, :395`, `app.container.ts:1065`. Tests: `instagram-send-core.service.db.unit.test.ts` (month cases), `instagram-send-fence.db.unit.test.ts`, `__tests__/factories/instagram-lane-harness.factory.ts`, `__tests__/e2e/instagram-reconnect-flow.e2e.test.ts` (drop `readMonthLimit`). |
| ISC3 | **edit** — IS3 (R2): `message-month-count.service.ts` deletes the three reads, the port and `entitlementService` (docs :61-80; wiring `app.container.ts:504-508`); sub-domain 7 builds its plan-stop service without the port (`app.container.ts:1465`). Tests: `instagram-send-lane.service.db.unit.test.ts`. |
| ISC4 | **delete** — IS4 (R2): `message-month-notice.service.ts`, `workers/message-month-notice-check.processor.ts`; **edit** `workers/message-month-notice-check.constants.ts` (keeps only the job name, release 1 — 13.11 NTC3), `message-month-count.repository.ts` (`listOrganizationsCountedSince`), `instagram-sending.constants.ts:234-235`, `app.container.ts:144, :283, :509-514, :525, :986`, registry :580 (the `monthNotice` wiring; the :527 declaration stays with NTC3), `scheduler.ts:20, :248, :681-686`. Tests: **delete** the 80 % case `__tests__/integration/instagram-sending-notices.integration.test.ts:79` and `decideMessageMonthLine` (`instagram-owner-problem-email.unit.test.ts:89-94`); **edit** `src/tests/unit/infrastructure/queue/scheduler.unit.test.ts:265-280`. Docs: `src/FLOWS.md:1104-1135` (the month line trigger and the backup check). Locale keys: 13.11 NTC4. |
| ISC5 | **edit** — IS5 (R2; `maximum` R3): `instagram-sending.service.ts:29-46, :141-182`, `instagram-sending.serializer.ts:160-240` (`meterState` goes), `instagram-sending.types.ts:102-128`, route text `instagram-sending.routes.ts:49`; OpenAPI `tooling/openapi/response-map/schemas/app.ts:1782-1827` (schema + example). Tests: `instagram-sending.serializer.unit.test.ts`, `instagram-sending.service.unit.test.ts`, `instagram-sending.integration.test.ts:279-331`. |
| ISC6 | **edit** — IS6 (R2, R7; D14, D27): `workers/instagram-sending-repair.processor.ts:115` → `isMonthTurned: false`, with its doc :44-59 and `instagram-sending-repair.constants.ts:13-17` ("drains `plan_limit` — release 1 only"). Tests: **edit** `instagram-sending-repair.month-wake-period.unit.test.ts` (false in both counting modes); `instagram-plan-change.integration.test.ts:194, :211` (no `plan_limit` re-derived), `:258` → "a held `plan_limit` ends at the next wake run, any day of the month, and the lanes wake". Docs: `docs/reference/runtime/workers-and-events.md:90`. |
| ISC7 | **edit** — IS7 (R2; the expiry's `plan_downgrade` R3): `instagram-sending-repair.service.ts:125-139, :689-692`, `instagram-sending-repair.repository.ts:70, :214, :253`, `instagram-sending-watch.service.ts:391-402`, `instagram-sending-watch.repository.ts:27-28, :230-252`, `workers/instagram-plan-change.processor.ts:41-56`, comments `workers/instagram-owner-problem-email.constants.ts:28-31`, `workers/instagram-owner-problem-email.processor.ts:127`. Tests: `instagram-sending-repair.service.db.unit.test.ts:479`, `instagram-sending-watch.processor.db.unit.test.ts`, `channel-account/__tests__/unit/channel-account-plan-stop.util.unit.test.ts:72-81`. |
| ISC8 | **edit** — IS9 (R3): `queues/instagram-plan-change.job.schema.ts:36-48` (field kept, nullable, ignored), `events/instagram-plan-change.event-handlers.ts:43-46` (writes `null`), `workers/instagram-plan-change.processor.ts:92-136`. Tests: `instagram-plan-change.event-handlers.unit.test.ts`, a parse case with an old job carrying ids; `instagram-plan-change.integration.test.ts:161-193` (with sub-domain 7). |
| ISC9 | **edit** — IS10 (R5): `instagram-reply-lane.service.ts:166-190, :498-502, :533`, doc `instagram-send-pace.util.ts:162-164`, `app.container.ts:1093-1101`. Tests: `instagram-reply-lane.service.db.unit.test.ts:202-211, :374` (Free: lines rotate, the reply still goes as OFF). |
| ISC10 | **edit** — IS11 (R2, R3): registry `SEND_CLAIM_PLAN_GATE` :202-209; `src/PATTERNS.md:142`, `agent-os/skills/be-workers-events/SKILL.md:252`. Test: `plan-gate-coverage.global.test.ts` (unchanged, must stay green). |
| ISC11 | **edit** — IS12 (R7; D14, D27): `workers/instagram-sending-repair.processor.ts:106-118` — `repair-plan-stops` runs its holder listing for `plan_ended`, then for `plan_downgrade` (each its own keyset pages, one budget), with its doc :44-59 and the duty's comment `instagram-sending-repair.constants.ts:22-26` ("and `plan_downgrade` — release 1 only"). Tests: **edit** `__tests__/unit/instagram-sending-repair.month-wake-period.unit.test.ts` (or a sibling unit file) — the backup duty reads both reasons and adds one task per organization; the integration case "the backup releases an account held by `plan_downgrade`, ends its stop row and wakes its lanes; a second run changes nothing" in `instagram-plan-change.integration.test.ts` (shared with 7.11 CAC8). Docs: `docs/reference/runtime/workers-and-events.md:90` (the backup also lists `plan_downgrade` in release 1). The zero-count checks go to `plans/acceptance.md`. Release 2: drop the second pass. |
| ISC12 | **edit** — docs for the whole sub-domain (R2–R5): `instagram-sending.overview.md:60, :115, :120, :259, :276, :281-293`; TSDoc on every changed export (`pnpm tsdoc:check`); `docs/routes.txt` unchanged (same paths and gates). |

### 9.12 Nested sub-domains

| Nested sub-domain | Folder | Status |
| --- | --- | --- |
| Instagram outgoing message | `instagram-sending/instagram-outgoing-message/` | no change — its reason list keeps `plan_limit`, `plan_downgrade` as history (`instagram-outgoing-message.constants.ts:140-141`, D21) |
| Instagram attachment | `instagram-sending/instagram-attachment/` | no change |

---

## 10. Automation (+ automation-outcome) — final (rev 1, confirmed 2026-12-08)

Code: `src/domains/app/sub-domains/automation/` (with `automation-run/`, `automation-backfill/`) and its sibling
`src/domains/app/sub-domains/automation-outcome/` — **Developer A's folder — minimal edits, D10**. Every change in
10.11 is marked **delete** or **edit**, nothing is sent to Developer A, each is recorded in `AS-BUILT.md`, and
`automation.validator.ts` is never changed (K2).

B1 here: go-live — which is also resume (`automation.overview.md:81`) — drops its month check, its
`month_limit_reached` item and the top-level `resets_on`; the go-live route's plan gate and text drop the month; the
failed-message retry route, whose only gate was the month, declares an open reason (K5); the trace stops pointing a
`plan_limit` stop at "upgrade the plan". ROUTE row R2 only.

### 10.1 Decisions

| # | Decision (today → after) |
| --- | --- |
| AU1 | **Go-live has no month check** (job 2, R2; `operations.go-live-no-month-check`; RC-31). Today `listGoLiveProblems` runs check 4 through the month port (`automation.service.ts:1432-1447`: `ports.monthLimit.readMonthLimitReached`, item `channel_account_id · month_limit_reached` naming `resets_on`), and the refusal carries `resets_on` at the top level (`monthLimitRefusalFields`, :288-296, used at :253). The port is `AutomationServicePorts.monthLimit` (:127-128) of type `AutomationMonthLimitPort` (`automation.types.ts:363-380`), wired at `app.container.ts:883`. After: the check, the item, the top-level field, the port and its type go; every other check (account, content, feature check, starter questions, link name, one live first-message, files) is unchanged and still reads the one entitlement snapshot. A paused automation goes live again whatever the month's count. |
| AU2 | **The go-live route forgets the month** (K5, R2). Today `automation.routes.ts:161-168` declares `read_only`, the PRO gates, `feature:starter_questions` and `limit:message_month_limit`; the description (:173) says "the month limit not reached" and explains `month_limit_reached` / `resets_on`. After: `limit:message_month_limit` leaves the list (the route keeps gates, so no open reason); the description drops both month sentences. |
| AU3 | **The failed-message retry route declares an open reason** (K5, R2; RC-32). Today `automation.routes.ts:245` declares `{ gates: ['limit:message_month_limit'] }`, its only gate. After: `{ open: PLAN_GATE_OPEN_REASON.SENDING }` — one new shared reason, added once to `entitlement.constants.ts:167-180` (sub-domain 2's file) in this row: "sends or re-sends messages — sending has no plan limit; a read-only organization's plan stop holds its lanes". The contact retry (12.1 CT1) and, from R3, the send-claim job gate (9.1 IS11) cite the same reason. The description (:250) stays — DMs still count. Other option: a literal reason on each route, as `keyword-test` does (:265) — rejected: three places share one reason. Clients see no change. |
| AU4 | **The trace stops sending a `plan_limit` stop to "upgrade"** (D21, R2). Today `automation-outcome/automation-trace.util.ts:32` maps `plan_limit` → fix `upgrade_plan`. After: the entry goes; an old step stopped by the month now answers `fix: null` (nothing lifts it any more — upgrading no longer changes the month). `plan_feature_off` → `upgrade_plan` (:33) stays. Other option: keep it until release 2 — the old trace keeps pointing at an upgrade that does nothing. |
| AU5 | **History values stay** (D21, K3). `automation-run/automation-run.constants.ts:265, :288` keep `plan_limit` in the public-reply and hide skip reasons; `app.automation_outcome_day_counts` and the comment-log checks keep it. Nothing writes it after R2 (9.1 IS6, IS7). |

### 10.2 Open questions

None — every decision follows the recommendation.

### 10.3 Tables and relations

No change. `app.automations`, `app.automation_runs`, `app.automation_comment_logs` and
`app.automation_outcome_day_counts` keep their checks; their `plan_limit` values are history (AU5).

### 10.4 Permissions

No change: go-live and retry need `automation:update`; the two trace routes `contact:read` and
`instagram-account:read`.

### 10.5 Common to every route

As today: base `/api/v1/app`, `Authorization: Bearer`, team organizations only; the retry needs `X-Idempotency-Key`.

### 10.6 Objects returned

No change. The go-live refusal body (`409 automation_not_ready`) loses its top-level `resets_on` (10.9). A trace
step's `fix` is `null` for an old `plan_limit` stop (AU4).

### 10.7 Routes

| # | Method | Path | Gate | What B1 changes | Row |
| --- | --- | --- | --- | --- | --- |
| 32 | POST | `/api/v1/app/automations/{automation_id}/go-live` | `automation:update` | no month check, no `month_limit_reached` item, no `resets_on`; plan gate and text without the month (RC-31) | R2 |
| 37 | POST | `/api/v1/app/automations/{automation_id}/failed-messages/retry` | `automation:update` | plan gate `{ open: SENDING }`; nothing changes for the client (RC-32) | R2 |
| — | GET | `/api/v1/app/contacts/{contact_id}/trace` | `contact:read` | an old `plan_limit` stop answers `fix: null` (AU4); no code change in contact | R2 |
| — | GET | `/api/v1/app/social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/trace` | `instagram-account:read` | as above | R2 |

Every other automation route (27–31, 33–36, 38–39, the keyword test, health) is unchanged.

### 10.8 Request details

No request change. Go-live keeps its strictly empty body.

### 10.9 Errors

| Route | Removed | Kept |
| --- | --- | --- |
| 32 | the `409 automation_not_ready` item `channel_account_id · month_limit_reached` and the body's top-level `resets_on` | every other item; `403 organization_read_only`; `403 plan_lacks_feature` |

### 10.10 Rules worth knowing

- Go-live never reads the month; sending still counts every DM (K6).
- During the rolling deploy an old API instance may still refuse a go-live at the old limit; the same call goes
  through once the rollout ends.
- `resets_on` leaves `APP_ERROR_FIELD_KINDS` (`src/shared/errors/app.error.ts:44-48, :59`, K8) only when its last
  user goes — go-live here and the month refusal of sub-domain 2 (`entitlement-refusal.util.ts:87-88`), all in R2.
- `automation.validator.ts` is untouched: the month check lives in the service, not the validator.

### 10.11 Code changes

| # | Change |
| --- | --- |
| AUC1 | **edit** — AU1 (R2): `automation.service.ts` deletes check 4 (:1432-1447), `monthLimitRefusalFields` (:288-296) and its `.withFields` (:253), `ports.monthLimit` (:127-128) and their docs (:120-125, :750-760, :1416-1417); **delete** `AutomationMonthLimitPort` (`automation.types.ts:363-380`); **edit** `app.container.ts:883` and the now unused `messageMonthCountService` argument of `createAutomationServices` (:832, :845, :1705). Locale: **delete** `errors.json` `automationProblems.month_limit_reached` (en :383, es :383). Tests: **edit** `__tests__/integration/automation.integration.test.ts:449` → "a full month never blocks go-live: only `account_not_connected` is listed"; **delete** the describe "the month item names the day sending resumes" (:467-538, en / es and both counting modes). Docs: `automation.overview.md:53, :83`; `docs/reference/api/response-codes.md:81`; OpenAPI from the route text and `tooling/openapi/emitters/responses-builder.ts:121-125` (`resets_on`, with 11.11 BRC1). |
| AUC2 | **edit** — AU2 (R2): `automation.routes.ts:161-168` (drop `limit:message_month_limit`) and :173 (text). OpenAPI regenerated from the route schema. Test: `src/tests/global/plan-gate-coverage.global.test.ts` stays green. |
| AUC3 | **edit** — AU3 (R2): `automation.routes.ts:245` → `{ open: PLAN_GATE_OPEN_REASON.SENDING }`; the reason added to `src/domains/billing/sub-domains/entitlement/entitlement.constants.ts:167-180` (first user; 12.11 CTC1 and 9.11 ISC10 reuse it). Test: `plan-gate-coverage.global.test.ts`. Docs: no route doc names the gate; `src/PATTERNS.md:142` (the job declarations) moves with 9.11 ISC10. |
| AUC4 | **edit** — AU4 (R2): `automation-outcome/automation-trace.util.ts:32` deletes `plan_limit: 'upgrade_plan'`. Test: a case in `automation-outcome/__tests__/unit/automation-trace.util.unit.test.ts` — a `plan_limit` stop has `fix: null`, `plan_feature_off` still `upgrade_plan`. Docs: `automation-run/automation-run.overview.md:73` (`plan_limit` is history). OpenAPI: no change (the `fix` enum is not pinned). |
| AUC5 | **no change** — AU5: no code; `automation-outcome/__tests__/unit/automation-outcome-reasons.policy.unit.test.ts` stays green (the reason check keeps `plan_limit`); the acceptance searches (R8) list `automation-run.constants.ts:265, :288` as history. |

### 10.12 Nested sub-domains

| Nested sub-domain | Folder | Status |
| --- | --- | --- |
| Automation run | `automation/automation-run/` | no change — skip reasons keep `plan_limit` as history (AU5) |
| Automation backfill | `automation/automation-backfill/` | no change (its `past_comments` switch is sub-domain 1's data, R1) |
| Automation outcome (sibling) | `automation-outcome/` | AU4 only |

---

## 11. Broadcast — final (rev 1, confirmed 2026-12-08)

Code: `src/domains/app/sub-domains/broadcast/` (with `broadcast-segment/`, `broadcast-recipient/`). Not one of
Developer A's folders (D10 does not apply here).

B1 here: sending a broadcast (route 75) no longer refuses with `409 message_month_limit_reached`; the month port,
the route's `limit:message_month_limit` gate and its text go. The broadcast lane itself (sub-domain 9) never stops
for the month either (9.1 IS1). ROUTE row R2 only.

### 11.1 Decisions

| # | Decision (today → after) |
| --- | --- |
| BR1 | **Sending is never refused for the month** (job 1, R2; `operations.broadcast-send-no-month-check`; RC-33). Today `sendBroadcast` checks the month inside its locked unit (`broadcast.service.ts:456`) through `assertMonthLimitNotReached` (:714-736), which asks the month port and throws `buildPlanRefusal({ reason: 'message_month_limit_reached', limit, used, resets_on })`; the port is `BroadcastMonthLimitPort` (`broadcast.types.ts:147-158`), `BroadcastServicePorts.monthLimit` (:212-221), wired at `app.container.ts:445`. After: the check, the method, the port and its wiring go; the send keeps its other checks in the same order — status (`409 transition_not_allowed`), account (`409 instagram_not_connected`), completeness (`422 broadcast_incomplete`) — and the `broadcasts` feature check. |
| BR2 | **The send route forgets the month** (K5, R2). Today `broadcast.routes.ts:141` declares `['read_only', 'feature:broadcasts', 'limit:message_month_limit']`; the description (:146) explains the `409 message_month_limit_reached` with `limit`, `used`, `resets_on`. After: `['read_only', 'feature:broadcasts']` (still gates, so no open reason); the description drops that sentence. |
| BR3 | **The refusal reason leaves with sub-domain 2** (R2). Broadcast is the only caller of `message_month_limit_reached` (`entitlement-refusal.util.ts:10, :23, :87-88`; the `errors:messageMonthLimitReached` copy). Sub-domain 2 removes the reason from the refusal builder in the same row; this sub-domain only stops calling it, and the copy goes with it (11.11 BRC1). |
| BR4 | **The audience job follows the send-claim gate** (K5). `broadcast-audience` and `repair-broadcast-start` declare `SEND_CLAIM_PLAN_GATE`; they follow 9.1 IS11 (R2 drops the month key, R3 the last). No broadcast code reads a plan limit at send time. |

### 11.2 Open questions

None — every decision follows the recommendation.

### 11.3 Tables and relations

No change. `app.broadcasts`, `app.segments`, `app.broadcast_recipients` keep their checks; a recipient's reason (free-form,
`chk_broadcast_recipients_reason`) copied from its message may be `plan_limit` from before (history, D21).

### 11.4 Permissions

No change: route 75 needs `automation:update`.

### 11.5 Common to every route

As today: base `/api/v1/app`, `Authorization: Bearer`, team organizations only; route 75 needs `X-Idempotency-Key`.

### 11.6 Objects returned

No change: route 75 answers the broadcast.

### 11.7 Routes

| # | Method | Path | Gate | What B1 changes | Row |
| --- | --- | --- | --- | --- | --- |
| 75 | POST | `/api/v1/app/broadcasts/{broadcast_id}/send` | `automation:update` | never `409 message_month_limit_reached`; plan gate `read_only` + `feature:broadcasts`; text without the month (RC-33) | R2 |

Every other broadcast and segment route (70–74, 76, 77–82) is unchanged.

### 11.8 Request details

No change: `mode` `now` · `scheduled` (`scheduled_at`) · `when_chat_opens` (`open_wait_days` 1–7).

### 11.9 Errors

| Route | Removed | Kept |
| --- | --- | --- |
| 75 | `409 message_month_limit_reached` with `limit`, `used`, `resets_on` | `409 transition_not_allowed`, `409 instagram_not_connected`, `422 broadcast_incomplete`, `403 plan_lacks_feature`, `403 organization_read_only`, `400` on a field |

### 11.10 Rules worth knowing

- A broadcast's messages are still counted as DMs when sent (K6); nothing waits on the count.
- During the rolling deploy an old API instance may still refuse a send at the old limit; the same call (a new
  `X-Idempotency-Key`) goes through once the rollout ends.
- `resets_on`, `limit` and `used` stay documented in `tooling/openapi/emitters/responses-builder.ts:103-125` only while
  a refusal still sends them; sub-domain 2 removes `message_month_limit_reached` from those texts in R2.

### 11.11 Code changes

| # | Change |
| --- | --- |
| BRC1 | BR1, BR3 (R2): `broadcast.service.ts` deletes the call (:456), `assertMonthLimitNotReached` (:714-736) and the month in its docs (:130-140, :395-410); `broadcast.types.ts` deletes `BroadcastMonthLimitPort` (:147-158) and `monthLimit` (:212-221); `app.container.ts:445` and the now unused `messageMonthCountService` argument of `createBroadcastServices` (:427, :432, :1739). Locale: delete `errors.json` `messageMonthLimitReached` (en :402, es :402) with sub-domain 2's refusal change. Tests: `__tests__/unit/broadcast.service.unit.test.ts` — drop the port (:126) and the month part of "refuses a send the plan's switch, the status, the connection or the month refuses" (:213-235); `__tests__/integration/broadcast.integration.test.ts:500` → keeps the broken-account `409`, and a send over the old Creator month count goes; **delete** the describe "the month refusal names the day sending resumes" (:553-621, en / es and both counting modes); `src/tests/unit/middleware/error-handler.middleware.unit.test.ts:87-88, :231` (its example reason, with sub-domain 2). Docs: `docs/reference/api/response-codes.md:77-91` (with sub-domain 2). |
| BRC2 | BR2 (R2): `broadcast.routes.ts:141` (gate) and :146 (text); OpenAPI regenerated from the route schema (`pnpm docs:check`). Test: `src/tests/global/plan-gate-coverage.global.test.ts` stays green. `docs/routes.txt` unchanged (same path, idempotency and permission). |

### 11.12 Nested sub-domains

| Nested sub-domain | Folder | Status |
| --- | --- | --- |
| Broadcast segment | `broadcast/broadcast-segment/` | no change (its `segments` switch is sub-domain 1's data) |
| Broadcast recipient | `broadcast/broadcast-recipient/` | no change — old results keep their reasons (history, D21) |

---

## 12. Contact — final (rev 1, confirmed 2026-12-08)

Code: `src/domains/app/sub-domains/contact/` (with `contact-tag-event/`, `contact-bulk-action/`). Not one of
Developer A's folders (D10 does not apply here).

B1 here: one declaration. The failed-message retry route's only plan gate was the month
(`limit:message_month_limit`), so it now declares the shared open reason (K5). Nothing in the contact folder reads a
plan limit (searched: `contact.routes.ts:193` is the only hit). ROUTE row R2 only.

### 12.1 Decisions

| # | Decision (today → after) |
| --- | --- |
| CT1 | **The retry route declares an open reason** (K5, R2; RC-34). Today `contact.routes.ts:193` declares `{ gates: ['limit:message_month_limit'] }` — a declaration only: the route itself never checked the month (the send claim did, 9.1 IS1). After: `{ open: PLAN_GATE_OPEN_REASON.SENDING }`, the one shared reason added by 10.1 AU3 ("sends or re-sends messages — sending has no plan limit; a read-only organization's plan stop holds its lanes"). The description (:198) stays: retried messages still count in the month. Clients see no change. Other option: reuse `PLAN_GATE_OPEN_REASON.CONTACT` (:74, :95, :213) — rejected: that reason says "no paid work", and a retry sends. |
| CT2 | **The contact trace changes only for old rows** (D21, R2). `GET …/contacts/{contact_id}/trace` reads the trace of sub-domain 10: an old step stopped by `plan_limit` now answers `fix: null` (10.1 AU4). No contact code changes. |
| CT3 | **Outcome reasons stay** (D21, K3). `GET …/contacts/{contact_id}/automation-outcomes` keeps listing `plan_limit` outcomes recorded before release 1 (`app.automation_outcome_day_counts`); nothing records new ones. |

### 12.2 Open questions

None.

### 12.3 Tables and relations

No change.

### 12.4 Permissions

No change: the retry needs `contact:update`; the trace and the outcomes `contact:read`.

### 12.5 Common to every route

As today: base `/api/v1/app`, `Authorization: Bearer`, team organizations only; the retry needs
`X-Idempotency-Key` and a strictly empty body.

### 12.6 Objects returned

No change.

### 12.7 Routes

| # | Method | Path | Gate | What B1 changes | Row |
| --- | --- | --- | --- | --- | --- |
| 26 | POST | `/api/v1/app/contacts/{contact_id}/failed-messages/retry` | `contact:update` | plan gate `{ open: SENDING }`; nothing changes for the client (RC-34) | R2 |
| — | GET | `/api/v1/app/contacts/{contact_id}/trace` | `contact:read` | an old `plan_limit` stop answers `fix: null` (10.1 AU4); no contact code change | R2 |

Every other contact route is unchanged.

### 12.8 Request details

No change.

### 12.9 Errors

None removed: route 26 never refused for the month (the send claim held the message instead).

### 12.10 Rules worth knowing

- A retried message goes through the normal sending rules and is counted as a DM when sent (K6); the month never
  holds it again (9.1 IS1).
- The retry job `retry-failed` declares the send-claim gate and follows 9.1 IS11.

### 12.11 Code changes

| # | Change |
| --- | --- |
| CTC1 | CT1 (R2): `contact.routes.ts:193` → `{ open: PLAN_GATE_OPEN_REASON.SENDING }` (the reason itself lands with 10.11 AUC3, in the same row). Tests: `src/tests/global/plan-gate-coverage.global.test.ts` stays green; the contact retry integration cases run unchanged. OpenAPI and `docs/routes.txt`: no change (the plan gate is not published). Docs: none in the contact folder (`contact.overview.md` never names the month); `src/PATTERNS.md:142` ("a send meets the claim's `limit:message_month_limit`") moves with 9.11 ISC10. |

### 12.12 Nested sub-domains

| Nested sub-domain | Folder | Status |
| --- | --- | --- |
| Contact tag event | `contact/contact-tag-event/` | no change |
| Contact bulk action | `contact/contact-bulk-action/` | no change (its job `contact-bulk-action` stays `open: CONTACT`) |

---

## 13. Notification — final (rev 1, confirmed 2026-12-08)

Code: `src/domains/notify/sub-domains/notification/` and `src/shared/constants/notification.constants.ts` —
**Developer A's folder — minimal edits, D10** (the backup-check branch lives in `instagram-webhook/`, also Developer
A's). Every change there is marked **delete** or **edit**, nothing is sent to Developer A, each one goes in
`AS-BUILT.md`. The preference routes live in `src/domains/user/` (not Developer A's) and follow the kind list.

B1 here: the notification kind `direct_message_limit` goes, so the preference screen lists eight kinds; the weekly
summary shows DMs used, never "of limit"; the month notices' copy goes. The type `billing.usage_threshold` and every
stored notification, preference and policy row stay (D7). ROUTE rows R2 and R8.

### 13.1 Decisions

| # | Decision (today → after) |
| --- | --- |
| NT1 | **The kind `direct_message_limit` leaves** (D7, R2; RC-35, RC-36). Today `NOTIFICATION_KINDS` holds it (`notification.constants.ts:142-148`: type `billing.usage_threshold`, automation editors, email and in-app on), route 135 answers nine kinds (the serializer maps `NOTIFICATION_KINDS`) and route 136 accepts it (`z.enum(NOTIFICATION_KIND_NAMES)`, `user-notification-preferences.dto.ts:27`; the cap is kinds × channels, :8-10). After: eight kinds; route 135 no longer lists it; route 136 accepts and ignores it for one release (D32 — the entry is dropped before the save; release 2 refuses it with the existing unknown-kind `400`); the cap becomes 24 by itself. The type stays in `NOTIFICATION_TYPES` (:28) in no kind, so its stored preference rows are ignored by the read (`user-notification-preferences.serializer.ts:18-20`); nothing sends the type any more (9.1 IS4). Other option: accept the kind on route 136 and ignore it for one release (like K4), in case a frontend build still sends it — the settings screen saves only the switch flipped, so only a person flipping that switch on an old build would see the `400`. |
| NT2 | **The weekly summary shows DMs used only** (job 1, R2; D25 keeps the period as it is). Today `WeeklySummary` carries `monthLimit` (`workers/notification-weekly-summary.processor.ts:44-58`) and the email picks `weeklySummaryMonthLimitLine` ("{{used}} of {{limit}} DMs") when a limit is set (:213-218); sub-domain 7 fills it from `message_month_limit` (`channel-account.service.ts:1532`). After: the field goes and the email always reads `weeklySummaryMonthLine` ("This month so far: {{used}} DMs."); sub-domain 7 stops returning it (7.11 CAC2, same row). |
| NT3 | **The old backup check answers "skipped" for one release** (D7, D12; deploy noise). Today the intake queue's worker routes `check-month-limit-notices` to the backup check (`instagram-webhook/workers/instagram-webhook.worker.ts:147-151`; scheduler :683-685; declaration `worker-registration.registry.ts:527`). After R2 the scheduler entry is gone and `reconcileOrphanSchedulers` removes it from Redis at boot (`scheduler.ts:987-1016`), but a job already waiting would reach the worker. So in release 1 the branch only returns `{ skipped: true }`; the job-name constant and the `:527` declaration stay, because `plan-gate-coverage.global.test.ts` reads the routed name (`src/tests/helpers/worker-job-names.ts:56`) and wants a declaration for it. Release 2 removes the branch, the constant and the declaration. Other option: delete the branch now — a leftover job then has no branch, fails its payload parse (:182-186) and dead-letters with an alert, to be cleared by hand. |
| NT4 | **The month notices' copy goes** (D7, D8; R2). Today en and es `common.json` hold `weeklySummaryMonthLimitLine` (:38), `directMessageLimitNearlyTitle` / `Message` (:39-40) and `directMessageLimitReachedTitle` / `Message` (:44-45). After: all five deleted in both locales. Stored notifications keep the title and message rendered when they were written (`notification-notice.service.ts:170-171`), so no old row changes. |
| NT5 | **What stays** (D7, D6, D22, K3). The type `billing.usage_threshold`; stored `notify.notifications`, preference and organization policy rows (policies are keyed by type); `billing.trial_ending` in the `billing` kind until running trials end (D6, `notification.constants.ts:174`); `billing.plan_choice_required` (D22, :175); `weeklySummaryMonthLine`. |
| NT6 | **No limit wording in notification copy** (D8, R8). `billingPlanChoiceRequiredMessage` (en/es :35) says "runs on Free's limits" → "runs on Free until you choose Creator or Studio." (es "funciona con Free hasta que elijas Creator o Studio."). `ownerProblemPlanSwitchOffMessage` (:57, the `plan_downgrade` email, sub-domain 9's) says "over the new plan's limits … Choose which accounts stay on" — release 1 can still send it only when an old pod writes `plan_downgrade` during the rollout, and the 15-minute repair lifts that hold (9.1 IS12). Recommendation: reword it to "@{{username}} stopped sending after the plan change. It starts again by itself in a few minutes." (and es) and remove it in release 2. Other option: keep the copy as is until release 2 and list it as an allowed hit in R8's acceptance search. |

### 13.2 Open questions

Settled as AMBER defaults, confirm at approval: NT1 → D32 (an update still sending `direct_message_limit` is accepted and ignored for one release); NT6 → D33 (reword both messages now, en and es); NT3 → D34 (the no-op branch stays one release).

### 13.3 Tables and relations

No schema change. `auth.user_notification_preferences` rows of `billing.usage_threshold` stay, unread by the screen;
`notify.notifications` rows of the type stay in the feed; organization policy rows stay (keyed by type).

### 13.4 Permissions

No change: both routes need a signed-in person only.

### 13.5 Common to every route

As today: base `/api/v1`, `Authorization: Bearer`, personal or team organization; the PUT needs no
`X-Idempotency-Key`.

### 13.6 Objects returned

**Notification preferences** (routes 135, 136) — before: nine `kinds[]` in the screen's order. After: eight; the
`direct_message_limit` entry is gone, every other entry and its fields are unchanged.

### 13.7 Routes

| # | Method | Path | Gate | What B1 changes | Row |
| --- | --- | --- | --- | --- | --- |
| 135 | GET | `/api/v1/users/me/notification-preferences` | signed in | lists eight kinds, not `direct_message_limit` (RC-35) | R2 |
| 136 | PUT | `/api/v1/users/me/notification-preferences` | signed in | `direct_message_limit` accepted and ignored for one release (D32), an unknown kind in release 2; at most 24 items (RC-36) | R2 |

Every other route is unchanged: `/api/v1/notify/notifications*` (stored `billing.usage_threshold` rows still listed)
and `/api/v1/tenancy/organization/notification-policies*` (keyed by type).

### 13.8 Request details

Route 136: `kinds[].kind` is one of the eight kinds; 1–24 items (was 1–27).

### 13.9 Errors

None removed. Route 136 accepts and ignores `direct_message_limit` for one release (D32); release 2 refuses it with the existing `400` validation.

### 13.10 Rules worth knowing

- Deploy noise: a `check-month-limit-notices` job left in Redis at deploy is answered `{ skipped: true }` (NT3); no
  scheduler adds new ones after the first new boot. Release 2 removes the branch.
- An old send worker still running in the rollout can still tell an 80 % / 100 % notice (it renders the copy itself),
  so a few may appear during the rollout; none after it.
- Out of scope: the weekly summary's always-calendar-month period (D25).

### 13.11 Code changes

| # | Change |
| --- | --- |
| NTC1 | **edit** — NT1 (R2; D7, D32; RC-35, RC-36): the preferences update drops a `direct_message_limit` entry instead of refusing it, for one release; `src/shared/constants/notification.constants.ts:142-148` (the kind block goes), doc :116 "nine" → "eight". User folder (not Developer A's; comments and text only — the code follows the list): `user-notification-preferences.dto.ts:8, :17, :19` (8 × 3, 1–24), `.serializer.ts:16`, `.service.ts:64`, `.types.ts:35`, route text `src/domains/user/user.routes.ts:352` (the kind list) and :371 (1–24). Tests: `user-notification-preferences.integration.test.ts:124, :136` (eight), :157-168 (use `weekly_summary`), plus "PUT with `direct_message_limit` → 200, the entry ignored and nothing stored for it" (RC-36, D32); `.serializer.edge.unit.test.ts:15-24`; `.service.unit.test.ts:80-82`; `.validator.unit.test.ts:17-26, :32` (24 items; 28 is still over). OpenAPI: `tooling/openapi/response-map/schemas/auth-user.ts:127` (the kind enum) and the route text. Docs: `user-notification-preferences.overview.md:10, :14, :42`, `src/domains/user/user.overview.md:33`. Unchanged and green: `notification-recipients.unit.test.ts:148` (walks the list). |
| NTC2 | **edit** — NT2 (R2): `workers/notification-weekly-summary.processor.ts:44-58` (`monthLimit` and its doc go), :213-218 (always `weeklySummaryMonthLine`); lands with 7.11 CAC2. Tests: `__tests__/integration/notification-notices.integration.test.ts:136, :177` (drop `monthLimit`) and one check that the email reads "This month so far: 400 DMs.". |
| NTC3 | **edit** — NT3 (R2): `app/sub-domains/instagram-webhook/workers/instagram-webhook.worker.ts` — imports :32 and :41 go (:35, the job name, stays), the `monthNotice` field :70-71 goes, the branch :147-151 returns `{ skipped: true }` (comment "release 1 only — a job left from the removed scheduler"), doc :89-91; registry :580 wiring goes with 9.11 ISC4, the :527 declaration stays. Tests: `instagram-webhook/__tests__/unit/events/worker/instagram-webhook.worker.unit.test.ts` — **delete** `runMonthNoticeCheckMock` (:16-18) and the processor mock (:185-191); **edit** :163 and the case at :356-362 (the job answers `{ skipped: true }`, calls nothing); `plan-gate-coverage.global.test.ts` stays green. Release 2: delete the branch, the constant and the declaration. |
| NTC4 | **delete** — NT4 (R2): en and es `src/shared/locales/<locale>/common.json` keys `weeklySummaryMonthLimitLine` (:38), `directMessageLimitNearlyTitle` / `Message` (:39-40), `directMessageLimitReachedTitle` / `Message` (:44-45), in the same row as their last users (NTC2, 9.11 ISC4); `locale-parity.global.test.ts` keeps both locales equal. Docs: `src/domains/notify/notify.overview.md:50` (drop "the month's 80 % / 100 %"); `src/FLOWS.md:1104-1135` moves with 9.11 ISC4. |
| NTC5 | **no change** — NT5: no code. Stay green unchanged: `seed/notification.faker.ts:11`, `src/tests/helpers/rls-matrix.helper.ts:416, :425`, `permission-route-matrix.security.test.ts:216`, the organization-notification-policy tests (they use the kept type). |
| NTC6 | **edit** — NT6 (R8; D8): en and es `common.json:35` (`billingPlanChoiceRequiredMessage`) and :57 (`ownerProblemPlanSwitchOffMessage`, if NT6's recommendation is taken). Tests: any test matching the old text (search "Free's limits", "new plan's limits"). |

### 13.12 Nested sub-domains

None: the notification sub-domain has no nested folders. Its sibling `webhook` (`webhook-event`,
`webhook-delivery`): no change.

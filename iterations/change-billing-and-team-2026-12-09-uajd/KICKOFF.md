# KICKOFF — change-billing-and-team-2026-12-09-uajd

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `change-billing-and-team-2026-12-09-uajd` |
| Mode | initial (Baseline `none`) — builds on the frozen B1 `change-flowdm-no-limits-2026-12-08-rmdc` |
| Intake mode | `brief` |
| Intake note | 1 received (BRIEF.md) · from scratch |
| Drop placed | 2026-12-09 |
| Intake hash | `073381e3a335` |
| Schema-routes | — (brief from scratch) |
| Branch | `feat/billing-and-team` (from `origin/feat/flowdm-no-limits` 7af0736 — [T2](plans/decisions.md)) |
| Process | trial ([`plans/trial-plan.md`](plans/trial-plan.md)) under the user's `/goal` ([T4](plans/decisions.md)) |
| Date | 2026-12-09 |

## 2. Goal and scope

Indian workspaces see and pay rupee prices; every workspace can move between monthly and yearly
billing from change-plan, with a preview of what it pays; a member cannot raise their own role; the
member list shows when each member was last active; the lapsed-plan read-only mode is on in
production.

**In scope:** `BRIEF.md` What changes 1–5 ([coverage](plans/coverage.md)). **Out of scope:** D15 —
plan feature text, taxes, moving subscriptions, other currencies, B1's release-2 items.

## 3. Locked decisions

D1–D15 and T1–T6 in [plans/decisions.md](plans/decisions.md). The design per sub-domain is
[plans/routes-final.md](plans/routes-final.md) (final, rev 1, all six sub-domains). One AMBER: D2 —
the INR amounts wait for the owner's confirmation; the code does not depend on the numbers.

## 4. Features and order

| Feature | Kind | Depends on | Story |
| --- | --- | --- | --- |
| currency-prices | screen | — | [story](plans/features/currency-prices/story.md) |
| interval-switch | flow | currency-prices | [story](plans/features/interval-switch/story.md) |
| own-role | screen | — | [story](plans/features/own-role/story.md) |
| last-seen | screen | — | [story](plans/features/last-seen/story.md) |
| read-only-production | flow | — | [story](plans/features/read-only-production/story.md) |

## 5. ROUTE

Each row's spec is the route-review sections it names. Driver: `/be-build-requirement` from the
approved row (CHANGE work); R1's new table also follows the schema-change chain
(be-schema-generator → be-sql-design-guard → be-db-migration-maintainer → be-rls-tenant-isolation-guard).

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Plan prices: `billing.plan_prices` (table, migration copying the USD prices and provider ids, INR rows, seed); every price read goes through it (price pick, provider-price lookup, catalog sync); plan reads add `prices` — routes-final § 1 | sub-domain | none | `/be-build-requirement` + schema-change chain | AC-1, AC-2 | Claude | planned |
| R2 | Workspace currency: INR or USD; set at team-workspace creation from the creating address's country; one-off recompute of existing rows; subscribe picks the price in the workspace currency — routes-final § 2, § 3 SB1 | sub-domain | R1 | `/be-build-requirement` (+ be-rls-tenant-isolation-guard) | AC-3, AC-4 | Claude | planned |
| R3 | Interval switch + preview: change-plan takes `billing_cycle`; direction with the cycle; `scheduled_billing_cycle`; the provider sync writes the cycle; the preview route (port, provider, client, fake) — routes-final § 3 | sub-domain | R2 | `/be-build-requirement` (+ be-idempotency-guard, be-api-contract-guard, be-contract-test-maintainer) | AC-5–AC-8 | Claude | planned |
| R4 | Own role: refuse a member changing their own role list (owner exempt) — routes-final § 5 MB2 | sub-domain | none | `/be-build-requirement` (+ be-i18n-message-guard) | AC-9 | Claude | planned |
| R5 | Last seen: refresh writes the user's activity time (5-minute window); the user-summary reader returns it; members carry `user.last_active_at` — routes-final § 4, § 5 MB1 | sub-domain | none (lane A: after R3, migrations one at a time) | `/be-build-requirement` (+ be-rls-tenant-isolation-guard, be-db-migration-maintainer) | AC-10, AC-11 | Claude | planned |
| R6 | Read-only in production: runbook + launch checklist + the exact hosted step (owner's action) — routes-final § 6 | flow | none | be-docs-maintainer | AC-12 | Claude | planned |

### Execution plan (trial step 10)

| Row | Work | Depends on | Files it touches | Shares files with | Parallel or dependent | Lane | Can start when |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | plan prices | none | `billing/sub-domains/plan/**`, a migration, `src/scripts/seed/stripe-catalog*`, `subscription.service.ts` (price pick), `stripe-payment-provider.ts` (price id), `stripe-webhook.service.ts` (lookup), plan factory | R2, R3 (subscription + provider + webhook files) | parallel | A | at once |
| R4 | own role | none | `tenancy/sub-domains/membership/membership.service.ts`, locales `en`/`es` `errors.json`, membership routes (description), membership tests | R5 (membership files, locales) | parallel | B | at once |
| R6 | read-only in production | none | `docs/deployment/**`, `plans/pending-and-deferred.md` | none | parallel | B | R4 merged into lane A (lane B is one at a time) |
| R2 | workspace currency | R2 -> R1 | `tenancy/sub-domains/organization/**`, tenancy + auth container wiring, a migration, `subscription.service.ts` (create) | R1, R3 | dependent | A | R1 done |
| R3 | interval switch + preview | R3 -> R2 | `billing/sub-domains/subscription/**`, `stripe-webhook/**`, `src/infrastructure/payment/**`, a migration, locales, contract tests | R1, R2 | dependent | A | R2 done |
| R5 | last seen | none (lane A order) | `auth/sub-domains/auth-session/**`, `auth.service.ts`, user repository, `membership.repository.ts` / serializer / types, a migration, `src/POLICIES.md` | R4 (membership, locales) | dependent | A | R3 done (migrations one at a time) and R4 merged |

Dependencies as arrows: `R2 -> R1`, `R3 -> R2`, `R5 -> R3` (lane A order only), `R5 -> R4` (shared
files). Lane A runs R1 → R2 → R3 → R5; lane B runs R4 → R6 and merges into lane A.

## 6. Requirements index

[data](plans/requirements/data.md) · [access](plans/requirements/access.md) ·
[operations](plans/requirements/operations.md) · [background](plans/requirements/background.md) ·
[notifications](plans/requirements/notifications.md) · [realtime](plans/requirements/realtime.md) ·
[integrations](plans/requirements/integrations.md) · [files](plans/requirements/files.md) ·
[quality](plans/requirements/quality.md)

## 7. Open AMBER items

| Item | Default taken | Who closes it |
| --- | --- | --- |
| D2 — INR amounts | Creator ₹2,499 / ₹1,999, Studio ₹6,799 / ₹5,399 a month | the owner, before INR prices go live in the provider |
| D4 — currency change before the first payment | none (support fix) | the owner, if a route is wanted |
| D13 — the hosted production flag | prepared, not written | the owner (or Claude after a yes) |

## 8. Standing deviations

None carried in (Baseline `none`); B1's list is context only (D15). New ones are written in
`AS-BUILT.md` at Close.

## 9. Definition of done

- Every ROUTE row `done`, each with its `AS-BUILT.md` row (Reviewed under the `/goal` at Close).
- `plans/acceptance.md` filled with evidence for AC-1 … AC-12.
- The Close gates of the trial (steps 16–19) green; `/be-pre-merge-review` with no open critical or major finding.
- `plans/frontend-route-map.md`, `plans/test-report.md` (+ trial results) and the log row written.
- Status `done`, then `frozen`; the final commit is local; the push waits for the user's yes (T3).

## 10. Verification

- **Acceptance** (Intake `brief`): the `BRIEF.md` acceptance criteria, traced in `plans/acceptance.md`.
- **Tests per row**: related tests only (trial › Related tests only, T5), from `--base` = the commit the row started from.
- **Close**: the `ci:quality` steps except property and contract tests (those only when picked), `pnpm test:rls-role:changed` + `pnpm sonar:scan` together, `/be-pre-merge-review`, `pnpm iteration:test-report`.

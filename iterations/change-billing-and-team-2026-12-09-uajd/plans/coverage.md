# Coverage — change-billing-and-team-2026-12-09-uajd

Mode `brief` · Intake hash `073381e3a335`. Every item of `intake-files/BRIEF.md` maps to a
requirement, a feature and an acceptance item. Planning is done only when no row is `open`.

## Coverage

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| `BRIEF.md` What changes 1 | Prices per plan × currency × interval, each with its provider price | `data.plan-prices` | currency-prices | AC-1, AC-2 | covered |
| `BRIEF.md` What changes 1 | Workspace currency: INR in India, USD elsewhere | `data.workspace-currency` | currency-prices | AC-3, AC-4 | covered |
| `BRIEF.md` What changes 1 | Plan list shows the prices in the workspace currency, both intervals | `operations.plan-list-prices` | currency-prices | AC-1 | covered |
| `BRIEF.md` What changes 2 | Change plan also changes the interval | `operations.interval-switch` | interval-switch | AC-5, AC-6, AC-7 | covered |
| `BRIEF.md` What changes 2 | Price preview before confirming | `operations.change-preview` | interval-switch | AC-8 | covered |
| `BRIEF.md` What changes 3 | No changing your own role | `access.own-role-fixed` | own-role | AC-9 | covered |
| `BRIEF.md` What changes 4 | Last seen in the member list, written on refresh, throttled | `operations.member-last-seen` | last-seen | AC-10, AC-11 | covered |
| `BRIEF.md` What changes 5 | Read-only for lapsed plans on in production | `operations.read-only-in-production` | read-only-production | AC-12 | covered |
| `BRIEF.md` Rules | Currency fixed once paid | `data.workspace-currency` | currency-prices | AC-4 | covered |
| `BRIEF.md` Rules | India from the best signal; unknown → USD | `data.workspace-currency` | currency-prices | AC-3 | covered |
| `BRIEF.md` Rules | Every paid plan has all four prices; Free none; unknown provider price cannot be offered | `data.plan-prices` | currency-prices | AC-2 | covered |
| `BRIEF.md` Rules | INR prices (owner's numbers) | `data.plan-prices` | currency-prices | AC-2 | covered (AMBER D2) |
| `BRIEF.md` Rules | Monthly → yearly now, charged now; yearly → monthly at end of year | `operations.interval-switch` | interval-switch | AC-5, AC-6 | covered |
| `BRIEF.md` Rules | Current plan + interval again takes back a scheduled change | `operations.interval-switch` | interval-switch | AC-7 | covered |
| `BRIEF.md` Rules | Preview changes nothing, safe to repeat | `operations.change-preview` | interval-switch | AC-8 | covered |
| `BRIEF.md` Rules | Own role refused; owner rules unchanged | `access.own-role-fixed` | own-role | AC-9 | covered |
| `BRIEF.md` Rules | Last seen throttled; same-workspace only | `operations.member-last-seen`, `access.member-last-seen` | last-seen | AC-10, AC-11 | covered |
| `BRIEF.md` Rules | Existing workspaces keep paying what they pay | `data.workspace-currency` | currency-prices | AC-4 | covered |
| `BRIEF.md` Out of scope | Plan feature text, taxes, moving subscriptions, other currencies, B1 release 2 | — | — | — | out-of-scope (D15) |

## Reconciliation

The brief has no PRD or schema-routes to reconcile against; it was checked against the code instead
(two read-only maps, 2026-12-09):

| Brief says | Code today | Verdict |
| --- | --- | --- |
| Workspaces are pinned to INR while plans are USD | `tenancy.organizations.currency` is forced to INR by a check; plans carry one USD price per interval | true — D3–D5 |
| A preview of the price | no preview anywhere; the payment port has none | new — D9 |
| Change plan with an interval | change-plan takes only the plan; the interval never changes; the provider sync never writes it | new — D7, D10 |
| Role change | the member update replaces the role list; no self check; the owner sets their own extra roles on purpose (D81(4)) | D11 keeps the owner's extra roles |
| Last seen on refresh | `auth.users.last_active_at` exists and is never written; members cannot read other users' rows directly | D12 — written on refresh, read through the user-summary reader |
| Read-only flag: config only | the flag exists (default off); hosted values live in the production environment file and the hosted environment | D13 — an outside write, prepared and handed to the owner |

## Delta

Brief from scratch — no Baseline. Context taken from B1 (`change-flowdm-no-limits-2026-12-08-rmdc`):
D8 (the frontend owns the plan feature text), its USD prices, and its Standing deviations (the
release-2 list stays out of scope — D15).

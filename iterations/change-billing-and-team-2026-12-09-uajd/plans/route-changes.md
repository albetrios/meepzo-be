# Route changes — change-billing-and-team-2026-12-09-uajd

Mode `brief` · Intake hash `073381e3a335` · 2026-12-09. Paths are proposals under `/api/v1`; the
built truth is `docs/routes.txt`.

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Plans | 0 | 2 | 0 |
| Subscriptions | 1 | 3 | 0 |
| Organization | 0 | 1 | 0 |
| Members | 0 | 2 | 0 |
| **Total** | **1** | **8** | **0** |

## Plans

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED | GET | `/billing/plans` | public | list plans — each plan adds its prices per currency × interval | `BRIEF.md` What changes 1 · D6 |
| RC-2 | CHANGED | GET | `/billing/plans/{plan_id}` | public | one plan — adds its prices | `BRIEF.md` What changes 1 · D6 |

## Subscriptions

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-3 | CHANGED | POST | `/billing/subscriptions` | subscription · manage | subscribe — charges the price in the workspace currency | `BRIEF.md` What changes 1 · D4 |
| RC-4 | CHANGED | POST | `/billing/subscriptions/{subscription_id}/change-plan` | subscription · manage | change plan — also takes the billing interval | `BRIEF.md` What changes 2 · D7, D8 |
| RC-5 | NEW | GET | `/billing/subscriptions/{subscription_id}/change-plan/preview` | subscription · manage | preview a plan or interval change — what is due now, the new recurring price, when it takes effect | `BRIEF.md` What changes 2 · D9 |
| RC-6 | CHANGED | GET | `/billing/subscriptions` and `/billing/subscriptions/{subscription_id}` | subscription · read | read — the scheduled change shows its interval | D10 |

## Organization

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-7 | CHANGED | GET | `/tenancy/organization` | member | the active workspace — `currency` is INR or USD (was always INR) | D3–D5 |

## Members

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-8 | CHANGED | GET | `/tenancy/organization/memberships` | membership · read | member list — each member's user shows when they were last active | `BRIEF.md` What changes 4 · D12 |
| RC-9 | CHANGED | PATCH | `/tenancy/organization/memberships/{membership_id}` | membership · update | change a member — refused when a member changes their own roles | `BRIEF.md` What changes 3 · D11 |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | `GET /billing/plans` | output | one USD price per interval | the same USD fields, plus every price per currency × interval | D6 |
| RC-2 | `GET /billing/plans/{plan_id}` | output | one USD price per interval | plus every price per currency × interval | D6 |
| RC-3 | `POST /billing/subscriptions` | behaviour | charges the plan's one (USD) price | charges the price in the workspace currency for the chosen interval | D4 |
| RC-4 | `POST …/change-plan` | input, behaviour | plan only; the interval never changes | plan and/or interval; monthly → yearly now and charged now; yearly → monthly at the end of the paid year | D7 |
| RC-6 | `GET /billing/subscriptions…` | output | scheduled change = plan + date | plus the interval it moves to | D10 |
| RC-7 | `GET /tenancy/organization` | output | `currency` always INR | INR or USD, by the workspace's country | D3 |
| RC-8 | `GET …/memberships` | output | no activity time | each member's user carries when they were last active (or none) | D12 |
| RC-9 | `PATCH …/memberships/{membership_id}` | behaviour | a member may change their own roles | refused (except the owner's extra roles) | D11 |

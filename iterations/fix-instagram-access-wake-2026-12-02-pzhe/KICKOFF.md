# KICKOFF — fix-instagram-access-wake-2026-12-02-pzhe

## 1. Header

Iteration `fix-instagram-access-wake-2026-12-02-pzhe` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, Intake hash `49ed5cc08138`) · Schema-routes — · 2026-12-02.

## 2. Goal and scope

When "Allow access to messages" comes back on (route 154 answers `on` and ends an `access_off` stop), the account's
waiting fast DMs leave at once, like the slow, reply and broadcast lanes — bug F3, measured 64 s against 2.6 s
(re-test 2026-11-30, Test 12, Pass B).

Cause: the `on` answer wakes only the three slow-queue lanes; a fast ticket that met the stop was dropped ("its end
wakes it"), and nothing on that end re-tickets it — only the repair's minute duty does.

- In scope: the access-on wake of the account's due waiting fast messages ([W-D1](plans/decisions.md),
  [W-D6](plans/decisions.md)–[W-D8](plans/decisions.md)); its tests; the comments that describe the wake.
- Out of scope: F1, F2, F4, F5; the plan-change wake; `wakeLaneTurns` itself; the repair's interval; the send core's
  own access-test pass. No table, route, background-work, env flag or locale change.

## 3. Locked decisions

- Option A, lite, backend only on `feat/instagram-automation` ([W-D1](plans/decisions.md), [W-D2](plans/decisions.md)).
- Tests: the user picks before every run — numbered table → pick → run only those ([W-D3](plans/decisions.md), RED;
  overrides the repository's automatic selection).
- Final proof is automated, in the session: bug test + route 154 replay + neighbours ([W-D4](plans/decisions.md)).
- Push policy: ask before every commit; push once after step 8 passes ([W-D9](plans/decisions.md)).
- Defaults to confirm with the go: due now only, cap 20 (W-D6); one wake method, contact optional (W-D7); only an `on`
  that ended a stop wakes (W-D8).

## 4. Features and order

One flow: the access-on wake. A1 (the failing test) → A2 (the fix) → A3 (Close) → A4 (step 8 re-test).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A1 | The bug test, red first: route 154 answering `on` after an `access_off` stop with a due waiting fast message on the account → its fast ticket is promoted or added; a later-dated one is not; a repeat `on` adds none (extends the route 154 integration suite and the lane service's held-wake suite) | flow | — | `/be-build-requirement` (be-test-generator) | AC-1–AC-3 | Claude | done |
| A2 | The fix: the contact wake takes an optional contact (account-wide when absent, due now, cap 20); the access check's `on` path calls it instead of the plain lane wake; the port type, TSDoc and the wake comments move with it | flow | A1 | `/be-build-requirement` (be-change-completeness-guard, be-tsdoc-export-guard) | AC-1–AC-4 | Claude | done |
| A3 | Close: the gates by the Test selection rule (each listed, the user picks), pre-merge review, `plans/acceptance.md`, `plans/test-report.md`, `done` → `frozen` | flow | A2 | `/be-iteration` (close) | AC-6 | Claude | done |
| A4 | Step 8 automated re-test on the frozen version: the bug test, a route 154 replay through the running stack (Meta stubbed to `on`, fast message checked `sent` in the database), the neighbouring tests — all by the Test selection rule | flow | A3 | bug fix process v4 step 8 | AC-5, AC-6 | Claude | done |

## 6. Requirements index

The `BRIEF.md` "What changes" and "Rules" sections; one acceptance item per `BRIEF.md` criterion in
[`plans/acceptance.md`](plans/acceptance.md).

## 7. Open AMBER items

W-D6, W-D7, W-D8 ([`plans/decisions.md`](plans/decisions.md)) — confirmed by the user's go.

## 8. Standing deviations

n/a — Baseline `none`. The change narrows a comment in the earlier IA3 decision (fix-instagram-automation-test-run:
"the fast lane keeps its own spread") — that comment is rewritten with the fix.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its summary and every row's test pick and
skips; the Close gates run as the user picked them; `plans/test-report.md` and its log row written; step 8 passed.

## 10. Verification

Brief mode: AC-1 to AC-6 (`intake-files/BRIEF.md`). The change stays in `src/domains/app/` (no `src/infrastructure/`,
`src/shared/` or tooling), so the escalation list is not touched: no full-suite run is needed. Every run — rows, Close,
step 8 — is offered as a numbered table and only the user's picks run ([W-D3](plans/decisions.md)).

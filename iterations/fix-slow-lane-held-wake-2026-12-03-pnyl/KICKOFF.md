# KICKOFF — fix-slow-lane-held-wake-2026-12-03-pnyl

## 1. Header

Iteration `fix-slow-lane-held-wake-2026-12-03-pnyl` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `c6ae167ffd1b`) · Schema-routes — · 2026-12-03.

## 2. Goal and scope

A new person's comment DM is never held back by another person's held opening DM: when an account's slow lane sleeps
on a message's time (the 24-hour opening rule), saving a DM due now wakes it.

- In scope: the save-time lane wake and the minute repair's idle wake (one shared idle rule, wider), for the lanes
  that rule serves (slow, reply — [P-D6](plans/decisions.md)); the bug test, the repair test and the signed webhook
  replay test.
- Out of scope: the 24-hour opening rule itself, the fast and broadcast lanes, routes, schema, migrations, the
  frontend, the repair's automation-state filter ([P-D8](plans/decisions.md)).

## 3. Locked decisions

- Fix option A: widen the idle rule to a lane asleep on `not_before` ([P-D1](plans/decisions.md)).
- Lite, backend only, `feat/instagram-automation` ([P-D2](plans/decisions.md)).
- Ask before every commit and before the freeze tests; push once after step 8, with the user's OK
  ([P-D3](plans/decisions.md)).
- Test selection rule: numbered table → the user picks → only those run; the bug's tests run only their own cases
  ([P-D4](plans/decisions.md)).
- Step 8 replay: signed comment webhook, Meta mocked ([P-D5](plans/decisions.md)).

## 4. Features and order

One flow: the wake. R1 (save-time wake + the bug test) → R2 (the repair) → R3 (the replay test) → R4 (close).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The bug test first (red today: a lane asleep on a held opening DM is not woken by a new person's save), then widen the save-time idle rule to a lane asleep on `not_before` with a later next run; the TSDoc and the D19 wording (WC-1) | background | — | `/be-build-requirement` (be-workers-events, be-test-generator, be-tsdoc-export-guard) | AC-1, AC-2, AC-4 | Claude | done |
| R2 | The minute repair's idle wake follows the same wider rule; one repair test (WC-2) | background | R1 | `/be-build-requirement` (be-workers-events, be-test-generator) | AC-3, AC-4 | Claude | done |
| R3 | The step 8 replay test: a signed comment webhook from a new person while another person's opening DM is held, Meta mocked — the new DM is sent, the held one still waits | flow | R1 | `/be-build-requirement` (be-test-generator) | AC-5 | Claude | done |
| R4 | Acceptance and close — `plans/acceptance.md`, the Close gates under the Test selection rule, the overviews that state the idle rule, `pnpm iteration:test-report` | flow | R1–R3 | — | AC-1–AC-5 | Claude | done |

## 6. Requirements index

`background.idle-wake-held-lane` (WC-1, WC-2 in [`plans/worker-changes.md`](plans/worker-changes.md)) — the only
requirement; each `BRIEF.md` acceptance criterion is one row of [`plans/acceptance.md`](plans/acceptance.md).

## 7. Open AMBER items

P-D6 (lanes covered), P-D7 (`not_before` only), P-D8 (repair's automation-state filter left as is) —
[`plans/decisions.md`](plans/decisions.md); confirmed by the user's go.

## 8. Standing deviations

n/a — Baseline `none`. Touches built behaviour of `fix-instagram-automation-test-run-2026-11-29-diec` (SN1, D19 —
the idle rule; D28 — only a message due now marks the lane, kept) and `fix-dm-engine-hardening-2026-11-27-yqjt`
(WC-13 — the repair's idle duty), each recorded in `AS-BUILT.md` as it changes.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its summary, the tests picked and skipped per
row; the Close gates the user picks green, the skipped ones with their one-line risk; `plans/test-report.md` and its
log row written; then step 8 (the automated re-test) green before any push.

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria (AC-1–AC-5). Tests are proposed by the selection rules
(`pnpm test:select`, list only) and **run only as the user picks** ([P-D4](plans/decisions.md)), the bug's tests
filtered to their own cases. The change touches only `src/domains/app/sub-domains/instagram-sending/` — nothing on the
escalation list, so no full suite. Step 8: the bug test, the replay test and the neighbouring tests the user picks,
on the frozen version.

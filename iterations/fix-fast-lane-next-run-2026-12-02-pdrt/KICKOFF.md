# KICKOFF — fix-fast-lane-next-run-2026-12-02-pdrt

## 1. Header

Iteration `fix-fast-lane-next-run-2026-12-02-pdrt` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, Intake hash `3116fb9d9c24`) · Schema-routes — · 2026-12-02.

## 2. Goal and scope

After message access goes off and on (or a resume, reconnect or passed test), the fast lane is not "late", so the
readiness watch stops warning every 10 s (F4).

- In scope: F4-1, F4-2 (`intake-files/BRIEF.md`).
- Out of scope: deployment; F5; the watch's interval and late limit; repairing rows already stuck (N-D5).

## 3. Locked decisions

N-D1, N-D2 (the user's fix and test); defaults N-D3–N-D6 ([`plans/decisions.md`](plans/decisions.md)).

## 4. Features and order

N1, then N2 Close.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| N1 | F4-1, F4-2 — `endStops` and `wake` write `next_run_at` NULL for lane `fast`, `now()` for the others; the access off → on test with `countLateLanes`; a `wake` test | flow | — | `/be-build-requirement` (be-test-generator, be-tsdoc-export-guard) | AC-1–AC-3 | Claude | done |
| N2 | Close: selected tests, static gates, test report and log row, acceptance | flow | N1 | — | AC-4 | Claude | done |

## 6. Requirements index

F4-1, F4-2; AC-1 … AC-4 in `plans/acceptance.md`.

## 7. Open AMBER items

N-D3–N-D6 — safe defaults, reported to the user.

## 8. Standing deviations

n/a — Baseline `none`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its summary; the selected tests and static
gates green; `plans/test-report.md` and the log row.

## 10. Verification

Brief mode: AC-1 to AC-4; N1 by the selection (T-1).

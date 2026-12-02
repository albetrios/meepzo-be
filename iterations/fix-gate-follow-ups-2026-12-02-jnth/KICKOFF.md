# KICKOFF — fix-gate-follow-ups-2026-12-02-jnth

## 1. Header

Iteration `fix-gate-follow-ups-2026-12-02-jnth` · Process **lite** · Mode initial · Baseline `none` · Intake mode `brief`
(`intake-files/BRIEF.md`, Intake hash `71b747f21ba5`) · Schema-routes — · 2026-12-02.

## 2. Goal and scope

A green-run stamp records when its own lane started, so the test report's per-lane minutes are the lane's.

- In scope: F-1–F-3 (`intake-files/BRIEF.md`): the lane's start in `run-parallel.ts` and `select-tests.ts`, no second
  stamp over `pnpm test`'s, the TSDoc.
- Out of scope: the other gate-test-reuse follow-ups; meepzo-fe; CI workflows.

## 3. Locked decisions

- Push once after the freeze; lite; backend only on `feat/instagram-automation`, no PR ([F-D1](plans/decisions.md)–
  [F-D4](plans/decisions.md)).
- Defaults to confirm with the go: `test:select` leaves `pnpm test`'s stamps as written (F-D5); Close runs the full suite
  once, since the change is gate tooling (F-D6) — superseded by the user: the affected tests only (F-D7).

## 4. Features and order

R1 (both runners, one helper-free change each, with their tests), then R2 Close.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | F-1–F-3 — `run-parallel.ts` and `select-tests.ts` take `startedAt` per lane (the tree still hashed once, first); `select-tests.ts` drops its re-record after delegating to `pnpm test`; `StampedCheck.startedAt` TSDoc; unit tests for both runners' lane starts | flow | — | `/be-build-requirement` (be-test-generator, be-tsdoc-export-guard) | AC-1–AC-3 | Claude | done |
| R2 | Close: the affected tests only (F-D7), `pnpm sonar:scan`, pre-merge review, test report and log row, acceptance | flow | R1 | — | AC-4 | Claude | done |

## 6. Requirements index

F-1 … F-3 — the `BRIEF.md` "What changes" bullets; AC-1 … AC-4 in `plans/acceptance.md`.

## 7. Open AMBER items

F-D5, F-D6 ([`plans/decisions.md`](plans/decisions.md)) — confirmed by the user's go.

## 8. Standing deviations

n/a — Baseline `none`, tooling only.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its summary; the Close gates green (the
affected tests only — F-D7, `pnpm sonar:scan` 0 issues); `plans/test-report.md` and the log row.

## 10. Verification

Brief mode: AC-1 to AC-4 (`intake-files/BRIEF.md`); R1 by the selection (T-1), the one full run at Close.

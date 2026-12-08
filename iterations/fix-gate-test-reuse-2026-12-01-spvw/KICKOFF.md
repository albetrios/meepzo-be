# KICKOFF — fix-gate-test-reuse-2026-12-01-spvw

## 1. Header

Iteration `fix-gate-test-reuse-2026-12-01-spvw` · Process **lite** · Mode initial · Baseline `none` · Intake mode `brief`
(`intake-files/BRIEF.md`, Intake hash `eab4e91648b1`) · Schema-routes — · 2026-12-01.

## 2. Goal and scope

An iteration runs only the tests its change can reach, never repeats a green proof on the same code, and reports how the
tests were chosen at every freeze.

- In scope: T-1–T-9 (`intake-files/BRIEF.md`): migration-aware selection, the lane honoured on "all", the green stamp
  and its reuse, Close by selection, the test report and the running log, the iteration flow docs and skills.
- Out of scope: meepzo-fe's sibling change (pending — not in this session); narrowing `src/shared` /
  `src/infrastructure` by additive vs behaviour-changed diffs ([G-D10](plans/decisions.md)); CI workflow changes.

## 3. Locked decisions

- Push once after the freeze; lite; backend only on `feat/instagram-automation` ([G-D1](plans/decisions.md)–
  [G-D3](plans/decisions.md)).
- No prompt to the user about tests; migrations by domain; a report at every freeze plus a running log
  ([G-D4](plans/decisions.md)–[G-D6](plans/decisions.md)).
- Defaults to confirm with the go: the stamp under `.git/meepzo-be-test-stamps/` keyed by tree hash (G-D7); reuse decided
  by running the selector on the diff since the stamped tree — a lane is rerun only when that diff selects a test in it
  (G-D8); this iteration's own Close runs the full suite once, since it changes gate tooling (G-D9).

## 4. Features and order

G2 first (smallest, unblocks lane-only runs), then G1 (migrations), G3 (stamp), G4 (Close profile, uses G1–G3), G5
(report and log, reads G3's stamps), G6 (flow docs, names G1–G5), G7 Close.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| G1 | T-3 — migration-aware selection in `tooling/vitest/test-selection.util.ts`: read each changed migration's schema-qualified tables, map them to the owning domain through its `*.schema.ts`, select that domain's tests + its schema's importers + the database policy tests (+ partition upkeep when month-split); shared objects, unreadable SQL → everything; `migrations/**` leaves `ESCALATION_GLOBS` only for those cases | flow | — | `/be-build-requirement` (be-test-generator) | AC-1 | Claude | done |
| G2 | T-5 — `--lane` honoured when the selection is everything (`select-tests.ts` → `run-parallel.ts` / `run-in-lane.ts`) | flow | — | `/be-build-requirement` | AC-2 | Claude | done |
| G3 | T-4 — the green stamp: written after a green `test:select --run`, `ci:local`, `test:rls-role(:changed)`, `sonar:scan` (tree hash, lanes, counts, selection); read by those runs and pre-push (`tooling/validate/pre-push-steps.ts`) — a lane whose diff since the stamped tree selects nothing is reused, with the reason printed | flow | — | `/be-build-requirement` (be-code-quality-guard) | AC-3 | Claude | done |
| G4 | T-2, T-6 — Close by selection: `pnpm ci:local --selected` (static gates always; tests by T-1–T-3, stamp-aware) | flow | G1–G3 | `/be-build-requirement` | AC-3 | Claude | done |
| G5 | T-8 — `pnpm iteration:test-report <iteration>` writes `plans/test-report.md` (six sections) and appends the row to `docs/reference/testing/test-selection-log.md` (first row back-filled: pipeline-tuning); `iteration:freeze-check` refuses a newly frozen iteration without both | flow | G3 | `/be-build-requirement` | AC-4 | Claude | done |
| G6 | The flow: `iterations/CLAUDE.md` steps 6–8, be-kickoff-iteration, be-iteration-planning, the iteration guide and process README, `testing-conventions.md` (Selecting / Selected tests at push), root `CLAUDE.md` Testing | flow | G1–G5 | be-docs-maintainer, be-agent-os-sync | AC-5 | Claude | done |
| G7 | Close by the new rules: full once (G-D9), pre-merge review, this iteration's own report and log row, acceptance | flow | G1–G6 | — | AC-6 | Claude | done |

## 6. Requirements index

T-1 … T-9 — the `BRIEF.md` "What changes" bullets; one acceptance item each in `plans/acceptance.md`.

## 7. Open AMBER items

G-D7, G-D8, G-D9 ([`plans/decisions.md`](plans/decisions.md)) — confirmed by the user's go.

## 8. Standing deviations

n/a — Baseline `none`. Changes the test steps every later iteration follows (`iterations/CLAUDE.md`, the skills).

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its summary; the Close gates green (the full
suite once, `pnpm test:rls-role`, `pnpm sonar:scan` 0 issues); `plans/test-report.md` and the log row written by the new
command.

## 10. Verification

Brief mode: AC-1 to AC-6 (`intake-files/BRIEF.md`); each row's tests by the selection (T-1), the one full run at Close.

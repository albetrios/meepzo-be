# Acceptance — fix-gate-follow-ups-2026-12-02-jnth

Brief mode: each item is a `BRIEF.md` acceptance criterion. Result and Evidence are filled at Close.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — two lanes stamped by one `pnpm test` run carry each lane's own `startedAt` | `intake-files/BRIEF.md` (item 1) | met | R1 (`8d00f4e`): `runLanesInOrder` used by `run-parallel.ts`; `lane-runs.unit.test.ts` › stamps each green lane with the moment that lane started (10:00 and 10:01) |
| AC-2 — `pnpm test:select --run` stamps each lane with its own start; an "everything" selection leaves `pnpm test`'s stamps as written | `intake-files/BRIEF.md` (item 2) | met | R1: `select-tests.ts` runs its lanes through the same `runLanesInOrder` (reused lane not recorded, first failure stops — `lane-runs.unit.test.ts`); the delegated `pnpm test` branch no longer calls `stamps.record` (F-D5); `pnpm test:select` loads and selects (smoke) |
| AC-3 — the report's minutes are the lane's own; the `StampedCheck.startedAt` TSDoc says so | `intake-files/BRIEF.md` (item 3) | met | `minutes()` reads the check's own `startedAt`, now the lane's; `iteration-test-report.unit.test.ts` green; TSDoc on `StampedCheck.startedAt` and `recordGreenCheck`; `pnpm tsdoc:check` 0/0 |
| AC-4 — this iteration closes by its own rules, with its own test report and log row | `intake-files/BRIEF.md` (item 4) | met (narrowed by F-D7) | The affected tests only, by the user's decision: 5 files / 26 tests green; `pnpm typecheck`, `pnpm lint` (one warning, pre-existing in `app.container.ts`), `pnpm tsdoc:check` green; `pnpm sonar:scan` 0 issues / 0 hotspots (3.1 min); self-review of the diff, no finding; [test report](test-report.md) and its log row |

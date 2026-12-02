# fix-gate-follow-ups-2026-12-02-jnth — as built

Baseline: none · lite · KICKOFF.md go 2026-12-02 with the Close narrowed to the affected tests
([F-D7](plans/decisions.md)) · commits stay local until the freeze ([F-D1](plans/decisions.md)).

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | F-1–F-3 — each lane stamped with its own start; no re-record over `pnpm test`'s; TSDoc | New `runLanesInOrder` in `tooling/vitest/lanes.ts` (lanes in order, stop at the first failure, `recordGreen(lane, startedAt)` with the lane's own start, a reused lane not recorded, `now` injectable); `run-parallel.ts` and `select-tests.ts` (its `run` now async) both use it; `select-tests.ts` no longer re-records after delegating an "everything" selection to `pnpm test`; `StampedCheck.startedAt` and `recordGreenCheck` TSDoc say "the lane's own start"; two `runLanesInOrder` tests in `lane-runs.unit.test.ts` | The KICKOFF said "one helper-free change each" — built as one shared helper instead | The two runners had the same lane loop; one helper is the reuse rule (principle #3) and makes the lane start unit-testable (`select-tests.ts` runs at import) | F-D5 | (this commit) | at Close |

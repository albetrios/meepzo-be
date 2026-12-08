# fix-gate-follow-ups-2026-12-02-jnth — as built

Baseline: none · lite · KICKOFF.md go 2026-12-02 with the Close narrowed to the affected tests
([F-D7](plans/decisions.md)) · commits stay local until the freeze ([F-D1](plans/decisions.md)).

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | F-1–F-3 — each lane stamped with its own start; no re-record over `pnpm test`'s; TSDoc | New `runLanesInOrder` in `tooling/vitest/lanes.ts` (lanes in order, stop at the first failure, `recordGreen(lane, startedAt)` with the lane's own start, a reused lane not recorded, `now` injectable); `run-parallel.ts` and `select-tests.ts` (its `run` now async) both use it; `select-tests.ts` no longer re-records after delegating an "everything" selection to `pnpm test`; `StampedCheck.startedAt` and `recordGreenCheck` TSDoc say "the lane's own start"; two `runLanesInOrder` tests in `lane-runs.unit.test.ts` | The KICKOFF said "one helper-free change each" — built as one shared helper instead | The two runners had the same lane loop; one helper is the reuse rule (principle #3) and makes the lane start unit-testable (`select-tests.ts` runs at import) | F-D5 | `8d00f4e` | at Close |
| R2 | Close: the affected tests only, `pnpm sonar:scan`, review, test report and log row, acceptance | 5 test files / 26 tests green (`lane-runs`, `run-parallel`, `test-stamp`, `iteration-test-report` unit; `vitest-project-grouping` global); typecheck, lint, `tsdoc:check` green; `pnpm sonar:scan` 0 / 0; diff self-reviewed (no finding: `pnpm test` is `run-parallel.ts`, so F-D5 loses no stamp) | No full suite, no `test:rls-role`, no `/be-pre-merge-review` pipeline | The user narrowed the Close to the affected tests | F-D7 | (the Close commit) | at Close |

## Summary

- Planned, not built (deferred — user OK): none of R1–R2.
- Built, not planned: one shared `runLanesInOrder` instead of two separate per-runner edits (R1 — the reuse rule).
- Follow-ups for the next iteration (carried from gate-test-reuse, still open): the fast lane reruns after a docs-only
  commit; the inbound file copy's slot give-back is not counted; the migration foreign-key rule; meepzo-fe's sibling
  change — and here meepzo-fe's own runner would take the same per-lane start (CLAUDE.md › Same task, same pattern).
- The test report shows no lane stamp for this tree: the affected tests ran directly, by F-D7.

## Standing deviations

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
| — | — | none: tooling only, no design drop | — | — |

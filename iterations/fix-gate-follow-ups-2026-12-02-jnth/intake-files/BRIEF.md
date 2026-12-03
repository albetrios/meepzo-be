# Brief — a green-run stamp records when its own lane started

## What changes

- **Each lane its own start (F-1).** `pnpm test` (`tooling/vitest/run-parallel.ts`) and `pnpm test:select --run`
  (`tooling/vitest/select-tests.ts`) take a lane's `startedAt` when that lane starts, not when the run started. The tree
  is still hashed once, before any test runs.
- **No second stamp over `pnpm test`'s (F-2).** When `test:select --run` hands an "everything" selection to `pnpm test`,
  it no longer re-records the lanes with the run's start: `pnpm test` has already stamped each lane with its own.
- **The report reads the lane's minutes (F-3).** `plans/test-report.md`'s duration column and the log row's minutes are
  the lane's own; the stamp's TSDoc says so.

## Why

`fix-gate-test-reuse` AS-BUILT follow-up: a stamp's `startedAt` is the whole run's start, so the db-bound lane's
duration in the test report includes the fast lane's minutes (gate-test-reuse read 106 min for a lane that took far
less).

## Affected screens, entities and routes

- Screens: none — backend tooling only
- Entities: none
- Routes: none

## Rules

- The tree is hashed once, before any test, exactly as today — only `startedAt` moves; reuse decisions do not change.
- Stamps written before this change (run-wide `startedAt`, or none) still read; the report shows `—` when absent.
- No new env variable, no new stamp field, no prompt to the user.

## Acceptance criteria

- [ ] Two lanes stamped by one `pnpm test` run carry different `startedAt` values: each lane's own start (unit test).
- [ ] `pnpm test:select --run` stamps each lane it runs with that lane's start; an "everything" selection leaves
      `pnpm test`'s stamps as written (unit test).
- [ ] The test report's minutes for a lane are `recordedAt − startedAt` of that lane's stamp (existing report test
      still green); the `StampedCheck.startedAt` TSDoc says "the lane's start".
- [ ] This iteration closes by its own rules, with its own test report and log row.

## Out of scope

The other gate-test-reuse follow-ups (docs-only fast-lane rerun, slot give-back metric, migration foreign-key rule,
meepzo-fe's sibling change); CI workflow changes.

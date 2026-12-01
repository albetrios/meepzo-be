# fix-gate-test-reuse-2026-12-01-spvw — as built

Baseline: none · lite · KICKOFF.md go 2026-12-01 ([G-D11](plans/decisions.md)) · rows run on, reviewed at Close; commits
stay local until the freeze ([G-D1](plans/decisions.md)).

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| G2 | T-5 — `--lane` honoured when the selection is everything | `planLaneRuns` + `laneProjects` in `tooling/vitest/lanes.ts` (pure, beside `LANES`, since `select-tests.ts` runs at import): an `all` selection with `--lane` runs that lane's projects whole (db-bound one project per process), a `selected` one its files; `select-tests.ts` `run()` uses it — everything with no `--lane` still hands over to `pnpm test` (coverage, lane report). Verified (AC-2): `lane-runs.unit.test.ts` 4/4 (db-bound whole and serial, fast in one process, selected files per lane, none / unknown lane), `run-parallel` + tooling command-line policy 117/117, `vitest-project-grouping` global 6/6; typecheck, Biome green | the plan lives in `lanes.ts`, not `run-parallel.ts` | `lanes.ts` is the module split out so tests can read the lanes without starting a run | G-D11 | (this commit) | — |

## Revisions to upcoming rows

- none yet

## Summary

- Planned, not built (deferred — user OK): …
- Built, not planned: …
- Follow-ups for the next iteration: …

## Standing deviations

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |

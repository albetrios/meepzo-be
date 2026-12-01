# fix-instagram-pipeline-tuning-2026-12-01-gdjo — as built

Baseline: none · lite · KICKOFF.md go 2026-12-01 ([P-D10](plans/decisions.md)) · rows run on, reviewed at Close; commits stay
local until the freeze ([P-D1](plans/decisions.md)).

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | T5 — `ANALYZE` the runs parts before A6 reads its plan (P-D9) | `ANALYZE app.automation_runs` (the partitioned parent — it recurses into every part) right before A6's `planStatement` in `src/domains/app/__tests__/unit/app-query-plans.db.unit.test.ts`; the assertion unchanged (every filled part an `Index Scan` on `idx_automation_runs_waiting_since` with `waiting_since_at` in its index condition). Verified: the file run 10× in a row, each run beside three heavy database files in parallel (`app-sweep-load-seed`, `app-table-clean-up`, `app-partition-upkeep`, `--maxWorkers=4`) — 10/10 green, 23/23 tests each (AC-5); `pnpm validate`, `pnpm tsdoc:check` green | the parent form instead of one statement per part (same effect) | the setup's one `ANALYZE` stayed; the flake itself did not reproduce on this machine before the change (a single baseline run passed), so the proof is the loaded 10-run streak | P-D9 | `test(app): pipeline-tuning R1` | — |

## Revisions to upcoming rows

- none yet

## Summary

- Planned, not built (deferred — user OK): …
- Built, not planned: …
- Follow-ups for the next iteration: …

## Standing deviations

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |

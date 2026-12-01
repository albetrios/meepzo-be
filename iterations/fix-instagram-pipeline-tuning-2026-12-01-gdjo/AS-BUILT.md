# fix-instagram-pipeline-tuning-2026-12-01-gdjo — as built

Baseline: none · lite · KICKOFF.md go 2026-12-01 ([P-D10](plans/decisions.md)) · rows run on, reviewed at Close; commits stay
local until the freeze ([P-D1](plans/decisions.md)).

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | T5 — `ANALYZE` the runs parts before A6 reads its plan (P-D9) | `ANALYZE app.automation_runs` (the partitioned parent — it recurses into every part) right before A6's `planStatement` in `src/domains/app/__tests__/unit/app-query-plans.db.unit.test.ts`; the assertion unchanged (every filled part an `Index Scan` on `idx_automation_runs_waiting_since` with `waiting_since_at` in its index condition). Verified: the file run 10× in a row, each run beside three heavy database files in parallel (`app-sweep-load-seed`, `app-table-clean-up`, `app-partition-upkeep`, `--maxWorkers=4`) — 10/10 green, 23/23 tests each (AC-5); `pnpm validate`, `pnpm tsdoc:check` green | the parent form instead of one statement per part (same effect) | the setup's one `ANALYZE` stayed; the flake itself did not reproduce on this machine before the change (a single baseline run passed), so the proof is the loaded 10-run streak | P-D9 | `37b5ff5a` | — |
| R3 | T2 — the 19 repair duties at index × 3 s in a six-field cron; the scheduler test pins the offsets (P-D6) | `instagramSendRepairDutyCron(dutyIndex)` and `INSTAGRAM_SEND_REPAIR_DUTY_OFFSET_SECONDS = 3` in `instagram-send-repair-duties.processor.ts` replace the shared `INSTAGRAM_SEND_REPAIR_DUTY_CRON = '* * * * *'`; `getRepairDutyScheduledJobs` (`scheduler.ts`) gives the duty at index *i* of `INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES` the cron `<i × 3> * * * * *` — seconds 0–54, scheduler ids unchanged (the upsert moves the live schedulers in place); an offset past second 59 throws. Verified: BullMQ 6.5.0's `cron-parser` 5.10.2 reads the leading seconds field — the scheduler test runs each cron through the real `getNextMillis` and pins 19 distinct seconds (0, 3, … 54) with runs 60 s apart; `scheduler.unit.test.ts` 30/30, worker-runtime unit + `src/tests/global` 56 files / 289 tests green; `pnpm validate`, `pnpm tsdoc:check` green (AC-2). Docs: workers-and-events.md, queue-and-worker-rules.md § 6.2, the sending overview, `src/POLICIES.md` (new `INSTAGRAM_SEND_REPAIR_DUTY_OFFSET_SECONDS` entry) | the shared cron constant became a function of the duty's index (one constant no longer fits nineteen crons) | P-D6 | `feat(app): pipeline-tuning R3` | — |

## Revisions to upcoming rows

- none yet

## Summary

- Planned, not built (deferred — user OK): …
- Built, not planned: …
- Follow-ups for the next iteration: …

## Standing deviations

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |

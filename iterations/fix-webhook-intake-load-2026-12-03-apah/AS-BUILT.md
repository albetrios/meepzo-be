# fix-webhook-intake-load-2026-12-03-apah — as built

Baseline: none · KICKOFF.md go (lite) 2026-12-03 — the user's overnight brief gave every approval in advance
([P-D2](plans/decisions.md), [P-D10](plans/decisions.md)) · built in the detached worktree `meepzo-be-wt-reconnect`
on `4a8b66be`; changes staged, not committed ([P-D3](plans/decisions.md))

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests first: 1,000 entries of one account; the repeat; a refused entry in a batch | `instagram-webhook.integration.test.ts` › "a delivery of 1,000 entries of one account (fix-webhook-intake-load, TB-28)": "stores all 1,000 events once, in delivery order, in at most 4 store units, and answers OK fast" (500 comments + 500 DMs alternating, one item each; `recordReceivedEvents` spied: ≤ 4 calls; answer < 5 s; every key once in delivery order, all `received`) and "the same delivery again stores nothing new and answers OK"; "one entry the database refuses inside an account's batch: the account's other entries stored, 500 (D53, …)" | none | — | P-D1, P-D4 | staged (the user commits) | Claude (overnight go) |
| R2 | Batches per account; one lookup / unit / log line / intake add per batch; per-entry fallback on a data error; the constant; service unit tests | `INSTAGRAM_WEBHOOK_STORE_BATCH_EVENTS = 250` (`src/shared/constants/instagram.constants.ts`). `instagram-webhook.service.ts`: `storeEntriesByAccount` cuts each account's queue with `batchAccountEntries` (items counted from `changes` + `messaging`, an entry over 250 alone) and calls `storeBatch`; `readEntry` (clean, parse, items — `dropped` / `empty` / `read`); `storeAccountEntries` → `storeOneAccountEntries` (one lookup, one `storeEntryEvents` unit over every entry's items, each classified with its own entry time; `entry_stored` gains `entryCount`; one intake add per kind group); `isBatchRetriedPerEntry` — a batch of > 1 entry whose failure is not a `503` (timeout, full store) and not Postgres unreachable is logged `instagram.webhook.entry_batch_store_failed` and stored again entry by entry; a failed unit logs `entry_store_failed` with its first entry's index (+ `entryCount` when > 1) and counts every entry failed; the unknown-account log and metric count every entry. `instagram-webhook.service.unit.test.ts`: three cases rewritten where they pinned one unit per entry (a failing entry → now the batch then one by one; the 8-account case → the first account's two entries are one batch; the lookup failure → two accounts), two added (1,000 entries → 4 lookups, 4 units of 250, delivery order, 4 `entry_stored` lines; a 251-item entry is a batch alone and a timeout fails its batch without a retry one by one) | `EntryOutcome` lost `dropped` (reading moved out of the unit); the flag-off path now takes its first-come slot per batch, not for an entry without items | the slot is only needed for database work | P-D1, P-D4, P-D5 | staged | Claude (overnight go) |
| R3 | Regression test first: priority-10 comment job of 11 min raised behind a waiting DM; 9 min stays | `instagram-comment-intake-raise.db.unit.test.ts` › "raises a priority-10 comment job waiting over 10 minutes to priority 1 behind the waiting DM jobs; a 9-minute one stays (fix-webhook-intake-load, P-D8)" — a DM job, flooded jobs of 11, 30 and 9 min, a normal comment of 3 min; the take order is normal (head), DM, 11-min, 30-min, then the 9-min one still at 10 | none | — | P-D8, P-D9 | staged | Claude (overnight go) |
| R4 | The raise reads the priority-10 band too (10 min, tail of 1) | `INSTAGRAM_FLOODED_COMMENT_INTAKE_AGE_MINUTES = 10` (`instagram-webhook.constants.ts`); `queues/instagram-webhook.queue.ts`: `COMMENT_INTAKE_RAISE_BANDS` (5 → 2 min, `lifo: true`; 10 → 10 min, `lifo: false`), `raiseAgedCommentJobsOfBand` per band (same page read, add-order stop at the first young job, `ZSCORE` band check, skip and failure rules), `raiseOneCommentIntakeJob` takes `lifo`. Two existing raise tests renamed / their loaded-job list updated (the 9-minute priority-10 job is now loaded and stops its band). Reclaim TSDoc | none | — | P-D7, P-D8, P-D9 | staged | Claude (overnight go) |
| R5 | Docs | route 61's description (batches of up to 250); `src/POLICIES.md` (new `INSTAGRAM_WEBHOOK_STORE_BATCH_EVENTS`, `INSTAGRAM_FLOODED_COMMENT_INTAKE_AGE_MINUTES`; `INSTAGRAM_COMMENT_INTAKE_AGE_MINUTES` and `INSTAGRAM_WEBHOOK_ENTRY_STORE_CONCURRENCY` updated); `src/FLOWS.md` (the receiver sequence, the comment-behind-DM line); `instagram-webhook.overview.md`; `docs/reference/runtime/workers-and-events.md` (the reclaim row) | none | — | — | staged | Claude (overnight go) |
| R6 | Acceptance and close | `plans/acceptance.md` filled; the gates below; Status `done`, then `frozen`; changes staged; commit message in a file | the full Close (`pnpm ci:local --selected`, `pnpm sonar:scan`, `/be-pre-merge-review`, `iteration:test-report`) not run — the brief's gate list | P-D10 | P-D10 | staged | — |

## Verification

All runs in the worktree's own test lane (`pnpm test:lane`: its own test databases and Redis database 1 — never the
live `meepzo` / `meepzo_ti` databases).

| # | Test | Command | Result |
| --- | --- | --- | --- |
| 1 | Red proof, Problem 1 — the three new integration cases on the old code (before R2) | `vitest run --project integration instagram-webhook.integration.test.ts -t "fix-webhook-intake-load"` | **red as expected, 1 failed**: "expected 1000 to be less than or equal to 4" (1,000 store units; the case took 29.6 s); the repeat and the refused-entry cases passed (guards, green before and after) |
| 2 | Green, Problem 1 — the same three cases with the fix | same | **3 / 3 passed**; the 1,000-entry delivery: 4 units, about 1.2 s from its first batch's `entry_stored` to `delivery_received` (1.1 s on the second run), the repeat 0.7 s with 1,000 duplicates |
| 3 | Red proof, Problem 2 — the new raise case on the old code (before R4) | `vitest run --project unit-db instagram-comment-intake-raise.db.unit.test.ts -t "fix-webhook-intake-load"` | **red as expected, 1 failed**: `raisedCount` 1 where 3 expected (the priority-10 jobs left) |
| 4 | Green, Problem 2 — the raise file, the reclaim unit file and the ageing integration file | `vitest run --project unit-db --project unit --project integration` on the three files | **3 files, 21 / 21 passed** |
| 5 | Nearby unit: every instagram-webhook unit and unit-db file (the service unit file with its 3 rewritten and 2 new cases) | `vitest run --project unit-db --project unit src/domains/app/sub-domains/instagram-webhook` | **30 files, 471 passed, 2 skipped** (skips already in the suite) |
| 6 | Nearby integration: instagram-webhook | `vitest run --project integration src/domains/app/sub-domains/instagram-webhook` | **3 files, 86 / 86 passed** |
| 7 | Static | `pnpm lint`, `pnpm typecheck`, `pnpm tsdoc:check`, `pnpm routes:catalog:check`, markdownlint on the changed docs | clean (TSDoc 0 / 0) |

## Standing deviations

None. Built behaviour touched: launch WH9 (one unit per entry → one unit per batch of one account's entries, P-D1);
fix-instagram-pipeline-tuning P-D12 (priority-10 comment jobs never raised → raised after 10 minutes to the tail of
priority 1, P-D7).

## Revisions to upcoming rows

None.

## Summary

A Meta delivery of 1,000 entries of one account is stored in 4 units instead of 1,000 and answers in about a second
(was about 30 s in the test lane, about 60 s in the fake test), every event still saved once and before OK, in
delivery order; one refused entry still costs only itself. A flooded account's comment intake jobs no longer wait
without end behind a DM stream: after 10 minutes they go to the tail of priority 1. No migration, no index, no route
contract change.

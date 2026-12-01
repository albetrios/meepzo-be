# fix-comment-log-run-cancel-2026-12-01-ongy — as built

Baseline: none · KICKOFF.md go (lite) 2026-12-01 11:26 IST

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The F-D7 rule beside the send-time rule; the comment log's cancel write takes the reason and ends a `waiting` reply / hide in the same statement; the bulk end passes its reason | `automation-run.service.ts`: `commentStepSkipReasonsOf` (now also used by `replyLogChanges`), `waitingStepEndOfCancel` / `waitingStepEndsOfCancel` (F-D7); `endRun`'s bulk path passes its cancel to `recordEndedRuns`, which passes `waitingStepEnds` to `markRunsCancelled`. `automation-comment-log.repository.ts`: `cancelledCommentLogChanges(ends)` (exported, for R2) builds `overall_status = cancelled`, `waiting_for = NULL` and per step `CASE WHEN status = 'waiting' THEN … ELSE <column> END` for status and skip reason; `markRunsCancelled` takes `waitingStepEnds` | The bulk end now throws if handed a non-cancel end (every bulk caller cancels — the type needed the narrowing); the reason→status rule lives in the service, the `CASE` SQL in the repository | the repository holds no business rule; one statement keeps "only `waiting`" race-free | F-D7, F-D8 | — (uncommitted; commit asked of the user) | — |

| R2 | The single-run cancel end writes the same rule for its one run (P6–P9); check F-D11's path | `endOneRun`: a `cancelled` end writes `cancelledCommentLogChanges(waitingStepEndsOfCancel(reason))` through `updateCommentLog` (the run's own partition key) instead of only `overall_status` + `waiting_for`; `completed` and `failed` ends unchanged | none | — | F-D7, F-D8, F-D11 | — (uncommitted; commit asked of the user) | — |

### R2 verification

- **Red first:** 5 new tests in the same block, each with the flags off and on (10): AC-6 `replaced` (a comment on another post), AC-6 one run's `wait_expired` (`expireContactWaitingRuns`, limit 0), AC-6 a DM step skipped `paused_by_owner` → run `contact_excluded`, AC-8 `window_closed` (reply `skipped / window_closed`, hide left `waiting`), AC-7 `unsent` (both left `waiting`). Before the fix the first four failed (8 runs, the log at `waiting`), AC-7 passed (nothing to change); after it all 10 pass — with R1's, 22 / 22.
- **Suites (final code):** `automation-run/__tests__/unit`, `app-updated-at.db.unit.test.ts`, `src/domains/app/__tests__/e2e`, `src/domains/app/sub-domains/instagram-sending` — 82 files, 750 tests passed. `pnpm typecheck` and `biome check` clean.
- **`pnpm test:select --run` (429 files selected):** unit + global 176 passed; unit-db 36 / 37 — `instagram-missed-comment-sweep-duty.db.unit.test.ts` › "looks at every due account of 6,000…" hit `statement timeout` in its fixture insert while the turn-end hook's test run shared the database; alone it passes 4 / 4 (no code of this fix on its path). The selector stops at a failed lane, so its later lanes (e2e, integration, security, …) did not run here — the Close gates (`pnpm ci:local`, R3) run them.
- **F-D11 (P9 — a skipped DM step that cancels the run):** that path ends the run but not its waiting reply / hide messages. At send time the reply lane itself skips a paused contact `contact_excluded` (the same reason the log now shows); for `window_closed` the public reply may still go out, and its late `sent` overwrites the log's `skipped` (F-D10, AC-11) — the log ends true either way. No change to the messages (scope).

### R1 verification

- **Red first:** 6 new tests in `automation-run.service.db.unit.test.ts` › "a public reply's and a hide's result whatever the run's state", each run with the hardening flags off and on (12): AC-1/AC-2 (`contact_excluded`, `opted_out`), AC-3 (erase), AC-4 (automation delete), AC-5 (hourly 7-day cancel), AC-9/AC-11. Before the fix all 12 failed with the re-test's symptom (`hide_status: waiting`, `hide_skip_reason: null` after a `contact_excluded` cancel); after it all 12 pass.
- **Suites (final code):** `src/domains/app/sub-domains/automation/automation-run/__tests__/unit`, `app-updated-at.db.unit.test.ts`, `src/domains/app/__tests__/e2e` — 22 files, 262 tests passed. `automation-run.service.unit.test.ts` expectation updated for the new argument.
- **Static:** `pnpm typecheck` clean; `biome check` clean (2 files formatted); `pnpm tsdoc:check` 0 / 0.
- **`pnpm test:select --run` (unit + global, final code):** 175 files passed, 1 failed — `openapi-completeness.global.test.ts` (2 tests), because this laptop's git-ignored `docs/openapi/*.json` dated from 2026-11-22 (100 routes missing). Not this row: no route changed. After `pnpm docs:generate` it passes (4 / 4).

## Revisions to upcoming rows

None yet.

## Summary

- Planned, not built (deferred — user OK): …
- Built, not planned: …
- Follow-ups for the next iteration: …

## Standing deviations

The complete list of where the code differs from the drop — empty for an initial iteration (Baseline none, no drop).

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |

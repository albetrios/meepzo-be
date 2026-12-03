# fix-comment-log-run-cancel-2026-12-01-ongy — as built

Baseline: none · KICKOFF.md go (lite) 2026-12-01 11:26 IST

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The F-D7 rule beside the send-time rule; the comment log's cancel write takes the reason and ends a `waiting` reply / hide in the same statement; the bulk end passes its reason | `automation-run.service.ts`: `commentStepSkipReasonsOf` (now also used by `replyLogChanges`), `waitingStepEndOfCancel` / `waitingStepEndsOfCancel` (F-D7); `endRun`'s bulk path passes its cancel to `recordEndedRuns`, which passes `waitingStepEnds` to `markRunsCancelled`. `automation-comment-log.repository.ts`: `cancelledCommentLogChanges(ends)` (exported, for R2) builds `overall_status = cancelled`, `waiting_for = NULL` and per step `CASE WHEN status = 'waiting' THEN … ELSE <column> END` for status and skip reason; `markRunsCancelled` takes `waitingStepEnds` | The bulk end now throws if handed a non-cancel end (every bulk caller cancels — the type needed the narrowing); the reason→status rule lives in the service, the `CASE` SQL in the repository | the repository holds no business rule; one statement keeps "only `waiting`" race-free | F-D7, F-D8 | `2185cb76` | 2026-12-01 · Rimeet Mavani · `2185cb76` |

| R2 | The single-run cancel end writes the same rule for its one run (P6–P9); check F-D11's path | `endOneRun`: a `cancelled` end writes `cancelledCommentLogChanges(waitingStepEndsOfCancel(reason))` through `updateCommentLog` (the run's own partition key) instead of only `overall_status` + `waiting_for`; `completed` and `failed` ends unchanged | none | — | F-D7, F-D8, F-D11 | `2185cb76` | 2026-12-01 · Rimeet Mavani · `2185cb76` |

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

### R3 — Close

- **Docs:** `automation-run.overview.md` › "A run cancel ends the waiting reply and hide" (R1, R2 in one bullet).
- **Pre-merge review** (`/be-pre-merge-review`, diff `a7af25e4..HEAD` + working tree; the diff touches a repository, so `be-rls-reviewer` + `be-verifier`): **no critical or major finding.** RLS reviewer: no findings (the organization filter kept on both updates, the `CASE` reads only the row it updates, no new query path or context). Verifier: PASS, with three **minor** test gaps (AC-9 steps already `skipped` / `failed` / `off`, AC-10 a completed run's waiting reply, AC-12 a DM run) and one **nit** (the AC-1 title's "nothing reported back" unasserted) — all four added to `automation-run.service.db.unit.test.ts`; the fix tests and C03 pass (30 runs).
- **Gates:** `pnpm validate` ✅. `pnpm test:rls-role` ✅ 232 files, 2085 tests. `pnpm health` (every `gates.ts` step): **pass** for all but three — (1) *Dependency audit (production tree)*: two upstream advisories published since the last run (`cross-spawn` via `@modelcontextprotocol/sdk`, critical; `glob` via `@sentry/*` and `@fastify/static`, moderate) — no dependency of this fix, a package update needs the user's OK; (2) *OpenAPI / Postman sync*: this laptop's git-ignored generated files were stale — after `pnpm docs:all`, `pnpm docs:check` is in sync (no tracked file changed); (3) *Fast tests*: `subscription-period.util.unit.test.ts` (4 tests, billing `addMonths`) fails in the laptop's IST time zone and passes in UTC (15 / 15) — untouched billing code, not this fix. `pnpm ci:local` stops at (1), so its later steps ran through `pnpm health` and `TZ=UTC pnpm test`.
- **`TZ=UTC pnpm test` (final code, 14:16–15:15):** fast lane 941 files / 8498 tests ✅ (the billing date tests pass in UTC); db-bound lane 159 / 161 files, 1105 / 1107 tests — two failures, neither on this fix's path: (a) `instagram-missed-comment-sweep-duty.db.unit.test.ts` › "looks at every due account of 6,000…" (load test, timeout while the turn-end hook's run shared the database) — alone ✅; (b) `app-query-plans.db.unit.test.ts` › "A6: the 7-day expiry reads waiting runs through the waiting_since index on every part" — `Seq Scan` where `Index Scan` is expected on a part holding waiting runs, again alone. Its statement is `AutomationRunRepository.listWaitExpiryDue`, in a file this iteration does not change (`git diff a7af25e4 -- automation-run.repository.ts` empty) — a planner choice on the test data, likely on the month part that opened today (2026-12-01); not proven, a follow-up.

## Revisions to upcoming rows

None.

## Summary

- Planned, not built (deferred — user OK): none. AC-13, the live re-test on the real account, is the owner's step after the freeze.
- Built, not planned: the four review-gap tests (R3); the shared `commentStepSkipReasonsOf` that the send-time rule (`replyLogChanges`) now uses too.
- Follow-ups for the next iteration: the dependency advisories (`cross-spawn`, `glob`) — a `be-dependency-security` update; `subscription-period.util.unit.test.ts` depends on the machine's time zone (fails outside UTC); the query-plan test A6 (`app-query-plans.db.unit.test.ts`) reads one part whole on 2026-12-01 — check whether a new month part flips the planner; the re-test's other findings F2–F5.

## Standing deviations

The complete list of where the code differs from the drop — empty for an initial iteration (Baseline none, no drop).

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |

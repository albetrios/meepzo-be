# fix-webhook-deadlock-answer-2026-12-04-ybdr — as built

Baseline: none · KICKOFF.md go (lite) 2026-12-04 — the user's overnight brief gave every approval in advance
([P-D3](plans/decisions.md), [P-D11](plans/decisions.md)) · built in the detached worktree `meepzo-be-wt-reconnect`
on `068cf836`; changes staged, not committed ([P-D4](plans/decisions.md)); no database change ([P-D5](plans/decisions.md))

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests first: unit (service) — a deadlock / serialization failure once retried and stored; twice → 503 + Retry-After 1; a lookup deadlock retried; a timeout not retried; a 2-entry batch not retried entry by entry. Integration (HTTP) — once → 200 stored once; twice → 503 + `retry-after: 1`, nothing kept, the next delivery saves once. Util — `isPostgresLockConflict` | `instagram-webhook.service.unit.test.ts` › "a deadlock or serialization failure (fix-webhook-deadlock-answer, TB-27)" (6 cases; the error Drizzle-wrapped, the code on `cause`); `instagram-webhook.integration.test.ts` › "a store killed as a deadlock victim (fix-webhook-deadlock-answer, TB-27)" (2 cases, `recordReceivedEvents` spied to throw a `40P01` once / twice); `postgres-error.util.unit.test.ts` › `isPostgresLockConflict` (2 cases) | none | — | P-D2, P-D6–P-D8 | staged (the user commits) | Claude (overnight go) |
| R2 | The fix | `postgres-error.util.ts`: `isPostgresLockConflict` (40P01 / 40001 on the error or its `cause` chain). `instagram-webhook-error.util.ts`: `toInstagramWebhookStoreFailure` maps a lock conflict to `503` + `Retry-After: 1`, `logReason` `instagram_webhook_store_lock_conflict`. `instagram-webhook.service.ts`: `storeWithOneLockRetry` — the shared `retryWithBackoff` (2 attempts, base `INSTAGRAM_WEBHOOK_STORE_LOCK_RETRY_DELAY_MS` 100, jitter ratio 1 → 100–199 ms; `shouldRetry` only for a lock conflict, logging `instagram.webhook.entry_store_lock_retry`) around `storeReadEntries` (the lookup and the unit, outside the slot) — so the per-entry fallback retries too; `isBatchRetriedPerEntry` unchanged (the 503 is no data error); `emptyDeliveryResult` taken out of `receiveDelivery` (Biome's 100-line limit). `instagram.constants.ts`: the new constant. The intake and tag-intake processors: their local `RETRIED_LOCK_ERROR_CODES` sets replaced by `isPostgresLockConflict` (same codes). TSDoc throughout | the shared `retryWithBackoff` instead of a hand-written wait; `emptyDeliveryResult` | reuse before create; the function-length lint | P-D2, P-D6–P-D9 | staged | Claude (overnight go) |
| R3 | Docs | `src/POLICIES.md` (`INSTAGRAM_WEBHOOK_STORE_LOCK_RETRY_DELAY_MS`), `instagram-webhook.overview.md` (a deadlock is tried once more, then a 503) | none | — | — | staged | Claude (overnight go) |
| R4 | Acceptance and close | `plans/acceptance.md` filled; the gates below; `plans/test-report.md`; Status `done`, then `frozen`; changes staged; commit message in a file | the full Close (`pnpm ci:local --selected`, `pnpm sonar:scan`, `/be-pre-merge-review`) not run — the brief's gate list | P-D11 | P-D11 | staged | — |

## Verification

All runs in the worktree's own test lane (`pnpm test:lane`: its own test databases and Redis database — never the
live `meepzo` / `meepzo_ti` databases).

| # | Test | Command | Result |
| --- | --- | --- | --- |
| 1 | Red proof — the new cases on the old code (before R2) | `pnpm test:lane -- pnpm vitest run --project unit --project integration` on the service unit, webhook integration and postgres-error util files `-t "fix-webhook-deadlock-answer\|isPostgresLockConflict"` | **red as expected, 9 failed, 1 passed** (the timeout case, unchanged behaviour): util — `isPostgresLockConflict` not a function; service — the deadlock thrown as it is, not a `ServiceUnavailableError`, no retry; integration — **`expected 409 to be 200`** and **`expected 409 to be 503`** (TB-27's answer reproduced) |
| 2 | Green — every instagram-webhook unit, unit-db and integration file, and the postgres-error util tests | `pnpm test:lane -- pnpm vitest run --project unit --project unit-db --project integration src/domains/app/sub-domains/instagram-webhook src/tests/unit/utils/infrastructure/postgres-error.util.unit.test.ts` | **34 files, 585 passed, 2 skipped** (skips already in the suite) — the intake and tag-intake processor tests included (the shared check) |
| 3 | Static | `pnpm lint`, `pnpm typecheck`, `pnpm tsdoc:check`, `pnpm vitest run --project global src/tests/global/object-params.global.test.ts`, markdownlint on the changed docs | clean (lint no warnings; TSDoc 0 / 0; object-params 2 / 2) |

## Worker side (checked, unchanged)

TB-27's other deadlocks at 00:37:01–04 UTC needed no fix: the intake processor retried its event transaction
(`app.instagram_webhook.event_lock_retry`, retry 1, `40P01`, then the job went on), the tag intake retries the same
way (WH26), the send core retries its result save on `40P01` (SN4), and `repair-stuck-sends` is a repeatable job —
one run ended `final_failure` and the next tick runs it again. The partition upkeep was the surviving side.

## Standing deviations

None. Built behaviour touched: fix-webhook-intake-load P-D4 — a multi-entry batch that met a deadlock was retried
entry by entry (the deadlock looked like a data error); it is now retried once as a batch, then a `503`.

## Revisions to upcoming rows

None.

## Summary

A webhook delivery whose store Postgres kills as a deadlock victim (or for a serialization failure) — as against the
hourly partition upkeep in TB-27 — is run once more after 100–199 ms and answered `200` with every event stored; if
it fails again it answers `503` with `Retry-After: 1`, so Meta delivers again — never the `409` that lost a comment.
No migration, no SQL function change, no route change.

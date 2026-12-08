# KICKOFF — fix-webhook-deadlock-answer-2026-12-04-ybdr

## 1. Header

Iteration `fix-webhook-deadlock-answer-2026-12-04-ybdr` · Process **lite** · Mode initial · Baseline `none` · Intake
mode `brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `e2352852d809`) · Schema-routes — ·
2026-12-04.

## 2. Goal and scope

A webhook delivery whose store meets a deadlock or serialization failure is never answered `409` with nothing stored:
fake test TB-27 (the hourly partition upkeep at 00:37 UTC deadlocked with the webhook store; 3 POSTs got 409, one
comment not stored).

- In scope: route 61's store — one in-request retry of a batch that failed with `40P01` / `40001` after a 100–200 ms
  random wait (`instagram-webhook.service.ts`), and `toInstagramWebhookStoreFailure` mapping a lock conflict to `503` +
  `Retry-After: 1` (`instagram-webhook-error.util.ts`); the shared check `isPostgresLockConflict`
  (`postgres-error.util.ts`) and its two worker users; the new constant
  (`INSTAGRAM_WEBHOOK_STORE_LOCK_RETRY_DELAY_MS`); TSDoc, `src/POLICIES.md`, the webhook overview; the regression
  tests (red today).
- Out of scope: migrations, SQL functions, the upkeep's schedule, the error handler's `409` on other routes, the
  worker-side retries' counts, the frontend ([BRIEF](intake-files/BRIEF.md) › Out of scope).

## 3. Locked decisions

- Not an accepted trade-off ([P-D1](plans/decisions.md)); option B — one in-request retry, then `503` +
  `Retry-After` ([P-D2](plans/decisions.md)); no database change ([P-D5](plans/decisions.md)).
- One retry, 100–200 ms ([P-D6](plans/decisions.md)); around the batch, outside the slot ([P-D7](plans/decisions.md));
  a failed retry is a `503`, not a per-entry retry ([P-D8](plans/decisions.md)); one shared check
  ([P-D9](plans/decisions.md)); the error handler unchanged ([P-D10](plans/decisions.md)).
- Lite, backend only, the detached worktree; staged only, no commit by Claude, no push ([P-D3](plans/decisions.md),
  [P-D4](plans/decisions.md)); the brief's gates ([P-D11](plans/decisions.md)).

## 4. Features and order

One flow. R1 (tests, red) → R2 (the retry and the 503, green) → R3 (docs) → R4 (close).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests first: `instagram-webhook.service.unit.test.ts` — a store failing once with `40P01` / `40001` is retried and stored (200 result); twice → `ServiceUnavailableError` 503, `Retry-After` 1, `instagram_webhook_store_lock_conflict`; a deadlock in the lookup retried; a timeout not retried; a 2-entry batch's double deadlock not retried entry by entry. `instagram-webhook.integration.test.ts` (HTTP, real database) — the store spied to throw a `40P01` once → `200`, the event stored once; twice → `503` with `retry-after: 1`, nothing stored, the next delivery stores once. `postgres-error.util` unit test for `isPostgresLockConflict` | flow | — | be-test-generator | AC-1–AC-4 | Claude | done |
| R2 | The fix: `isPostgresLockConflict` (shared util; the two intake processors use it); `toInstagramWebhookStoreFailure` maps a lock conflict to `503` + `Retry-After: 1`; `receiveDelivery`'s `storeReadEntries` retried once on a lock conflict after the random wait (warn log `instagram.webhook.entry_store_lock_retry`); `INSTAGRAM_WEBHOOK_STORE_LOCK_RETRY_DELAY_MS`; TSDoc | change | R1 | `/be-build-requirement` (be-tsdoc-export-guard) | AC-1–AC-5 | Claude | done |
| R3 | Docs: `src/POLICIES.md` (the new constant), `instagram-webhook.overview.md` (the failure answers) | change | R2 | be-system-narrative-maintainer, be-overview-doc-maintainer | — | Claude | done |
| R4 | Acceptance and close — `plans/acceptance.md`, the gates (P-D11), `iteration:test-report`, `done`, `frozen`, staged + commit message file | flow | R1–R3 | — | AC-1–AC-5 | Claude | done |

## 6. Requirements index

`flow.webhook-deadlock-answer` (AC-1–AC-4); each `BRIEF.md` acceptance criterion is one row of
[`plans/acceptance.md`](plans/acceptance.md). No table, no worker registration change; route 61 keeps its path,
schema and documented statuses (`503` was already one of its answers) — no change files.

## 7. Open AMBER items

P-D6 (one retry, 100–200 ms), P-D7 (around the batch), P-D8 (503 after the retry), P-D9 (one shared check), P-D10
(error handler kept) — [`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`. Changes built behaviour of fix-webhook-intake-load P-D4 (a multi-entry batch's deadlock was
retried entry by entry as a data error; it is now retried once as a batch, then a `503`). Recorded in `AS-BUILT.md`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its rows and verification; the P-D11 gates
green; `plans/test-report.md`; Status `done`, then `frozen`; changes staged, commit message in a file.

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria (AC-1–AC-5). Touches `src/domains/app/sub-domains/instagram-webhook/`,
`src/shared/utils/infrastructure/postgres-error.util.ts`, `src/shared/constants/instagram.constants.ts` and docs.
Tests: the new cases red on the old code, then green; every instagram-webhook unit, unit-db and integration file; the
postgres-error util tests.

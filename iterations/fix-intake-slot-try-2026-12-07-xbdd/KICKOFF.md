# KICKOFF — fix-intake-slot-try-2026-12-07-xbdd

## 1. Header

Iteration `fix-intake-slot-try-2026-12-07-xbdd` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `29ed29a39321`) · Schema-routes — ·
2026-12-07.

## 2. Goal and scope

A worker database-slot shortage (contention, never a database failure) during an Instagram intake event no longer
spends the event's try and never fails the event: the claim goes back with its try, like a database outage.

- In scope: `settleFailedEvent` in `instagram-webhook-intake.processor.ts` — a `WorkerDatabaseSlotUnavailableError`
  gives the claim back with its try outside the limiter (best effort), logs `event_released_for_slot` and rethrows,
  before the permanent / last-try branch; its TSDoc and the WH12 failure text of `processInstagramWebhookIntakeJob`;
  the `instagram-webhook.overview.md` Failures line and lifecycle; the regression tests (red today).
- Out of scope: the BullMQ job's own attempts (A+), the slot limiter, its size and wait, the tag-event / send /
  file-copy workers, the claim SQL, any schema, route or frontend change ([BRIEF](intake-files/BRIEF.md) › Out of
  scope).

## 3. Locked decisions

- Option A ([P-D1](plans/decisions.md)); lite, backend only, current branch ([P-D2](plans/decisions.md)); no commit and
  no push without the user's OK ([P-D3](plans/decisions.md)); the Test selection rule — numbered table, the user
  picks, only those run ([P-D4](plans/decisions.md)).
- No database or route change ([P-D5](plans/decisions.md)); give-back outside the limiter ([P-D6](plans/decisions.md));
  its own log line ([P-D7](plans/decisions.md)); the 5th try too ([P-D8](plans/decisions.md)); step 8 proof
  ([P-D9](plans/decisions.md)).

## 4. Features and order

One flow. R1 (tests, red) → R2 (the fix, green) → R3 (docs) → R4 (close) → step 8 (automated re-test).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests first, in `instagram-webhook-intake.processor.db.unit.test.ts` (real database, next to "Postgres unreachable gives the claim back without using a try"): the account read throws `WorkerDatabaseSlotUnavailableError` on an event at 2 tries → `received`, `attempt_count` 2, lease ended, the error rethrown; the same at 4 tries (the 5th claim) → not `failed`, `attempt_count` 4. Run red on today's code — tests picked by the user (P-D4) | flow | — | be-test-generator | AC-1, AC-2 | Claude | done |
| R2 | The fix: in `settleFailedEvent`, a `WorkerDatabaseSlotUnavailableError` → `releaseEventClaim({ scope, claim })` outside the limiter, `.catch` → nothing, warn log `app.instagram_webhook.event_released_for_slot` (ids, `limiterName`), rethrow — before the permanent / last-try branch; TSDoc of `settleFailedEvent` and the WH12 failure modes of `processInstagramWebhookIntakeJob`. Green — tests picked by the user (P-D4) | flow | R1 | `/be-build-requirement` (be-workers-events, be-tsdoc-export-guard) | AC-1, AC-2, AC-4, AC-5 | Claude | done |
| R3 | Docs: `instagram-webhook.overview.md` — the Failures line and the lifecycle's "a failure before the 5th try" edge name the slot shortage | flow | R2 | be-overview-doc-maintainer, be-change-completeness-guard | — | Claude | done |
| R4 | Acceptance and close — the Close gates as a numbered table (P-D4), `plans/acceptance.md`, `iteration:test-report`, `done`, `frozen`; then step 8 (picked tests + webhook replay through the running stack, AC-3). No commit, no push (P-D3) | flow | R1–R3 | — | AC-1–AC-5 | Claude | done |

## 6. Requirements index

`flow.intake-slot-shortage-keeps-try` (AC-1–AC-5) — [`plans/worker-changes.md`](plans/worker-changes.md) WC-1; each
`BRIEF.md` acceptance criterion is one row of [`plans/acceptance.md`](plans/acceptance.md). No table, no route — no
`db-changes.md` or `route-changes.md`.

## 7. Open AMBER items

P-D5 (no database change), P-D6 (give-back outside the limiter), P-D7 (own log line), P-D8 (the 5th try too), P-D9
(step 8 proof) — [`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`. Changes built behaviour of WH12 (feat-instagram-dm-sending): a slot shortage was settled like
any temporary failure; it is now settled like a database outage. Recorded in `AS-BUILT.md`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its rows, the test picks and the skips; the
Close gates the user picked green; `plans/test-report.md`; Status `done`, then `frozen`; step 8 passed. Changes left
in the working tree — no commit, no push without the user's OK.

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria (AC-1–AC-5). Touches only
`src/domains/app/sub-domains/instagram-webhook/` (one processor, its db unit test, its overview) — not on the
escalation list, so no full suite. Candidate tests come from `pnpm test:select` and the Close gates, but **only the
tests the user picks from the numbered table run** (P-D4); `pnpm test:global` is always offered. The new cases red on
the old code, then green; step 8 adds the webhook replay through the running API + worker.

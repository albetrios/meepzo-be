# KICKOFF — fix-token-check-own-failure-2026-12-07-nben

## 1. Header

Iteration `fix-token-check-own-failure-2026-12-07-nben` · Process **lite** · Mode initial · Baseline `none` · Intake
mode `brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `b83640888b00`) · Schema-routes — ·
2026-12-07. Run under the bug fix process v4 (`2026-12-02_bug_fix_process_v4`): steps 1–4 are in
[BRIEF](intake-files/BRIEF.md), this plan is step 5.

## 2. Goal and scope

The daily channel-connection token check never silently defers its own failures. A connected connection whose stored
token does not decrypt is today checked every hour and put off as if Meta were down: the job completes, no attempt is
spent, nothing reaches the dead-letter queue or Sentry, and the connection shows nothing wrong
([BRIEF](intake-files/BRIEF.md) › Why).

- In scope: `channel-connection-token-check.processor.ts` — the classifier's new action `own_failure` (its type, its
  TSDoc), the daily check rethrowing it at the assigned-account list read and at each profile read, the callback check
  mapping it to `deferred` (behaviour kept), the processor's and the worker's TSDoc; `src/FLOWS.md` (the token check's
  failure line); the regression tests (red on today's code).
- Out of scope: the callback check's behaviour, the Instagram account tasks, the Meta client, the field-secret util,
  the sending path, the queue's attempts / backoff, any database or route change, owner notices, the frontend
  ([BRIEF](intake-files/BRIEF.md) › Out of scope).

## 3. Locked decisions

- Fix, not a trade-off ([P-D1](plans/decisions.md)); option 1 — `own_failure`, rethrown by the daily check
  ([P-D2](plans/decisions.md)); the callback check kept ([P-D3](plans/decisions.md)); the account tasks unchanged
  ([P-D4](plans/decisions.md)).
- Lite, backend only, on `feat/instagram-automation` ([P-D5](plans/decisions.md)); local commits only after asking,
  never push ([P-D6](plans/decisions.md)).
- **Test selection rule** — before any test run a numbered table, only the user's picks run
  ([P-D7](plans/decisions.md), RED, overrides the repository's automatic choice); the final proof is the automated
  step 8 replay, no real account ([P-D8](plans/decisions.md)).

## 4. Features and order

One flow. R1 (tests, red) → R2 (the fix, green) → R3 (docs) → R4 (Close: gates, `done`, `frozen`) → R5 (step 8: the
automated re-test on the frozen version).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests first (red on today's code). Unit `channel-connection-token-check.processor.unit.test.ts`: the classifier case `new Error('not Meta')` → `own_failure` (replaces the `defer` expectation); the list read failing with a plain error → the job rejects with that same error, nothing written; a profile read failing with a plain error → rejects. Integration `channel-connection-token-check.integration.test.ts` (real database): a connected connection whose stored token is `v1:` + bytes that fail the auth tag → `processChannelConnectionTokenCheckJob` rejects, no Meta call (nock clean), the connection's `status`, `last_checked_at`, `last_check_error` and its accounts unchanged. Callback check: a `debug_token` that throws a plain error still counts `deferred` (unit or the existing callback-verify integration file, whichever already drives it) | flow | — | be-test-generator | AC-1–AC-3, AC-5 | Claude | done |
| R2 | The fix: `ChannelConnectionTokenCheckFailureAction` gains `own_failure`; `classifyChannelConnectionTokenCheckFailure` returns it for a non-`MetaGraphApiError`; the list read's catch and `handleProfileFailure` rethrow the original error on `own_failure`; `workCallbackCheck` treats `own_failure` as `deferred`; TSDoc of the type, the classifier, `processChannelConnectionTokenCheckJob` and the worker kept true | change | R1 | `/be-build-requirement` (be-workers-events, be-tsdoc-export-guard) | AC-1–AC-5, AC-7 | Claude | done |
| R3 | Docs: `src/FLOWS.md` (the token check's failure line: our own failure takes the queue's attempts, then the dead letter); the channel-connection overview only if it states the old behaviour | change | R2 | be-system-narrative-maintainer, be-overview-doc-maintainer | — | Claude | done |
| R4 | Close — the Close gates under the Test selection rule (P-D7: their tests listed first, only the picks run), `/be-pre-merge-review`, `plans/acceptance.md` AC-1–AC-5, AC-7, `AS-BUILT.md` summary, `pnpm iteration:test-report`, Status `done`, then `frozen`; a local commit only when the user says so (P-D6) | flow | R1–R3 | be-kickoff-iteration › Close | AC-1–AC-5, AC-7 | Claude | done |
| R5 | Step 8 on the frozen version, in this session (P-D8): the bug test; a replay through the running stack — a demo connection's stored token set to an undecryptable value on the local database, one token-check job added through the queue's own enqueue helper, the worker failing it through its attempts into the dead-letter queue — the job's attempts and failed reason read from the queue, the connection row read from the database (unchanged); the neighbouring tests; all three under the Test selection rule. Evidence into `plans/acceptance.md` (AC-6) and `plans/test-report.md`. Still broken → back to step 2 | flow | R4 | bug fix process v4 › step 8 | AC-2, AC-4, AC-6 | Claude | done |

## 6. Requirements index

`flow.token-check-own-failure` (AC-1–AC-7); each `BRIEF.md` acceptance criterion is one row of
[`plans/acceptance.md`](plans/acceptance.md). Background work: [`plans/worker-changes.md`](plans/worker-changes.md)
(WC-1 CHANGED). No table, no route — no `db-changes.md` or `route-changes.md`.

## 7. Open AMBER items

P-D9 (no database, route or queue-setting change), P-D10 (`own_failure`, the original error rethrown), P-D11 (both
Meta reads rethrow) — [`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`. Changes built behaviour of the token check (feat-instagram-dm-sending MC10 / F3, ROUTE R51):
non-Meta failures were deferred; they now take the queue's attempts, as that iteration's own TSDoc already said.
Recorded in `AS-BUILT.md`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled (AC-6 from step 8); `AS-BUILT.md` with its rows, the test picks
and skips; the picked Close gates green; `plans/test-report.md` and its log row; Status `done`, then `frozen`; nothing
pushed.

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria (AC-1–AC-7). Touches only
`src/domains/app/sub-domains/channel-connection/` (the processor, the worker's TSDoc, their tests) and `src/FLOWS.md` —
no code on the escalation list, so no full suite. Candidates the table will offer (P-D7 — the user picks, nothing runs
unpicked): the token-check unit and integration files, the callback-verify integration file, the token-isolation
policy test, the Instagram account tasks unit test, the Meta client unit test, `pnpm test:select` for the change,
`pnpm test:global` (needed by the pre-commit hook), `pnpm lint`, `pnpm typecheck`, `pnpm tsdoc:check`, the Close's
`pnpm ci:local --selected`, the application-role tests and `pnpm sonar:scan`. The new cases must be red on the old code
first, then green.

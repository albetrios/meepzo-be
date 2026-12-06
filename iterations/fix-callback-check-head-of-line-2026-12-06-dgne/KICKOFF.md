# KICKOFF — fix-callback-check-head-of-line-2026-12-06-dgne

## 1. Header

Iteration `fix-callback-check-head-of-line-2026-12-06-dgne` · Process **lite** · Mode initial · Baseline `none` · no
drop placed (planned from the verified B-02 report — bug fix process v4 steps 1–4) · Schema-routes — · Branch
`feat/instagram-automation` (local only) · 2026-12-06.

## 2. Goal and scope

A callback check that can never succeed no longer holds the front of the paced callback-check queue (B-02). Proven on
`6959628`: a token that cannot be decrypted throws a plain `Error` in `debugMetaToken` before any HTTP call;
`classifyChannelConnectionTokenCheckFailure` answers `defer` for it (and for a malformed `outage` answer); the check
stays `pending` with its old `requested_at`, and `listPendingChecks` reads oldest-request-first, at most 60 (10) a
minute — so 60 (10) such checks stop every newer deauthorize and data-deletion check.

- In scope: two columns on `app.channel_connection_checks` (try count, next-try time) and a new migration; the duty's
  read (due only, earliest next try first); a callback-check-only failure rule; the deferral write (count + doubling
  wait); giving up after 8 tries; the round's own `catch` counted as a try; new constants; TSDoc; `src/POLICIES.md`,
  `src/FLOWS.md`, `channel-connection.overview.md`; the regression tests (red today).
- Out of scope: the shared classifier and the Instagram account jobs (P-D7); the daily token check; an owner notice for
  a given-up check (P-D12); routes; the frontend; a re-test on the real Instagram account (P-D13).

## 3. Locked decisions

- Option B ([P-D1](plans/decisions.md)); lite, backend only, `feat/instagram-automation` locally
  ([P-D2](plans/decisions.md)); nothing pushed, a commit only on the user's OK ([P-D3](plans/decisions.md)).
- The user picks every test run — the Test selection rule ([P-D4](plans/decisions.md)); 8 tries, 1 → 60 min doubling
  ([P-D5](plans/decisions.md)); step 8 is the automated re-test with a webhook replay ([P-D13](plans/decisions.md)).

## 4. Features and order

One flow. R1 (tests, red) → R2 (table) → R3 (duty, green) → R4 (docs) → R5 (close) → then bug fix process step 8.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests first, red on `6959628`: unit — the callback-check failure rule (plain `Error` → fail; malformed answer → fail; throttled, 5xx, timeout, open circuit → retry; refused / auth → fail); integration (`channel-connection-meta-callback-verify`) — an undecryptable token is `failed` in one round; an outage adds a try and moves the next try 1 min forward, and the next round skips it; head of line at the slow rate (10 deferred older checks, a newer deauthorize decided next round); the 8th retryable failure → `failed` | flow | — | be-test-generator | AC-1–AC-5 | Claude | done |
| R2 | The table: `attempt_count`, `next_attempt_at` on `app.channel_connection_checks` ([db-changes](plans/db-changes.md)), the pending-queue index on the next try, a new migration (P-D11) | table | R1 | `/be-schema-complete` (be-schema-generator → be-sql-design-guard → be-db-migration-maintainer → be-rls-tenant-isolation-guard) | AC-3 | Claude | done |
| R3 | The duty ([worker-changes](plans/worker-changes.md) WC-1): the callback-check-only failure rule (P-D6, P-D7); `listPendingChecks` due only, earliest next try first (P-D8); a deferral write (one more try, the doubling wait, `failed` with a warn log at 8 — P-D5, P-D12); the round's `catch` counted as a try (P-D10); a repeated callback keeps the wait (P-D9); constants; TSDoc | background | R2 | `/be-worker-complete` (be-workers-events → be-test-generator → be-tsdoc-export-guard) | AC-1–AC-7 | Claude | done |
| R4 | Docs: `src/POLICIES.md` (the new constants), `src/FLOWS.md`, `channel-connection.overview.md` (the queue order and the retry rule) | change | R3 | be-system-narrative-maintainer, be-overview-doc-maintainer | — | Claude | done |
| R5 | Close — the Close gates by the Test selection rule (P-D4), `/be-pre-merge-review`, `plans/acceptance.md`, `pnpm iteration:test-report`, `done`, `frozen` | flow | R1–R4 | — | AC-1–AC-7, AC-9, AC-10 | Claude | done |

After the freeze — bug fix process step 8 (not a ROUTE row): the bug tests, the webhook replay through the running
stack (AC-8) and the neighbouring tests, each by the Test selection rule; a failure goes back to step 2.

## 6. Requirements index

`flow.callback-check-head-of-line` (AC-1–AC-8) — [`plans/acceptance.md`](plans/acceptance.md); the table in
[`plans/db-changes.md`](plans/db-changes.md), the background work in [`plans/worker-changes.md`](plans/worker-changes.md).
No route changes.

## 7. Open AMBER items

P-D7 (own rule, shared classifier kept), P-D8 (due
only), P-D9 (a repeated callback keeps the wait), P-D10 (the round's `catch` counts), P-D11 (new migration), P-D12
(given up = `failed`, no notice) — [`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`. Changes the built behaviour of fix-dm-engine-hardening CC4 (the paced duty read oldest request
first and deferred every non-Meta failure). Recorded in `AS-BUILT.md`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with every row, the tests picked and skipped;
the picked Close gates green; `plans/test-report.md`; Status `done`, then `frozen`; step 8 passed; nothing pushed.

## 10. Verification

Touches `src/domains/app/sub-domains/channel-connection/`, `migrations/`, docs — not on the escalation list
(`src/infrastructure/`, `src/shared/`), so no full suite; a migration counts for the domain that owns the table (`app`).
Candidates offered at each run, by the Test selection rule: the new unit and integration cases (red → green), the
channel-connection unit and integration files, the instagram-account tasks processor unit tests (shared classifier),
the RLS table-scope and migration tests, `pnpm test:global` (pre-commit), the application-role lane. Close writes
`plans/test-report.md` (`pnpm iteration:test-report`).

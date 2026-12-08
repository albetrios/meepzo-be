# KICKOFF — fix-late-inbound-reopen-2026-12-08-oqgj

## 1. Header

Iteration `fix-late-inbound-reopen-2026-12-08-oqgj` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `7fa92922ed2d`) · Schema-routes — ·
2026-12-08.

## 2. Goal and scope

A late, older inbound message (sent before the conversation's newest message, processed after it) never moves the
conversation back to `waiting_on_us` and never clears its snooze; only the newest message moves them. The late
message is still stored and counted unread.

- In scope: the inbox intake's write of one inbound message (`InstagramConversationMessageService.recordInboundMessage`,
  `instagram-conversation-message.service.ts:769-850`) — the state / snooze change guarded by the same "newest" rule the
  newest-message fields already use (`newestMessageChange`, line 1844), read once from the locked conversation row;
  its TSDoc; `src/FLOWS.md:962` (the intake line says "a closed or snoozed one reopened"); the message folder's overview
  if it states the rule; the regression tests (red today).
- Out of scope: a manual state change made without a message (no new column — [P-D2](plans/decisions.md)); the unread
  count, reply / day counts, the notice and the file copy of a late message (kept — [P-D3](plans/decisions.md),
  [P-D10](plans/decisions.md)); Instagram-app echoes and team replies; migrations; routes; the frontend; a re-test on the
  real Instagram account ([P-D7](plans/decisions.md)) ([BRIEF](intake-files/BRIEF.md) › Out of scope).

## 3. Locked decisions

- Not an accepted trade-off ([P-D1](plans/decisions.md)); option A — only the newest message moves state and snooze
  ([P-D2](plans/decisions.md)); unread + 1 kept ([P-D3](plans/decisions.md)); no database change
  ([P-D8](plans/decisions.md)).
- Lite, backend only, on `feat/instagram-automation` ([P-D4](plans/decisions.md)); nothing pushed, no commit unless the
  user asks ([P-D5](plans/decisions.md)).
- **Test selection rule — the user picks every test run** (each row, the Close gates, step 8): numbered table → the
  user's pick → only those run → a one-line risk per skipped gate test → recorded in `AS-BUILT.md` and
  `plans/test-report.md`. It overrides the repository default "chosen automatically, never asked"
  ([P-D6](plans/decisions.md)).
- The final proof is the automated step 8 in the session — the reproducing test, a webhook replay through the running
  API + worker, the neighbouring tests — never a re-test on the real account ([P-D7](plans/decisions.md)).

## 4. Features and order

One flow. R1 (tests, red) → R2 (the guard, green) → R3 (docs) → R4 (close → `done` → `frozen`) → R5 (step 8 re-test on
the frozen version).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests first, real database: `instagram-conversation-message-change.db.unit.test.ts` (the suite that already calls `recordInboundMessage` against Postgres) — a conversation whose newest message is a team reply (`waiting_on_contact`) gets an inbound message sent before it → state kept, the message stored, unread + 1; the same for a `closed` conversation and for a snoozed one (`snoozed_until` kept); a newer and a same-time message still → `waiting_on_us`, snooze cleared, unread + 1; a first message creates the conversation `waiting_on_us`. AC-1–AC-3 red on today's code. Tests run by the Test selection rule (P-D6) | flow | — | be-test-generator | AC-1–AC-5 | Claude | done |
| R2 | The fix: in `recordInboundMessage`, the state / snooze change applies only when the message is the newest (P-D9, P-D11 — one shared "newest" check, also used by `newestMessageChange`); unread + 1 and everything else unchanged (P-D10); TSDoc of the method (its summary says "a closed or snoozed one reopened"). Tests by P-D6 | change | R1 | `/be-build-requirement` (be-tsdoc-export-guard, be-change-completeness-guard) | AC-1–AC-5 | Claude | done |
| R3 | Docs: `src/FLOWS.md:962` (the intake line), the message folder's overview if it states the rule | change | R2 | be-system-narrative-maintainer, be-overview-doc-maintainer | — | Claude | done |
| R4 | Close — the Close gates **by the Test selection rule** (P-D6: `pnpm ci:local --selected`, the application-role tests and `pnpm sonar:scan` listed as a numbered table first; only the user's picks run; skips with their one-line risk), `/be-pre-merge-review`, `plans/acceptance.md` AC-1–AC-5, `AS-BUILT.md` summary, `pnpm iteration:test-report` (then the pick and the skips added to `plans/test-report.md`), Status `done`, then `frozen`. No commit, no push (P-D5) | flow | R1–R3 | — | AC-1–AC-5 | Claude | done |
| R5 | Step 8 — automated re-test on the frozen version (P-D7), by the Test selection rule: the R1 test green; a webhook replay — a signed messages event with a `timestamp` before the conversation's newest message, POSTed to the running API, processed by the running worker — and the database read (state, unread, the message row); the neighbouring tests. Evidence into `plans/acceptance.md` AC-6 and a step 8 section of `plans/test-report.md` (by hand: `iteration:test-report` refuses a frozen iteration). Fails → back to bug fix step 2 | flow | R4 | — | AC-6 | Claude | done |

## 6. Requirements index

`flow.late-inbound-state` (AC-1–AC-6); each `BRIEF.md` acceptance criterion is one row of
[`plans/acceptance.md`](plans/acceptance.md). No table, no route and no background-work change — no change files
(`db-changes.md`, `route-changes.md`, `worker-changes.md`) and no `requirements/` or `features/` (lite).

## 7. Open AMBER items

P-D9 (same instant counts as newest), P-D10 (a late message keeps its notice, counts and unread), P-D11 (one shared
"newest" check) — [`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`. Changes built behaviour of feat-instagram-inbox R8 / R11 (CV2: an inbound message moved its
conversation to `waiting_on_us` and reopened a closed or snoozed one, whatever its time); recorded in `AS-BUILT.md`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled (AC-6 at step 8); `AS-BUILT.md` with its rows, the test picks and
skips, and verification; the picked Close gates green; `plans/test-report.md` with the pick and the skips; Status
`done`, then `frozen`; nothing committed or pushed unless the user asks (P-D5).

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria (AC-1–AC-6). Touches
`src/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/` (service + its db unit test),
`src/FLOWS.md` and possibly the folder's overview — nothing on the escalation list, so no full suite. Candidate tests,
offered as a numbered table and run only when picked (P-D6): the new cases (red on the old code, then green); the
instagram-conversation message unit and db-unit files; the instagram-conversation integration files; the webhook intake
processor db-unit test (it calls `recordInboundMessage`); `pnpm test:global` (always offered — the pre-commit hook
runs it); the Close gates. Step 8 adds the webhook replay (R5).

# KICKOFF — fix-reopen-stale-meta-id-2026-12-08-emhb

## 1. Header

Iteration `fix-reopen-stale-meta-id-2026-12-08-emhb` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `6b026502eb1e`) · Schema-routes — · 2026-12-08.

## 2. Goal and scope

A reopened message no longer carries Meta's id from its earlier send, so the repair can never save a stuck re-send
`sent` with the old id. Today, with `SEND_FENCE_ENABLED` off, `reopenAsWaiting` keeps `instagram_message_id`, and the
repair's `decideStuckSettle` takes any id on the row as proof ([BRIEF](intake-files/BRIEF.md) › Why).

- In scope: `reopenAsWaiting` clears `instagram_message_id` on every reopen and loses its `isFenced` parameter; its
  caller `reuseRunPlace`; TSDoc; `instagram-outgoing-message.overview.md`; the existing flag-matrix reopen test (it pins
  the old id when the flag is off) and a new bug test (a reopened `sent` message stuck past the lease → the repair).
- Out of scope: the repair's settle logic, the owner retry ([P-D3](plans/decisions.md): a `failed` row never holds an
  id), the flag's value anywhere, echo matching and the duplicate nets, schema, migrations, routes, workers' wiring,
  the frontend, any push ([BRIEF](intake-files/BRIEF.md) › Out of scope).

## 3. Locked decisions

- Option A, clear on every reopen ([P-D1](plans/decisions.md)); supersedes fix-instagram-automation-test-run SN2's
  fenced-only clear ([P-D2](plans/decisions.md)); the owner retry checked, no change ([P-D3](plans/decisions.md)).
- Lite, backend only, `feat/instagram-automation` ([P-D4](plans/decisions.md)); no push, a commit only on the
  user's OK ([P-D5](plans/decisions.md)).
- Every test run: numbered table → the user picks → only those run ([P-D6](plans/decisions.md), RED); step 8 is
  automated in the session ([P-D7](plans/decisions.md)).

## 4. Features and order

One flow. R1 (bug test, red) → R2 (the fix, green) → R3 (docs) → R4 (close) → R5 (step 8 re-test).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Bug test first, in `instagram-outgoing-message.service.db.unit.test.ts` (the flag-matrix reopen suite): a `sent` row with `mid.first` reopened, claimed, then `settleStuckSends` past the lease → flag off `unknown · worker_lost`, flag on `waiting`; never `sent`, never `mid.first`. The existing case's expectation becomes `instagram_message_id: null` for every flag. Red on today's code (flag off) | flow | — | be-test-generator | AC-1, AC-2 | Claude | done |
| R2 | The fix: `reopenAsWaiting` always sets `instagram_message_id: null`; the `isFenced` parameter and the caller's `isFenced: env.SEND_FENCE_ENABLED` removed ([P-D8](plans/decisions.md)); TSDoc | change | R1 | `/be-build-requirement` (be-tsdoc-export-guard, be-change-completeness-guard) | AC-1–AC-3 | Claude | done · revised → AS-BUILT #R2 |
| R3 | Docs: `instagram-outgoing-message.overview.md` (line 66: the clear is no longer flag-gated); grep `src/`, `docs/`, `agent-os/` for other mirrors | change | R2 | be-overview-doc-maintainer | — | Claude | done · revised → AS-BUILT #R3 |
| R4 | Acceptance and close — `plans/acceptance.md`, the Close gates by the Test selection rule, `pnpm iteration:test-report`, `AS-BUILT.md` (with P-D3's finding), `done` | flow | R1–R3 | be-kickoff-iteration | AC-1–AC-4 | Claude | done · revised → AS-BUILT #R4 |
| R5 | Freeze, then step 8 on the frozen version: the bug test, a webhook replay through the running stack (a sent message reopened → its id NULL in the database), the neighbouring tests — each by the Test selection rule; results in `plans/acceptance.md` and `plans/test-report.md` | flow | R4 | — | AC-5 | Claude | done · step 8 → AS-BUILT #R5 |

## 6. Requirements index

`flow.reopen-clears-meta-id` (AC-1–AC-5); each `BRIEF.md` acceptance criterion is one row of
[`plans/acceptance.md`](plans/acceptance.md). No route, table or background-work change (no change files).

## 7. Open AMBER items

P-D8 (remove the `isFenced` parameter) — [`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`. Changes built behaviour of fix-instagram-automation-test-run SN2 (the clear stayed
fenced-only) and the test that pinned it. Recorded in `AS-BUILT.md`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its rows, the P-D3 finding and the test
picks / skips; the picked Close gates green; `plans/test-report.md`; Status `done`, then `frozen`; step 8 passed. No
push; a commit only on the user's OK.

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria (AC-1–AC-5). Touches
`src/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/` and one overview — nothing on the
escalation list, so no full suite. Candidates the Test selection table will offer (the user picks): the reopen test
file (new + changed cases), `instagram-send-fence.db.unit.test.ts`, the repair and send-core tests, the
instagram-sending unit / unit-db / integration files `pnpm test:select` reaches, `pnpm test:global` (the pre-commit
hook needs it), lint, typecheck, `tsdoc:check`. Step 8's replay depends on the running stack (`pnpm dev:stack:wait`);
if it is not live, that is reported, not worked around.

# KICKOFF — fix-mark-read-reactions-replay-2026-12-08-kdot

## 1. Header

Iteration `fix-mark-read-reactions-replay-2026-12-08-kdot` · Process **lite** · Mode initial · Baseline `none` · Intake
mode `brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `0f2533ebcd83`) · Schema-routes — ·
2026-12-08.

## 2. Goal and scope

Step 8 (bug fix process v4) of the frozen `fix-mark-read-reactions-2026-12-07-mvcw`: the fix proven on the path a real
event takes — signed delivery (route 61), the real intake, then route 162 — with the database read back.

- In scope: one e2e test file; this iteration's records.
- Out of scope: any product change; editing the frozen iteration ([BRIEF](intake-files/BRIEF.md) › Out of scope).

## 3. Locked decisions

A follow-up iteration, not a stack script or a reopen ([RP-D1](plans/decisions.md)); lite, backend only, nothing
pushed, staged only ([RP-D2](plans/decisions.md)); the user picks every test run ([RP-D3](plans/decisions.md)).

## 4. Features and order

One flow. R1 (the replay test) → R2 (close and freeze).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The replay e2e test: a team connects an account (route 1, Instagram mocked); Jordan's text M, text T and reaction to T delivered signed to route 61 and taken in by the real intake; the database holds 2 texts, 1 reaction, `unread_count` 2; route 162 up to M answers 1 and the database holds 1; the red proof if the user picks it (RP-D5) | flow | — | be-test-generator | AR-1–AR-3 | Claude | done |
| R2 | Close — the gates the user picks, `plans/acceptance.md`, `plans/test-report.md` (+ the picks), `done`, `frozen`; staged + commit message file | flow | R1 | — | AR-1–AR-3 | Claude | done |

## 6. Requirements index

`flow.mark-read-reactions-replay` (AR-1–AR-3), each a row of [`plans/acceptance.md`](plans/acceptance.md). No table,
route or background work changes — no change files.

## 7. Open AMBER items

RP-D4 (the test's place and helpers), RP-D5 (the red proof) — [`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`; nothing in the product changes.

## 9. Definition of done

R1 and R2 `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with the picked and skipped tests; `plans/test-report.md`;
Status `done`, then `frozen`; nothing pushed; all changes of both iterations staged with one commit message file.

## 10. Verification

Brief mode → AR-1–AR-3. Touches only a test under `src/domains/app/__tests__/e2e/` (no escalation-list path). Every
run is offered as a numbered table first (RP-D3).

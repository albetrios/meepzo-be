# KICKOFF — fix-broadcast-done-follow-ups-2026-12-07-borh

## 1. Header

Iteration `fix-broadcast-done-follow-ups-2026-12-07-borh` · Process **lite** · Mode initial · Baseline `none` ·
Intake mode `brief` (`intake-files/BRIEF.md`, Intake hash `5fab35168641`) · Schema-routes — · 2026-12-07 ·
branch `feat/instagram-automation` @ `6959628`.

## 2. Goal and scope

Bug B-09: a broadcast becomes `done` (and the owner is told) while its follow-up messages are still queued, so the
broadcast lane then cancels them as `broadcast_cancelled`, the owner cannot cancel, and a late result can still save
the next message. After the fix a broadcast ends only when no recipient **and no message of it** is waiting or sending,
and a result saves no next message for a broadcast that is no longer active or is deleted.

- In scope: the broadcast's end check (the end list and the guarded end, one shared condition); the next-message guard
  on a message result; their tests; the TSDoc and `broadcast.overview.md` lines that say "nobody waits".
- Out of scope: the broadcast lane's re-check, the 24-hour gap, the recipient status rule, routes, tables, migrations,
  the frontend, a channel-neutral port (option C — [B-D1](plans/decisions.md)).
  No `db-changes.md`, `route-changes.md` or `worker-changes.md`: no table or route changes, and the end duty keeps its
  schedule — only its "nobody waits" condition changes (recorded here and in `AS-BUILT.md`).

## 3. Locked decisions

- Option A: the end check also needs no waiting / sending message of the broadcast ([B-D1](plans/decisions.md)).
- `unknown` messages do not hold a broadcast open ([B-D2](plans/decisions.md)).
- A result saves the next message only while the broadcast is active and not deleted ([B-D3](plans/decisions.md)).
- **No commit, no push**; the user picks every test run; stops only at this go and at each test table
  ([B-D5–B-D7](plans/decisions.md)).

## 4. Features and order

R1 the bug tests (red) → R2 the end check → R3 the next-message guard → R4 step 8 replay → R5 Close.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Bug tests, written first and shown red on today's code: in `broadcast-duties.db.unit.test.ts` — a built `sending` broadcast, her message 1 `sent`, message 2 `waiting` with `not_before` +60 min → the end duty leaves it `sending` and tells nobody; message 2 `sending` → same; all settled → `done`, told once; the "when her chat opens" arm past its end the same. In `broadcast-recipient.service.db.unit.test.ts` — a `sent` result for message 1 of a `done` and of a deleted broadcast saves no message 2, the numbers still move | flow | — | be-test-generator | AC-1–AC-4 (red), AC-5 (red), AC-6 | Claude | done |
| R2 | The end check: one shared "nobody waits" condition (no `waiting` recipient, no broadcast message `waiting` or `sending`) used by the end list's `sending` and `waiting_for_chats` arms and by the guarded end; the BC2 row lock kept; TSDoc of both and the end duty, `broadcast.overview.md` line updated | background | R1 | `/be-build-requirement` · be-workers-events · be-tsdoc-export-guard · be-change-completeness-guard | AC-1–AC-4 green | Claude | done |
| R3 | The next-message guard: a message result saves message N + 1 only while the broadcast is active and not deleted (the broadcast read carries its deleted mark); message 1's settle and numbers unchanged; TSDoc updated | background | R1 | `/be-build-requirement` · be-tsdoc-export-guard | AC-5 green | Claude | done |
| R4 | Step 8 (process v4): a new case in the broadcast flow e2e — a 2-message broadcast with a wait before message 2, sent over the routes through the broadcast lane (Meta faked by nock) → message 1 result → end duty → `sending`, message 2 `waiting` → time past the wait, lane sends message 2 → end duty → `done`, told once. Then the running-stack replay is attempted ([B-D8](plans/decisions.md)) | flow | R2, R3 | be-test-generator · bug-fix process v4 step 8 | AC-7 | Claude | done |
| R5 | Close: the Close gates and the tests the user picks, `/be-pre-merge-review`, `plans/acceptance.md`, `AS-BUILT.md`, `pnpm iteration:test-report`, then `done` → `frozen`. **No commit, no push** | flow | R4 | be-kickoff-iteration › Close | AC-1–AC-8 | Claude | done |

## 6. Requirements index

`background.broadcast-end-waits-for-messages` — R2 (BRIEF › Rules 1–2, 5–6);
`background.broadcast-next-message-guard` — R3 (BRIEF › Rules 3);
`quality.broadcast-end-proof` — R1, R4 (BRIEF › Acceptance 6–7). Acceptance in [`plans/acceptance.md`](plans/acceptance.md).

## 7. Open AMBER items

[B-D8](plans/decisions.md) (step 8: e2e replay of record; running-stack replay attempted, reported if blocked) and
[B-D9](plans/decisions.md) (line numbers as the code stands) — confirmed by the go.

## 8. Standing deviations

n/a — Baseline `none`.

## 9. Definition of done

R1–R5 `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with the user's test picks and skips (each with its risk);
the Close gates the user picked green; `plans/test-report.md` and its log row; nothing committed or pushed.

## 10. Verification

Brief mode: AC-1 to AC-8. Tests are picked by the user at R1–R4 and at Close ([B-D6](plans/decisions.md)) from
`pnpm test:select` and the Close gates. The change stays inside `src/domains/app/` (broadcast repository, broadcast
recipient service and repository, their tests, the broadcast flow e2e, the overview) — not on the escalation list, so
no full suite is proposed.

# KICKOFF — fix-mark-read-reactions-2026-12-07-mvcw

## 1. Header

Iteration `fix-mark-read-reactions-2026-12-07-mvcw` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Drop placed 2026-12-07, Intake hash `221ed6c20120`) ·
Schema-routes — · 2026-12-07.

## 2. Goal and scope

Route 162's mark-read with `up_to_message_id` counts only the messages the intake counts: a reaction never counts as
unread. Today 1 text + 2 reactions after the cut answer `unread_count` 3 where the intake shows 1.

- In scope: the recount (the conversation repository's count of the contact's messages after the cut) leaves out the
  kinds in one shared constant (today `reaction`); the intake reads the same constant instead of its own `kind ===
  'reaction'`; the test factory takes a message kind; the regression tests (red today); TSDoc and the message
  sub-domain overview where they state the rule.
- Out of scope: migrations, schema, stored kinds, repairing `unread_count` values already written, the inbox counts
  query, the frontend ([BRIEF](intake-files/BRIEF.md) › Out of scope, [M-D7](plans/decisions.md)).

## 3. Locked decisions

- A bug, fixed ([M-D1](plans/decisions.md)); option B — one shared constant for the intake and the recount
  ([M-D2](plans/decisions.md)); no database change ([M-D7](plans/decisions.md)).
- Lite, backend only, on `feat/instagram-automation`; **nothing pushed**, commits only when asked
  ([M-D3](plans/decisions.md), [M-D4](plans/decisions.md), [M-D10](plans/decisions.md)).
- Tests: the user picks before every run ([M-D5](plans/decisions.md)); the final proof is the automated step 8 replay
  ([M-D6](plans/decisions.md)).

## 4. Features and order

One flow. R1 (tests, red) → R2 (the fix, green) → R3 (docs) → R4 (close) → R5 (step 8 replay).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests first: the conversation test factory takes an optional message kind (default `text`); route 162 integration cases — 1 text + 2 reactions after the cut → 1, only reactions → 0 (red today); the existing text / no body / 404 case kept; an intake test that an inbound reaction adds nothing to `unread_count` (kept or added) | flow | — | be-test-generator | AC-1–AC-4 | Claude | done |
| R2 | The fix: the shared constant of kinds that are not a new message (`reaction`) next to the message kinds; the recount leaves them out; the intake's reaction switch reads it; TSDoc on the constant and the recount | change | R1 | `/be-build-requirement` (be-tsdoc-export-guard, be-change-completeness-guard) | AC-1–AC-4 | Claude | done |
| R3 | Docs: the message sub-domain overview / conversation overview where the unread rule is written; grep the rule's wording across `src/`, `docs/`, `agent-os/` so no mirror goes stale | change | R2 | be-overview-doc-maintainer | — | Claude | done |
| R4 | Close — the gates by M-D5 (the user picks), `plans/acceptance.md`, `pnpm iteration:test-report`, Status `done`, then `frozen` | flow | R1–R3 | — | AC-1–AC-4 | Claude | done |
| R5 | Step 8 (process v4) on the frozen version: the bug test, a webhook replay (signed inbound text + reaction through the receiver and the real intake, then route 162; `unread_count` read from the database), the neighbouring tests — all by M-D5 | flow | R4 | be-test-generator | AC-5 | Claude | open |

## 6. Requirements index

`flow.mark-read-reactions` (AC-1–AC-5); each `BRIEF.md` acceptance criterion is one row of
[`plans/acceptance.md`](plans/acceptance.md). No table, no background work changes; route 162 changes behaviour only —
[`plans/route-changes.md`](plans/route-changes.md) (RC-1, before → after).

## 7. Open AMBER items

M-D8 (the constant means "not a new message", driving all four intake effects), M-D9 (it lives in the message
constants file) — [`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`. Corrects built behaviour of feat-instagram-inbox route 162 (ROUTE row R7): the recount now
follows the intake's reaction rule (CV-rule "a reaction neither counts as unread nor moves the state").

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its rows, the picked and skipped tests and the
verification; `plans/test-report.md`; Status `done`, then `frozen`; step 8 passed; nothing pushed; a commit only as
M-D10 says.

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria (AC-1–AC-5). Touches only
`src/domains/app/sub-domains/instagram-conversation/` (no escalation-list path → no full suite). Tests: the new cases
red on the old code, then green; the neighbours `pnpm test:select` names (instagram-conversation and
instagram-conversation-message unit, unit-db and integration files) — each run offered as a numbered table first
(M-D5); the Close writes `plans/test-report.md` (`pnpm iteration:test-report`).

# KICKOFF — fix-starter-question-resync-2026-12-06-zurc

## 1. Header

Iteration `fix-starter-question-resync-2026-12-06-zurc` · Process **lite** · Mode initial · Baseline `none` · Intake
mode `brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `fc35bd9790cf`) · Schema-routes — ·
2026-12-06.

## 2. Goal and scope

A live automation saved (route 30) to or from `starter_question` queues the account's starter-question sync (WC-31)
after commit whenever its way to start or its questions changed (B-04). Questions moved away leave Instagram; moved
back, they show again.

- In scope: an exported pure predicate `isStarterQuestionSyncNeeded` in `automation.validator.ts` replacing the
  private `isStarterQuestionChange` (`automation.service.ts:1541-1552`) and its one call (`:554-562`); TSDoc; the
  regression tests (red today); the automated re-test (bug fix process step 8).
- Also in scope: the account-wide question checks (≤ 4, none repeated) on a live save that moves to or edits `starter_question` ([P-D4a](plans/decisions.md)).
- Out of scope: pause, resume, delete,
  duplicate (they already sync); routes, schema, migrations, the frontend.

## 3. Locked decisions

- Fix option A: sync when stored or new type is `starter_question` and the type or the questions changed
  ([P-D1](plans/decisions.md)).
- Lite, backend only, branch `feat/instagram-automation` ([P-D2](plans/decisions.md)).
- Commit locally, **never push**, no PR ([P-D3](plans/decisions.md)).
- Live save runs the account-wide question checks where the sync applies ([P-D4a](plans/decisions.md)).
- Test selection rule — the user picks every test run ([P-D5](plans/decisions.md), RED).

## 4. Features and order

One flow: a live save's sync. R1 (regression tests, red) → R2 (the fix, green) → R3 (close + freeze) → step 8
re-test → local commit.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests first. `automation.validator.unit.test.ts`: `isStarterQuestionSyncNeeded` over every `message`-group pair (6 × 6) — true when either side is `starter_question` and the type or the questions changed, false otherwise. `automation.service.unit.test.ts`: `updateAutomation` on a live row queues the sync for `starter_question` → `ref_link` and for `ref_link` → `starter_question` reusing stored questions; none for a `draft`; a live move to `starter_question` that would make 5 questions, or repeat one, answers `400` (AC-6) | flow | — | be-test-generator | AC-1, AC-2, AC-3 | Claude | done |
| R2 | `isStarterQuestionSyncNeeded({ stored, merged })` exported from `automation.validator.ts` (TSDoc); the service calls it in place of `isStarterQuestionChange`, which is removed; a live save that needs the sync and lands on `starter_question` runs `listStarterQuestionProblems` → `assertNoContentProblems` before the write; the overview's sync line if it names the old rule | change | R1 | be-tsdoc-export-guard, be-change-completeness-guard | AC-1–AC-3, AC-6 | Claude | done |
| R3 | Close — `plans/acceptance.md`, the gates the user picks (`pnpm lint`, `pnpm typecheck`, `pnpm tsdoc:check`, picked tests), `AS-BUILT.md`, `plans/test-report.md`, `done`, `frozen` | flow | R2 | be-kickoff-iteration › Close | AC-5 | Claude | done |
| R2b | Review follow-up: go-live takes the organization's save lock before the account (P-D6a); the missing assertions and the B-04 integration cases (P-D7) | change | R3 review | be-test-generator | AC-6 | Claude | done |
| R4 | Step 8 automated re-test on the frozen tree: the bug test, the replay through the running API + worker (PATCH live SQ → `ref_link` → back; Redis job + database rows), the picked neighbouring tests | flow | R3 | — | AC-4 | Claude | done (replay B blocked) |

## 6. Requirements index

`flow.live-save-starter-question-sync` — the only requirement; each `BRIEF.md` acceptance criterion is one row of
[`plans/acceptance.md`](plans/acceptance.md).

## 7. Open AMBER items

P-D6 (save vs go-live race, left) — [`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`. Touches built behaviour of route 30 (AU12): a live save now also syncs when it moves to or
from `starter_question`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with rows, picks and skips; the picked gates
green; Status `done`, then `frozen`; one local commit; nothing pushed.

## 10. Verification

Brief mode → AC-1–AC-5. The change touches only `src/domains/app/sub-domains/automation/` (validator, service, two
unit test files) — nothing on the escalation list, no schema, no route text. Every test run follows the Test
selection rule.

# KICKOFF — fix-early-question-answer-2026-12-05-thah

## 1. Header

Iteration `fix-early-question-answer-2026-12-05-thah` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `faf4304053bb`) · Schema-routes — · 2026-12-05.

## 2. Goal and scope

Her email or phone answer that overtakes the question's send result is never lost and is applied exactly once.

- `AutomationRunService.answerWaitingRun` (`automation-run.service.ts:1944`) — when no waiting run takes her message,
  `keepEarlyQuestionAnswer` looks for her run `running` at `email_collect` / `phone_collect` of this account and takes
  a valid answer now (`saveQuestionAnswer`, `recordAcceptedAnswer`), keeping the ask it answers in `version_numbers`
  (`email_answered_ask` / `phone_answered_ask`) — outcome `answer_kept` ([P-D1](plans/decisions.md)).
- `moveOnAfterSent` (`email` / `phone`) goes on to the next stage when the ask now out is answered; `isTapKeptFor`
  (renamed `isInputKeptFor`) also covers a kept answer, so an `unknown` result goes on as `sent`
  ([P-D1](plans/decisions.md)).
- `AutomationRunRepository.lockRunningRunsOfContactAt` — her `running` runs at the given steps, `FOR UPDATE`.
- Out of scope: early `any` / hello text; a row-status read of the question; data repair; migration, route, screen.

## 3. Locked decisions

- Option A ([P-D1](plans/decisions.md)); invalid early text not kept ([P-D2](plans/decisions.md)); one kept answer per
  ask ([P-D3](plans/decisions.md)).
- Lite, backend only, detached worktree `meepzo-be-wt-reconnect` at `efde2d4e` ([P-D4](plans/decisions.md)).
- Staged, not committed; no push, no PR ([P-D5](plans/decisions.md)); the brief's gate list ([P-D6](plans/decisions.md)).

## 4. Features and order

One flow: an early question answer. R1 (the regression tests, red) → R2 (the repository lock) → R3 (keep and apply) →
R4 (close).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The regression tests first, red on today's code: `automation-run.service.db.unit.test.ts` › "an email or phone answer that overtakes its question's send result" — the email kept and applied once on `sent`; the phone kept and applied on `unknown`; invalid early text not kept; a second early message not applied again. `automation-run.repository.db.unit.test.ts` — the new lock | flow | — | `/be-build-requirement` (be-test-generator) | AC-1–AC-3 | Claude | done |
| R2 | `lockRunningRunsOfContactAt({ organizationId, contactId, steps })` on the run repository; doc comment | change | R1 | `/be-build-requirement` (be-tsdoc-export-guard) | AC-1 | Claude | done |
| R3 | `keepEarlyQuestionAnswer`, the `answer_kept` outcome, `email_answered_ask` / `phone_answered_ask`, `isQuestionAnswerKept`; `moveOnAfterSent` and the `unknown` path apply it; doc comments, `automation-run.overview.md` | change | R2 | `/be-build-requirement` (be-tsdoc-export-guard) | AC-1–AC-3 | Claude | done |
| R4 | Acceptance and close — `plans/acceptance.md`, the gates (`pnpm lint`, `pnpm typecheck`, the one-options-object rule, the new and nearby suites), `done`, `frozen` | flow | R3 | — | AC-4 | Claude | done |

## 6. Requirements index

`flow.early-question-answer` — the only requirement; each `BRIEF.md` acceptance criterion is one row of
[`plans/acceptance.md`](plans/acceptance.md).

## 7. Open AMBER items

P-D7 (a valid email typed before the question even left — kept), P-D8 (a kept answer then a `failed` question) —
[`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`. Touches built behaviour of plan §14 / AU27 (an email or phone answer is taken only while the run
waits): an answer that overtakes the question's result is now taken too, the P263 / P264 way. Recorded in `AS-BUILT.md`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its rows and verification; `pnpm lint`,
`pnpm typecheck`, the one-options-object rule and the selected tests green; Status `done`, then `frozen`; the change
staged for one local commit.

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria (AC-1–AC-4). The change touches the automation-run service and
repository — no schema, no route. Tests: each new case red on the old code, then green; the automation-run unit /
unit-db / integration files and the instagram-sending outgoing-message files.

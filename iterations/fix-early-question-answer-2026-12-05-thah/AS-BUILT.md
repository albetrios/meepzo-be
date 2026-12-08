# fix-early-question-answer-2026-12-05-thah — as built

Baseline: none · KICKOFF.md go (lite) 2026-12-05 — the user's brief gave every approval in advance
([P-D4](plans/decisions.md), [P-D6](plans/decisions.md)) · built in the detached worktree `meepzo-be-wt-reconnect`
from `efde2d4e`

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The regression tests first, red today | `automation-run.service.db.unit.test.ts` › "an email or phone answer that overtakes its question’s send result (fix-early-question-answer)": AC-1 the early email kept, then applied once by the `sent` result (a second early message and a repeated result do nothing more); AC-1 a retried early answer is `already_handled`; AC-2 the early phone kept, an `unknown` result goes on as `sent`; AC-3 invalid early text not kept (the run waits for `email` as before); AC-3 after a wrong answer, her email before the new ask's result is kept for that ask. `automation-run.repository.db.unit.test.ts` › the new lock takes only `running` runs at the given steps | none | — | P-D1–P-D3 | the iteration's one commit | Claude (go given in advance) |
| R2 | The repository lock | `AutomationRunRepository.lockRunningRunsOfContactAt({ organizationId, contactId, steps })` — her `running` runs at the steps, oldest step first, `FOR UPDATE` | none | — | P-D1 | the iteration's one commit | Claude (go given in advance) |
| R3 | Keep and apply | `answerWaitingRun` ends with `keepEarlyQuestionAnswer` (same account, live automation, the question still on, the ask not yet answered; `saveQuestionAnswer` → a valid answer: `markMovedByEvent`, `version_numbers` `email_answered_ask` / `phone_answered_ask` = the ask count, `recordAcceptedAnswer`; outcome `answer_kept`). `isQuestionAnswerKept`; `moveOnAfterSent` (`email` / `phone`) proceeds from the next stage when the ask now out is answered; `isTapKeptFor` renamed `isInputKeptFor` and covers the kept answer for an `unknown` result. Types: the two `version_numbers` keys, the `answer_kept` outcome. Doc comments and `automation-run.overview.md` | none | — | P-D1–P-D3 | the iteration's one commit | Claude (go given in advance) |
| R4 | Acceptance and close | `plans/acceptance.md` filled; the gates below; Status `done`, then `frozen`; the change staged, the commit message in a file | the full Close (`pnpm ci:local --selected`, `pnpm sonar:scan`, `/be-pre-merge-review`, `iteration:test-report`) not run — the brief's gate list | P-D6 | P-D6 | the iteration's one commit | — |

## Verification

All runs in the worktree's own test lane (`pnpm test:lane`: its own test databases and Redis database 1 — never the
live `meepzo` / `meepzo_ti` databases). The proof rows were read only (`meepzo_ti`, run 114858, 4 Dec 23:57Z).

| # | Test | Command | Result |
| --- | --- | --- | --- |
| 1 | Red proof — the new engine cases on the old code (the three source files put back to `efde2d4e`) | `vitest run --project unit-db automation-run.service.db.unit.test.ts -t "overtakes its question"` | **red as expected: 4 failed, 1 passed** — `expected { outcome: 'nothing_matched', … } to match object { outcome: 'answer_kept', … }` (AC-1, AC-2, the re-ask case); the invalid-text case green (unchanged behaviour) |
| 2 | Static | `pnpm lint`, `pnpm typecheck`, `pnpm tsdoc:check`, markdownlint on the changed docs | clean (one Biome line-wrap fixed); TSDoc 0 / 0 |
| 3 | The gates, once at the end | `pnpm test:lane -- vitest run --project global --project unit --project unit-db --project integration` on `object-params.global.test.ts`, `automation/automation-run/` and `instagram-sending/instagram-outgoing-message/` | **23 files passed (23); 259 tests passed (259)** (1,243 s, the live test round on the same Postgres). Object-params green; every new case green |

## Standing deviations

None. Built behaviour touched: plan §14 / AU27 — an email or phone answer was taken only while the run waits; one that
overtakes the question's send result is now kept and applied once by the result (P-D1), the P263 / P264 way.

## Revisions to upcoming rows

None.

## Summary

Her email or phone answer that the intake takes in while her run is still `running` at that question (its send
result late under load) is no longer dropped: a valid answer is saved at once by the usual path and the ask it
answers is kept on the run; the question's `sent` (or `unknown`) result then moves the run on from it, once — no wait
for an answer she already gave (TB-38, run 114858). Invalid early text and a second early message are not kept; the
waiting path and the re-ask rules are unchanged. No migration, no route change.

Follow-ups (not built): a valid email typed while the question is still queued is kept too — she still gets the
question (P-D7); a kept answer then a `failed` question ends the run as before (P-D8); run 114858 in `meepzo_ti`
stays as it is (no data repair).

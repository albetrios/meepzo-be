# KICKOFF — fix-unknown-question-reask-2026-12-05-tspq

## 1. Header

Iteration `fix-unknown-question-reask-2026-12-05-tspq` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `a5ef90cf3ea9`) · Schema-routes — · 2026-12-05.

## 2. Goal and scope

After a question's send ends `unknown`, her answer is never lost and our own late echo is never an owner takeover
(TB-39, run 129788).

- B6 — `AutomationRunService.answerWaitingRun` (`automation-run.service.ts`, `case 'any'`): a run held at
  `email_collect` / `phone_collect` first tries her text as that question's answer (`takeAnswerAfterUnknownAsk`); a
  valid answer goes the usual way (`saveQuestionAnswer`, `recordAcceptedAnswer`, on to the next stage) — no re-ask.
  Invalid text keeps the D17 re-ask ([P-D1](plans/decisions.md)).
- B5 — `InstagramOutgoingMessageRepository.listUnconfirmedDirectMessagesSince` also lists her re-opened `waiting` row
  (`asks > 0`, no Meta id, in the window); `InstagramOutgoingMessageService.matchEchoedMessage` (fence off) settles
  exactly one such row `sent` with the echo's id (`markWaitingSent`) and reports it proved sent; a re-opened row among
  several candidates → `in_flight` ([P-D2](plans/decisions.md)).
- Out of scope: the fence-on path (net 3 already covers it, [P-D3](plans/decisions.md)); data repair; migration, route,
  screen.

## 3. Locked decisions

- B6 option A ([P-D1](plans/decisions.md)); B5 option A ([P-D2](plans/decisions.md)); fence on unchanged
  ([P-D3](plans/decisions.md)); how B5 and B6 meet ([P-D4](plans/decisions.md)).
- Lite, backend only, detached worktree `meepzo-be-wt-reconnect` at `96426e85` ([P-D5](plans/decisions.md)).
- Staged, not committed; no push, no PR ([P-D6](plans/decisions.md)); the brief's gate list ([P-D7](plans/decisions.md)).

## 4. Features and order

Two flows of one scenario: her answer at the `any` wait (B6) and the late echo after a re-ask (B5). R1 (the regression
tests, red) → R2 (B6) → R3 (B5) → R4 (close).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The regression tests first, red on today's code: `automation-run.service.db.unit.test.ts` › "her answer while the run waits for `any` after an `unknown` question" — a valid phone taken (no re-ask, a later `sent` changes nothing), a valid email taken, invalid text re-asks as today. `instagram-outgoing-message.proved-sent.db.unit.test.ts` (fence off and on) — the echo of a re-opened `waiting` question (`confirmed` / `held` → net 3), a never-sent `waiting` row stays `none`, a re-opened row among two candidates is never `none` | flow | — | `/be-build-requirement` (be-test-generator) | AC-1–AC-3 | Claude | done |
| R2 | B6: `takeAnswerAfterUnknownAsk` in `answerWaitingRun` `case 'any'`; doc comments, `automation-run.overview.md` | change | R1 | `/be-build-requirement` (be-tsdoc-export-guard) | AC-1, AC-2 | Claude | done |
| R3 | B5: the re-opened `waiting` candidate in `listUnconfirmedDirectMessagesSince`; `matchEchoedMessage` settles it (`markWaitingSent` + `reportProvedSent`) or answers `in_flight`; doc comments, `instagram-outgoing-message.overview.md`, `instagram-sending.overview.md` | change | R1 | `/be-build-requirement` (be-tsdoc-export-guard) | AC-3 | Claude | done |
| R4 | Acceptance and close — `plans/acceptance.md`, the gates (`pnpm lint`, `pnpm typecheck`, `pnpm tsdoc:check`, markdownlint, the one-options-object rule, the touched sub-domains' suites), `done`, `frozen` | flow | R2, R3 | — | AC-4 | Claude | done |

## 6. Requirements index

`flow.unknown-question-reask` — the only requirement; each `BRIEF.md` acceptance criterion is one row of
[`plans/acceptance.md`](plans/acceptance.md).

## 7. Open AMBER items

P-D8 (a re-ask already sent with its own id before the old echo — fence off), P-D9 (a follow ask proved by her tap,
re-asked, then its old echo), P-D10 (the D17 re-ask still counts in `email_asks` / `phone_asks`) —
[`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`. Touches built behaviour of D17 / AU25 (her next message after an `unknown` sends the step once
more): at a question her valid answer is now taken instead; and of WH10 / SN4 (the fence-off echo match): a re-opened
`waiting` row is now a candidate. Recorded in `AS-BUILT.md`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its rows and verification; the gates green;
Status `done`, then `frozen`; the change staged for one local commit.

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria (AC-1–AC-4). The change touches the automation-run service and the
outgoing-message service and repository — no schema, no route. Tests: each new case red on the old code, then green;
the automation-run, instagram-outgoing-message, instagram-sending, webhook intake and instagram-conversation suites.

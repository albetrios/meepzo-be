# fix-unknown-question-reask-2026-12-05-tspq — as built

Baseline: none · KICKOFF.md go (lite) 2026-12-05 — the user's brief gave every approval in advance
([P-D5](plans/decisions.md), [P-D7](plans/decisions.md)) · built in the detached worktree `meepzo-be-wt-reconnect`
from `96426e85`

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The regression tests first, red today | `automation-run.service.db.unit.test.ts` › "her answer while the run waits for `any` after an `unknown` question (fix-unknown-question-reask B6)": AC-1 (TB-39) her valid phone taken — no second ask, `phone_received` once, the question's late `sent` changes nothing, the run completes; AC-1 her valid email the same; AC-2 invalid text re-asks as before (`phone_asks` 2). `instagram-outgoing-message.proved-sent.db.unit.test.ts` (fence off and on): B5 the echo of a re-opened `waiting` phone question — fence off `confirmed` (row `sent` with the echo's id, `not_before` cleared, the run told `sent` once, one thread copy), fence on `held` then net 3 settles it; a never-sent `waiting` row (`asks` 0) is still `none`; a re-opened row among two candidates is `in_flight` (fence off) | none | — | P-D1–P-D4 | the iteration's one commit | Claude (go given in advance) |
| R2 | B6 | `AutomationRunService.answerWaitingRun` `case 'any'` → `takeAnswerAfterUnknownAsk` (the step's question part by `QUESTION_PART_OF_STEP`, the question on, `saveQuestionAnswer` → valid: `recordAcceptedAnswer`, `proceed` to the next stage, `run_continued`; invalid / other step / question off → `null`, the D17 re-ask as before); doc comments, `automation-run.overview.md` | none | — | P-D1 | the iteration's one commit | Claude (go given in advance) |
| R3 | B5 | `listUnconfirmedDirectMessagesSince` also lists `waiting` with `asks > 0` (still no Meta id, in the window); `matchEchoedMessage` (fence off): exactly one re-opened row → `markWaitingSent` (guarded by `waiting`; a claim that won first → `in_flight`) + `reportProvedSent` → `confirmed`; a re-opened row among several → `in_flight`. Doc comments (`markWaitingSent`, the intake's `takeInOwnerEcho`), `instagram-outgoing-message.overview.md`, `instagram-sending.overview.md` | none | — | P-D2, P-D3 | the iteration's one commit | Claude (go given in advance) |
| R4 | Acceptance and close | `plans/acceptance.md` filled; the gates below; Status `done`, then `frozen`; the change staged, the commit message in a file | the full Close (`pnpm ci:local --selected`, `pnpm sonar:scan`, `/be-pre-merge-review`, `iteration:test-report`) not run — the brief's gate list | P-D7 | P-D7 | the iteration's one commit | — |

## Verification

All runs in the worktree's own test lane (`pnpm test:lane`: its own test databases and Redis database 1 — never the
live `meepzo` / `meepzo_ti` databases). The proof rows were read only (`meepzo_ti`, run 129788, row 288424, 5 Dec
04:21–04:22Z).

| # | Test | Command | Result |
| --- | --- | --- | --- |
| 1 | Red proof — the new cases on the old code (tests written, source still at `96426e85`) | `vitest run --project unit-db` on the two files, `-t "fix-unknown-question-reask\|never-sent\|two candidates"` | **red as expected: 4 failed, 5 passed** — B6 AC-1 phone and email `expected null to be '+14155550123'` / `'jordan@example.com'` (the answer lost, the question asked again); B5 fence off `expected 'none' to be 'confirmed'`; the two-candidate case `expected 'confirmed' to be 'in_flight'`. Green before and after: B6 AC-2 (unchanged re-ask), B5 fence on (`held` → net 3), the never-sent row (`none`) |
| 2 | Static | `pnpm lint`, `pnpm typecheck`, `pnpm tsdoc:check`, markdownlint on the changed docs | clean (two Biome line-wraps fixed); TSDoc 0 / 0; 0 markdown issues |
| 3 | Green — the new and nearby cases | the same two files, `-t` with the B6 / B5 names, `fix-late-send-proof`, `fix-early-question-answer`, `D17`; `--hookTimeout=600000` | **23 passed** (448 s). Two earlier tries failed every case in `beforeEach` — the test wipe's `TRUNCATE` timed out (`Hook timed out in 60000ms`, then `55P03` lock timeout) while the host's load average was 450–590 from the live test round on the same Postgres; no assertion failed. The longer hook timeout let the wipe finish |
| 4 | The gates, once at the end | `pnpm test:lane -- vitest run --project global --project unit --project unit-db --project integration --maxWorkers=4 --hookTimeout=600000 --testTimeout=600000` on `object-params.global.test.ts`, `automation/automation-run/`, `instagram-sending/`, `instagram-conversation/` and the webhook intake files (`instagram-webhook-intake.processor.unit` / `.db.unit`, `instagram-webhook-hygiene.db.unit`) | **100 files: 99 passed, 1 failed; 947 tests passed, 1 failed, 2 skipped** (1,457 s). Object-params green; every new case green. The one failure is outside the change: `instagram-send-lane.service` "ends a lane's open stop row…" — two stop rows in swapped order, the known flake recorded in fix-late-send-proof |
| 5 | Re-run of the failing file alone | the same lane, `instagram-send-lane.service.db.unit.test.ts` | **8 / 8 passed** |

## Standing deviations

None. Built behaviour touched: D17 / AU25 — at an email or phone question her valid answer at the wait for `any` is now
taken instead of the step being sent once more (P-D1); WH10 / SN4 — the fence-off echo match now also proves a row
her next action re-opened to `waiting` (P-D2).

## Revisions to upcoming rows

None.

## Summary

After a question's send ends `unknown` and the run waits for `any`, her valid email or phone is taken as her answer —
the question is not asked again and her answer is not lost (B6, TB-39). The late echo of a step her next action
re-opened to `waiting` now settles that row `sent` with the echo's id — the re-ask is not sent and the echo is never
stored as a message the owner typed, so her conversation is no longer taken over by the Instagram app for 24 hours
(B5). Invalid text keeps the D17 re-ask; the fence-on path is unchanged. No migration, no route change.

Follow-ups (not built): a re-ask already sent with its own id before the old echo (fence off) — P-D8; a tap-proved
follow ask re-asked, then its old echo — P-D9; the settled re-ask still counted in `phone_asks` — P-D10; run 129788,
row 288424 and the taken conversation in `meepzo_ti` stay as they are (no data repair).

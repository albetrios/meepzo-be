# KICKOFF — fix-store-lock-order-2026-12-07-kqxa

## 1. Header

Iteration `fix-store-lock-order-2026-12-07-kqxa` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `dc23a69e803f`) · Schema-routes — ·
2026-12-07.

## 2. Goal and scope

Two webhook deliveries of one Instagram account can no longer deadlock each other in the store unit. Every delivery
takes its locks in one order: **its event keys, then its account row**.

Today the order is ① account row (the seen mark, the hand-off fact) → ② keys → ③ account row. Delivery A holds the
row from ① and waits for a key in ②. Delivery B holds that key and waits for the row in ③. Postgres kills one of them
with `40P01`, and fix-webhook-deadlock-answer's retry hides it ([BRIEF](intake-files/BRIEF.md) › Why).

- **In scope:** route 61's store unit (`InstagramWebhookService.storeEntryEvents`). The seen mark
  (`recordMessagesWebhookSeen`) and the hand-off fact (`recordHandoffNotices`) move to after the store function
  (`recordReceivedEvents`), in the same unit. The rest of the scope: the TSDoc of the unit and of the class's
  failure-mode notes, `instagram-webhook.overview.md` (the order), and the regression tests (red today).
- **Out of scope:** the partition upkeep's own inversion with the store ([P-D4](plans/decisions.md), its own iteration
  next). Also out: fix-webhook-deadlock-answer's retry and `503` (kept, [P-D7](plans/decisions.md)), the error
  handler, migrations, schema, routes' answers, workers, the frontend.

## 3. Locked decisions

- Option U, keys → account row ([P-D1](plans/decisions.md)). The upkeep inversion is out of scope
  ([P-D4](plans/decisions.md)). Lite, backend only, branch `feat/instagram-automation`, brief
  ([P-D5](plans/decisions.md)).
- No push. No commit without the user's explicit OK ([P-D2](plans/decisions.md)).
- **Test selection rule** for every row, the Close and step 8: numbered table → the user picks → run only those → each
  skip gets a one-line risk ([P-D3](plans/decisions.md)).

## 4. Features and order

One flow. R1 (tests, red) → R2 (the move, green) → R3 (docs) → R4 (close, freeze) → step 8 (automated re-test).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests first. **Unit** (`instagram-webhook.service.unit.test.ts`): the account writes (`recordMessagesWebhookSeen`, `recordRoutingOwnedElsewhere`) are called after `recordReceivedEvents` (`invocationCallOrder`). An entry with no new event still writes them. **Integration** (`instagram-webhook.integration.test.ts`, HTTP, real database): two concurrent deliveries of one account with a barrier before A's key locks (P-D8). Expect both `200`, the shared event stored once, no lock retry. Run red on today's code first | flow | — | be-test-generator | AC-1, AC-2, AC-3 | Claude | done |
| R2 | The fix: move the two calls in `storeEntryEvents` to right after `recordReceivedEvents` returns, same unit, same order ([P-D6](plans/decisions.md)). Update the TSDoc of `storeEntryEvents` and the class `@remarks` (the steps' order). No other change | change | R1 | `/be-build-requirement` (be-tsdoc-export-guard, be-change-completeness-guard) | AC-1–AC-3, AC-5 | Claude | done |
| R3 | Docs: `instagram-webhook.overview.md` (lines 155–165: the seen mark and the hand-off fact are written after the store, the one lock order), plus a grep for other mirrors of the order (`src/FLOWS.md`, `instagram-account.overview.md`) | change | R2 | be-overview-doc-maintainer, be-system-narrative-maintainer | — | Claude | done |
| R4 | Close and freeze: the Close gates under the Test selection rule (`pnpm ci:local --selected`, the application-role tests, `pnpm sonar:scan`: their tests listed first, only the picked run), `/be-pre-merge-review`, `plans/acceptance.md`, `AS-BUILT.md`, `pnpm iteration:test-report`, `done`, `frozen`, the commit message in a file (no commit, no push) | flow | R1–R3 | be-kickoff-iteration › Close | AC-1–AC-5 | Claude | done |
| S8 | Step 8, automated re-test on the frozen version: the bug test (AC-2's race) + the webhook replay through the running API and worker (P-D9: database values) + the neighbouring tests, all under the Test selection rule. A failure goes back to step 2 with the new proof | flow | R4 | bug fix process v4, step 8 | AC-4, S8-1–S8-3 | Claude | done |

## 6. Requirements index

`flow.store-lock-order`: AC-1–AC-5 and S8-1–S8-3. Each row is in [`plans/acceptance.md`](plans/acceptance.md). There
is no table, route or background work change, so there are no change files (`db-changes.md`, `route-changes.md`,
`worker-changes.md`). Route 61 keeps its path, schema and answers.

## 7. Open AMBER items

P-D6 (the calls stay in the unit), P-D7 (the retry is kept), P-D8 (red signal = a lock retry, not the status), P-D9
(the step 8 replay shape). See [`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a: Baseline `none`. This changes the order built by feat-automation-health (AH3/AH4, the seen mark at the unit's
start) and feat-never-silent RG3 (the hand-off fact). Their behaviour is kept and only the order moves. Recorded in
`AS-BUILT.md`.

## 9. Definition of done

Every ROUTE row `done`, `plans/acceptance.md` filled (S8 rows included), `AS-BUILT.md` with its rows, the tests the
user picked and skipped, and verification. The Close gates green for the picked tests, with a risk line per skip.
`plans/test-report.md` written. Status `done`, then `frozen`. Changes left in the working tree with the commit message
in a file. No commit, no push.

## 10. Verification

Brief mode: the `BRIEF.md` acceptance criteria (AC-1–AC-5) plus bug fix process v4 step 8 (S8-1–S8-3). The change
touches `src/domains/app/sub-domains/instagram-webhook/` and docs only, nothing on the escalation list, so the full
suite is never needed. `pnpm test:select` proposes the reachable tests. Every run is offered as a numbered table first
and only the user's picks run ([P-D3](plans/decisions.md)). `pnpm test:global` is always offered. The new cases run
red on the old code, then green. The Close writes `plans/test-report.md` with the pick and the skips.

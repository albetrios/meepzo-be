# fix-late-send-proof-2026-12-05-ddcw — as built

Baseline: none · KICKOFF.md go (lite) 2026-12-05 — the user's brief gave every approval in advance
([P-D4](plans/decisions.md), [P-D6](plans/decisions.md)) · built in the detached worktree `meepzo-be-wt-reconnect`
from `9c629727`

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The regression tests first, red today | `automation-run.service.db.unit.test.ts` › "a late proof after an `unknown` (fix-late-send-proof)": B1 the last list message's late `sent` completes the run; B1 a late `failed` / another step's `sent` leave it at `any`; B2 an `unknown` hello proved and tapped is saved once. `instagram-outgoing-message.proved-sent.db.unit.test.ts` (fence off and on): B2 her tap tells the run (the old "the run is not told" case rewritten; the two tap + id / echo cases now expect the one report by the tap); B3 "an echo processed 23 minutes late is matched by its own time". `instagram-webhook-intake.processor.unit.test.ts`: the echo passes `echoOccurredAt` (its `occurred_at`), the tap passes the scope | the B3 case first broke on the table's `updated_at >= created_at` check — its setup moves `created_at` back too | — | P-D1–P-D3 | the iteration's one commit | Claude (go given in advance) |
| R2 | B1: `applyResult` takes a `sent` for the pending step of a run waiting `any` | `AutomationRunService.applyResult`: `isProvedAfterUnknown` (`waiting` + `waiting_for` `any` + `sent`) passes the open-run guard; `isPendingStep` still decides the step; doc comments on `applyResult` and `recordMessageResult` | none | — | P-D1 | the iteration's one commit | Claude (go given in advance) |
| R3 | B2: the tap's proof tells the run | `markTappedMessageSent({ scope, … })` reports to the run; `reportProvedSent`'s `scope` is no longer nullable (every proof now tells the run); the intake's `readTapBeforeEngine` passes `context.scope`; `instagram-fast-lane.service.db.unit.test.ts` passes the scope; `instagram-sending.overview.md` | `reportProvedSent`'s `null`-scope branch removed — it had no other caller | simpler, one rule for every proof | P-D2 | the iteration's one commit | Claude (go given in advance) |
| R4 | B3: the echo window from the echo's own time | `matchEchoedMessage({ echoOccurredAt })` → `echoWindowEndOf` (the echo's time, never later than now; absent → now) for the fence-off `updated_at` window and, passed on, the fence-on fingerprint window (`matchEchoByFingerprint({ echoOccurredAt })`); `takeInOwnerEcho` passes `prepared.occurredAt`; the constant's comment | none — the held-echo duty (`settleHeldEcho`) and net 3 keep their windows | out of scope | P-D3 | the iteration's one commit | Claude (go given in advance) |
| R5 | Acceptance and close | `plans/acceptance.md` filled; the gates below; Status `done`, then `frozen`; the change staged, the commit message in a file | the 3 load flakes recorded, not fixed (outside the change); the full Close (`pnpm ci:local --selected`, `pnpm sonar:scan`, `/be-pre-merge-review`, `iteration:test-report`) not run — the brief's gate list | P-D6 | P-D6 | the iteration's one commit | — |

## Verification

All runs in the worktree's own test lane (`pnpm test:lane`: its own test databases and Redis database 1 — never the
live `meepzo` / `meepzo_ti` databases). The proof rows were read only (`meepzo_ti`, 4 Dec 22:52–23:15Z).

| # | Test | Command | Result |
| --- | --- | --- | --- |
| 1 | Red proof — the engine cases on the old code | `vitest run --project unit-db automation-run.service.db.unit.test.ts -t "late proof after"` | **red as expected**: B1 `expected { … } to match object { status: 'completed', … }` (the run stayed `waiting`/`any`); B2 `expected [ 'hello', 'hello' ] to have a length of 1 but got 2` (the duplicate); the B1 negative case green (unchanged behaviour) |
| 2 | Red proof — proved-sent and intake on the old code | `vitest run --project unit-db --project unit` (the two files) | **red as expected**: the tap cases `expected "vi.fn()" to be called 1 times, but got 0 times` (fence off and on); the intake echo case (no `echoOccurredAt`) and the tap cases (no `scope`) |
| 3 | Red proof — B3 with B1 and B2 fixed, B3 not yet | the engine, proved-sent and intake files | **3 failed / 124 passed**: B3 `expected 'none' to be 'confirmed'` (fence off and on), the intake echo case; every B1 / B2 case green |
| 4 | Static | `pnpm lint`, `pnpm typecheck`, `pnpm tsdoc:check`, markdownlint on the changed docs | clean (typecheck first caught the fast-lane test's tap call without `scope` — fixed); TSDoc 0 / 0; 0 markdown issues |
| 5 | The gates, once at the end | `pnpm test:lane -- vitest run --project global --project unit --project unit-db --project integration` on `object-params.global.test.ts` and the `instagram-sending/`, `automation/automation-run/`, `instagram-webhook/` folders | **106 files: 103 passed, 3 failed; 1227 tests passed, 3 failed, 2 skipped** (4,489 s). Object-params 2 / 2; every new and changed case green. The 3 failures are outside the change and fail under the host's load (the live test copy was running a round on the same Postgres): `instagram-missed-comment-sweep-duty` (its 6,000-account fixture `INSERT` hit the statement timeout before the duty ran), `instagram-send-lane.service` "ends a lane's open stop row…" (two stop rows of one millisecond in swapped order — the known flake from fix-too-fast-group-ladder), the webhook receiver's 1,000-entry delivery (6.1 s against a 5 s limit) |
| 6 | Re-run of the 3 failing files alone | the same lane, the three files | **66 / 67**: the lane and receiver cases green; the sweep fixture's 6,000-row `INSERT` timed out again (setup, before any code this change touches) |

## Standing deviations

None. Built behaviour touched: D17 / AU25 — a run waiting for `any` now leaves it on that step's late proof (P-D1);
fix-instagram-automation-test-run SN4 — her tap's proof now tells the run (P-D2); WH10 / P62 — the echo window ends at
the echo's own time (P-D3).

## Revisions to upcoming rows

None.

## Summary

After a send times out (`unknown`) and the run waits for `any` (D17), a late proof that it went out — Meta's id, the
echo or her tap — now moves the run on as a `sent` would. Her tap on the very message that timed out tells the run
first, so the engine takes the tap as the answer to a sent message instead of sending that step again (the TB-25
duplicate). An echo is matched within the window counted back from its own time, so a webhook backlog no longer stores
our own echo as an owner-typed message with a 6-hour quiet time (TB-29). No migration, no route change.

Follow-ups (not built): the public reply / hide after a first DM proved late (P-D8); the nudge saved and at once
cancelled when a tap proves a she-messaged-first hello (P-D9); the TB-25 / TB-29 rows left in `meepzo_ti` stay as
they are (no data repair).

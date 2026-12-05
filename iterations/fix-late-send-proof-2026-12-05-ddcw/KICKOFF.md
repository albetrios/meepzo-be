# KICKOFF — fix-late-send-proof-2026-12-05-ddcw

## 1. Header

Iteration `fix-late-send-proof-2026-12-05-ddcw` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `129878c2dc36`) · Schema-routes — · 2026-12-05.

## 2. Goal and scope

After a send times out (`unknown`), a late proof that it went out moves its run on and is never followed by a second
send; the echo that proves it is matched by its own time.

- **B1** — `AutomationRunService.applyResult` (`automation-run.service.ts:2860-2865`) takes a `sent` for the step a run
  waits at with `waiting_for` `any` ([P-D1](plans/decisions.md)).
- **B2** — `InstagramOutgoingMessageService.markTappedMessageSent` (`instagram-outgoing-message.service.ts:453`) takes
  the intake's scope and tells the run; the intake's `readTapBeforeEngine` passes it ([P-D2](plans/decisions.md)).
- **B3** — `matchEchoedMessage` / `matchEchoByFingerprint` take `echoOccurredAt`; the window ends at the echo's own
  time; the intake's `takeInOwnerEcho` passes `prepared.occurredAt` ([P-D3](plans/decisions.md)).
- Out of scope: the outbound timeout; the public reply / hide after a late-proved first DM ([P-D8](plans/decisions.md));
  a tap while the row is still `sending`; the held-echo duty's window; any migration, route or screen.

## 3. Locked decisions

- B1 option A, B2 option A, B3 option A ([P-D1–P-D3](plans/decisions.md)).
- Lite, backend only, detached worktree `meepzo-be-wt-reconnect` at `9c629727` ([P-D4](plans/decisions.md)).
- Staged, not committed; no push, no PR ([P-D5](plans/decisions.md)); the brief's gate list ([P-D6](plans/decisions.md)).

## 4. Features and order

One flow: a late proof after an `unknown`. R1 (the regression tests, red) → R2 (B1) → R3 (B2) → R4 (B3) → R5 (close).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The regression tests first, red on today's code: the engine (`automation-run.service.db.unit.test.ts`) — B1 late `sent` completes the run, other step / `failed` do nothing; B2 an `unknown` hello proved and tapped is never saved again. The proved-sent file — B2 her tap tells the run; B3 an echo 23 minutes late matched by its own time (fence off and on). The intake unit file — the tap passes the scope, the echo passes its time | flow | — | `/be-build-requirement` (be-test-generator) | AC-1–AC-3 | Claude | done |
| R2 | B1: `applyResult` takes a `sent` for the pending step of a run waiting `any`; doc comments | change | R1 | `/be-build-requirement` (be-tsdoc-export-guard) | AC-1 | Claude | done |
| R3 | B2: `markTappedMessageSent({ scope, … })` reports to the run; the intake passes `context.scope`; doc comments, `instagram-sending.overview.md` | change | R2 | `/be-build-requirement` (be-tsdoc-export-guard) | AC-2 | Claude | done |
| R4 | B3: `echoOccurredAt` on `matchEchoedMessage` (both paths); the intake passes `prepared.occurredAt`; doc comments, the constant's comment | change | R1 | `/be-build-requirement` (be-tsdoc-export-guard) | AC-3 | Claude | done |
| R5 | Acceptance and close — `plans/acceptance.md`, the gates (`pnpm lint`, `pnpm typecheck`, the one-options-object rule, the new and nearby suites), `done`, `frozen` | flow | R2–R4 | — | AC-4 | Claude | done |

## 6. Requirements index

`flow.late-send-proof` — the only requirement; each `BRIEF.md` acceptance criterion is one row of
[`plans/acceptance.md`](plans/acceptance.md).

## 7. Open AMBER items

P-D7 (B2's hypothesis checked — the re-ask path), P-D8 (public reply after a late-proved first DM — left), P-D9 (the
nudge saved then cancelled) — [`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`. Touches built behaviour of D17 / AU25 (an `unknown` waits for `any`): a late proof of that step
now moves the run on; and of fix-instagram-automation-test-run SN4 ("the run is not told" for her tap). Recorded in
`AS-BUILT.md`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its rows and verification; `pnpm lint`,
`pnpm typecheck`, the one-options-object rule and the selected tests green; Status `done`, then `frozen`; the change
staged for one local commit.

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria (AC-1–AC-4). The change touches the automation-run service, the
outgoing-message service and the webhook intake processor — no schema, no route. Tests: each new case red on the old
code, then green; the automation-run, instagram-sending, outgoing-message and webhook unit / unit-db / integration
files.

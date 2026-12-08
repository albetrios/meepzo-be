# KICKOFF — fix-late-proof-public-reply-2026-12-06-voby

## 1. Header

Iteration `fix-late-proof-public-reply-2026-12-06-voby` · Process **lite** · Mode initial · Baseline `none` · Intake
mode `brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `ca129b33acd3`) · Schema-routes — ·
2026-12-06.

## 2. Goal and scope

A comment's first DM that came back `unknown` and is proved `sent` late gets its public reply and hide, once; a later
DM proved late never makes them.

- **B8** — `AutomationRunService.applyBlockingResult` (`automation-run.service.ts` ~3104–3131) also makes the public
  reply and hide (`makePublicReplyAndHide`) when a `sent` resumes the run from the `unknown` of its first DM: the run
  waits for `any` and its `direct_message_sent_at` is its `waiting_since_at` ([P-D1](plans/decisions.md)). Revises
  fix-late-send-proof-2026-12-05-ddcw P-D8 ([P-D2](plans/decisions.md)).
- Out of scope: D17's re-ask of an `unknown` first DM ([P-D5](plans/decisions.md)); the `unknown` itself;
  `direct_message_sent_at`'s meaning; a repair of the TB-42 rows; any migration, route or screen.

## 3. Locked decisions

- B8 option A ([P-D1](plans/decisions.md)); P-D8 of fix-late-send-proof revised ([P-D2](plans/decisions.md)).
- Lite, backend only, detached worktree `meepzo-be-wt-b8` at `22b1e2b1`; one local commit, no push, no PR, no branch
  ([P-D3](plans/decisions.md)); the brief's gate list ([P-D4](plans/decisions.md)).

## 4. Features and order

One flow: the first DM's late proof of a comment run. R1 (the regression tests, red) → R2 (B8) → R3 (close).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The regression tests first, red on today's code (`automation-run.service.db.unit.test.ts`, a new describe "a comment's first DM proved `sent` late (fix-late-proof-public-reply B8)"): the hello `unknown` → proved `sent` → one reply and one hide; a hello `sent` at once → the same (unchanged); `unknown` → late `failed` → nothing; a second proof → still one; message 1 `unknown` → proved → no second reply | flow | — | `/be-build-requirement` (be-test-generator) | AC-1–AC-5 | Claude | done |
| R2 | B8: `applyBlockingResult` — `isFirstDirectMessageProvedLate` beside `isFirstDirectMessage`; `makePublicReplyAndHide` when either holds on a comment run; doc comments (`applyBlockingResult`, `makePublicReplyAndHide`, the service header's step line) | change | R1 | `/be-build-requirement` (be-tsdoc-export-guard) | AC-1–AC-5 | Claude | done |
| R3 | Acceptance and close — `plans/acceptance.md`, the gates (`pnpm lint`, `pnpm typecheck`, the one-options-object rule, the new and nearby suites), `done`, `frozen`, one local commit | flow | R2 | — | AC-6 | Claude | done |

## 6. Requirements index

`flow.late-proof-public-reply` — the only requirement; each `BRIEF.md` acceptance criterion is one row of
[`plans/acceptance.md`](plans/acceptance.md).

## 7. Open AMBER items

P-D5 (D17's re-ask of an `unknown` first DM — left), P-D6 (an `unknown` with its input kept — unchanged) —
[`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`. Touches built behaviour of AU24 (the public reply / hide after the first DM is `sent`: now
also after its late proof) and of fix-late-send-proof P-D8 (revised). Recorded in `AS-BUILT.md`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its rows and verification; `pnpm lint`,
`pnpm typecheck`, the one-options-object rule and the selected tests green; Status `done`, then `frozen`; one local
commit on the detached HEAD.

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria (AC-1–AC-6). The change touches the automation-run service only — no
schema, no route. Tests: each new case red on the old code where it shows the bug, then green; the automation-run,
instagram-sending and outgoing-message unit / unit-db files.

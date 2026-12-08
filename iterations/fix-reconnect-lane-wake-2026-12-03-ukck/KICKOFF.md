# KICKOFF — fix-reconnect-lane-wake-2026-12-03-ukck

## 1. Header

Iteration `fix-reconnect-lane-wake-2026-12-03-ukck` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `2be09187542c`) · Schema-routes — · 2026-12-03.

## 2. Goal and scope

A revoked Instagram account that the owner connects again through the Meta login and the account picker (route 3)
sends again with no manual step: the pick's commit wakes its four send lanes, the way the login's own reconnect
(MC6) already does for an account that was never revoked.

- In scope: the pick's commit (`ChannelConnectionService.commitPick`) calls the lane port's `endLoginStops` for each
  account it brings back from `revoked`; its TSDoc and the port's wording; the regression test (red today) and a
  second case with a leftover `login_expired` stop.
- Out of scope: the repair jobs, the resume route, the login's own reconnect, route shapes, schema, migrations, the
  frontend ([P-D1](plans/decisions.md), [P-D4](plans/decisions.md)).

## 3. Locked decisions

- Fix option A: the pick wakes a revived account's lanes with `endLoginStops` ([P-D1](plans/decisions.md)).
- Lite, backend only, built in a detached worktree of `feat/instagram-automation` at `3bc27095` ([P-D2](plans/decisions.md)).
- One local commit, no push, no PR ([P-D3](plans/decisions.md)).
- Only a revived account is woken; a brand-new account's fresh lanes are left alone ([P-D5](plans/decisions.md)).

## 4. Features and order

One flow: the pick. R1 (the regression test, red) → R2 (the fix, green) → R3 (close).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The regression test first, in `channel-connection.integration.test.ts` › "Disconnect business": connect → disconnect → connect again through the login and the picker → the four lanes `ready`, no stop (red today: four `stopped` lanes); a second case with a `login_expired` stop held at disconnect | flow | — | `/be-build-requirement` (be-test-generator) | AC-1, AC-2 | Claude | done |
| R2 | `commitPick`: for each picked account whose existing row was `revoked`, `lanePort.endLoginStops` right after `createLanesForAccount`, in the same commit; TSDoc of `commitPick`, the port's `createLanesForAccount` / `endLoginStops` and the lane service's `createLanesForAccount` | change | R1 | `/be-build-requirement` (be-tsdoc-export-guard) | AC-1, AC-2, AC-3 | Claude | done |
| R3 | Acceptance and close — `plans/acceptance.md`, the gates (`pnpm lint`, `pnpm typecheck`, the new and nearby tests), `done`, `frozen` | flow | R1, R2 | — | AC-1–AC-4 | Claude | done |

## 6. Requirements index

`flow.pick-wakes-revived-lanes` (RC-1 in [`plans/route-changes.md`](plans/route-changes.md)) — the only requirement;
each `BRIEF.md` acceptance criterion is one row of [`plans/acceptance.md`](plans/acceptance.md).

## 7. Open AMBER items

P-D4 (no repair duty), P-D5 (revived accounts only) — [`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`. Touches built behaviour of feat-instagram-dm-sending MC7 (the pick: "a reconnect or a pick back
keeps the rows it has") — the rows are still kept; they are now also woken. Recorded in `AS-BUILT.md`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its rows and verification; `pnpm lint`,
`pnpm typecheck` and the selected tests green; Status `done`, then `frozen`; one local commit.

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria (AC-1–AC-4). The change touches only
`src/domains/app/sub-domains/channel-connection/` (one service, its types, one test file) and the TSDoc of
`instagram-send-lane.service.ts` — nothing on the escalation list, so no full suite. Tests: the new cases red on the
old code, then green; the whole `channel-connection.integration.test.ts`, the lane service unit file and the
instagram-sending integration file.

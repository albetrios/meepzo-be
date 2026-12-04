# KICKOFF — fix-too-fast-group-ladder-2026-12-04-wsqa

## 1. Header

Iteration `fix-too-fast-group-ladder-2026-12-04-wsqa` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `7555686603cc`) · Schema-routes — · 2026-12-04.

## 2. Goal and scope

When one send answer stops a group of lanes, the shared `stop_until` takes the ladder step of the highest
`stop_count` among the group's lanes that already hold this same reason, so a lane that already had the stop gets
its next step (plan §33.1 "one step longer each time"; §30.14 rule 3 "for the same time too").

- In scope: `InstagramSendCoreService.startStop`'s lane-stop branch (`instagram-send-core.service.ts:2414-2418`); its
  comment; the regression test in `instagram-send-core.service.db.unit.test.ts` (red today).
- Out of scope: the `stop_count` reset timing ([P-D7](plans/decisions.md)); the ×2 and Retry-After rules
  ([P-D5](plans/decisions.md)); the test send's extended stop; any migration, route or screen.

## 3. Locked decisions

- Fix option A: the highest same-reason `stop_count` of the group ([P-D1](plans/decisions.md)), for every reason
  ([P-D4](plans/decisions.md)).
- Lite, backend only, detached worktree `meepzo-be-wt-reconnect` at `b4729fc3` ([P-D2](plans/decisions.md)).
- Staged, not committed; no push, no PR ([P-D3](plans/decisions.md)).

## 4. Features and order

One flow: a lane group's stop. R1 (the regression test, red) → R2 (the fix, green) → R3 (close).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The regression test first: `instagram-send-core.service.db.unit.test.ts` — broadcast holds `too_fast` count 1; a slow-lane 613 stops slow and broadcast for 30 minutes, counts 1 and 2; a fresh group takes 15 minutes | flow | — | `/be-build-requirement` (be-test-generator) | AC-1, AC-2 | Claude | done |
| R2 | `startStop`: the step from the highest same-reason `stop_count` among the group's lanes; comment | change | R1 | `/be-build-requirement` (be-tsdoc-export-guard) | AC-1, AC-2 | Claude | done |
| R3 | Acceptance and close — `plans/acceptance.md`, the gates (`pnpm lint`, `pnpm typecheck`, the one-options-object rule, the new and nearby tests), `done`, `frozen` | flow | R2 | — | AC-1–AC-3 | Claude | done |

## 6. Requirements index

`flow.group-stop-ladder-step` — the only requirement; each `BRIEF.md` acceptance criterion is one row of
[`plans/acceptance.md`](plans/acceptance.md).

## 7. Open AMBER items

P-D4 (every reason, not only `too_fast`), P-D5 (×2 rule kept; plan line 3407 reads wider) —
[`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`. Touches built behaviour of feat-instagram-dm-sending 6.A.10 / §30.14 rule 3 — a group stop's
time now follows the group's furthest lane. Recorded in `AS-BUILT.md`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its rows and verification; `pnpm lint`,
`pnpm typecheck`, the one-options-object rule and the selected tests green; Status `done`, then `frozen`; the change
staged for one local commit.

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria (AC-1–AC-3). The change touches only
`src/domains/app/sub-domains/instagram-sending/` (the core service, one test file) — nothing on the escalation list,
no schema, no route. Tests: the new case red on the old code, then green; the core service, lane service, error util,
repair and broadcast-lane unit files; the instagram-sending integration file.

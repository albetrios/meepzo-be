# KICKOFF — fix-inbound-flood-window-2026-12-03-vpqw

## 1. Header

Iteration `fix-inbound-flood-window-2026-12-03-vpqw` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `1c21382ba1c6`) · Schema-routes — · 2026-12-03.

## 2. Goal and scope

The inbound flood rule counts only her message events saved up to and including the one being judged, always — not
only with `SCALED_SWEEPS_ENABLED` — and orders the events saved in one instant by id, so her first 20 message events
of a minute are never `flood` (fake test TS-35).

- In scope: the intake processor's flood count call (always `before: created_at + 1 ms` and `upToEventId: event.id`);
  the repository's and service's `countContactMessageEventsSince` gain the inclusive id bound; TSDoc; `src/FLOWS.md`'s
  flood line; the regression tests (red today).
- Out of scope: the limit's value, the other `SCALED_SWEEPS_ENABLED` behaviours, comments, schema, migrations, the
  receiver, routes, the frontend ([P-D4](plans/decisions.md)).

## 3. Locked decisions

- Fix option B: the window always ends at the event, by save time and id ([P-D1](plans/decisions.md)).
- Lite, backend only, the same detached worktree, stacked on the uncommitted fix-private-reply-person-gap change
  ([P-D2](plans/decisions.md)).
- Local commit only, no push, no PR ([P-D3](plans/decisions.md)).

## 4. Features and order

One flow: the intake's flood check. R1 (regression tests, red) → R2 (the fix, green) → R3 (close).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The regression tests first, in `instagram-webhook-intake.processor.db.unit.test.ts`: 26 of her DMs saved before intake — flag off, saved one after another; flag on, saved in one instant — events 1–20 `processed`, 21–26 `flood` (red today: all `flood`); the repository's count with the id bound | flow | — | `/be-build-requirement` (be-test-generator) | AC-1, AC-2 | Claude | done |
| R2 | `processInstagramWebhookIntakeJob`'s flood read always passes `before` and `upToEventId`; `countContactMessageEventsSince` (repository, service) takes `upToEventId` (`id <= it`); TSDoc; `src/FLOWS.md` | change | R1 | `/be-build-requirement` (be-tsdoc-export-guard) | AC-1–AC-3 | Claude | done |
| R3 | Acceptance and close — `plans/acceptance.md`, the gates (`pnpm lint`, `pnpm typecheck`, the new and nearby tests), `done`, `frozen` | flow | R1, R2 | — | AC-1–AC-4 | Claude | done |

## 6. Requirements index

`flow.flood-window-ends-at-event` — the only requirement; each `BRIEF.md` acceptance criterion is one row of
[`plans/acceptance.md`](plans/acceptance.md). No route, table or worker change (no change files).

## 7. Open AMBER items

P-D4 (a race between two deliveries' inserts may leave one of her events out of the other's count), P-D5 (the flag's
description is unchanged) — [`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`. Touches built behaviour of fix-dm-engine-hardening WH1 (the window's end was behind
`SCALED_SWEEPS_ENABLED`): it is now always on and also bounded by id. Recorded in `AS-BUILT.md`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its rows and verification; `pnpm lint`,
`pnpm typecheck` and the selected tests green; Status `done`, then `frozen`; one local commit.

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria (AC-1–AC-4). Touches only `src/domains/app/sub-domains/instagram-webhook/`
(the intake processor, the event repository and service, tests) and one line of `src/FLOWS.md` — nothing on the
escalation list, so no full suite. Tests: the new cases red on the old code, then green; every instagram-webhook unit
and integration file.

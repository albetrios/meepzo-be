# KICKOFF — fix-stop-history-replace-2026-12-04-vonz

## 1. Header

Iteration `fix-stop-history-replace-2026-12-04-vonz` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `6ef034e8799f`) · Schema-routes — · 2026-12-04.

## 2. Goal and scope

When a send lane takes a new stop of the same group (the ladder's next step), its open row in
`app.instagram_send_stops` ends at the moment the new row starts, so the stops history shows each stop's real end
(SN13). The owners' "stop over 1 hour" email keeps today's timing.

- In scope: `InstagramSendLaneService.startLaneStop` ends the replaced rows before it inserts the new ones;
  `InstagramSendStopRepository.endOpenStops` takes an optional lane filter; `decideOwnerProblems` (WC-57) joins
  touching or overlapping rows of one account and group; TSDoc; the regression tests (red today).
- Out of scope: a new `ended_by` value, a CHECK change or any migration ([P-D1](plans/decisions.md)); a stronger
  group replacing a weaker one ([P-D4](plans/decisions.md)); repairing rows already written; routes; the frontend.

## 3. Locked decisions

- Fix option A: end the same lanes' open rows of the same group in `startLaneStop`, `ended_by = 'test'`
  ([P-D1](plans/decisions.md)).
- The `long_stop` email reads a joined stop's end ([P-D5](plans/decisions.md)).
- Lite, backend only, detached worktree `meepzo-be-wt-reconnect` at `a5b90b33` ([P-D2](plans/decisions.md)).
- Staged, not committed; no push, no PR ([P-D3](plans/decisions.md)).

## 4. Features and order

One flow: a lane's stop. R1 (the regression tests, red) → R2 (the history fix, green) → R3 (the email join, green) →
R4 (close).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The regression tests first: `instagram-send-lane.service.db.unit.test.ts` — a lane's second `too_fast` stop ends the first row at the new row's start (`test`), `stop_count` 2; an `all` re-stop ends the `all` and lane rows; another group and a some-lanes stop against `all` stay open. `instagram-owner-problem-email.unit.test.ts` — a 15 + 30 + still-on ladder is told an hour after its first start | flow | — | `/be-build-requirement` (be-test-generator) | AC-1, AC-2, AC-3 | Claude | done |
| R2 | `endOpenStops` gains an optional `lanes` filter; `startLaneStop` calls it for the group and the lanes that took the stop (plus `all` when every lane took it) before the insert, in the same unit; TSDoc of both, the schema comment, the overview | change | R1 | `/be-build-requirement` (be-tsdoc-export-guard) | AC-1, AC-2 | Claude | done |
| R3 | `decideOwnerProblems`: rows of one account and group that touch or overlap are one stop — each row's end read as the joined stop's end — before the due check; TSDoc | change | R1 | `/be-build-requirement` | AC-3 | Claude | done |
| R4 | Acceptance and close — `plans/acceptance.md`, the gates (`pnpm lint`, `pnpm typecheck`, the one-options-object rule, the new and nearby tests), `done`, `frozen` | flow | R2, R3 | — | AC-1–AC-4 | Claude | done |

## 6. Requirements index

`flow.stop-replaced-ends-history` (WC-1 in [`plans/worker-changes.md`](plans/worker-changes.md)) — the only
requirement; each `BRIEF.md` acceptance criterion is one row of [`plans/acceptance.md`](plans/acceptance.md).

## 7. Open AMBER items

P-D4 (a stronger group's replacement left as today), P-D5 (the email join) — [`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`. Touches built behaviour of feat-instagram-dm-sending SN13 ("its end sets `ended_at` and
`ended_by`") — a stop replaced by the next of its group now ends at that moment. Recorded in `AS-BUILT.md`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its rows and verification; `pnpm lint`,
`pnpm typecheck`, the one-options-object rule and the selected tests green; Status `done`, then `frozen`; the change
staged for one local commit.

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria (AC-1–AC-4). The change touches only
`src/domains/app/sub-domains/instagram-sending/` (the lane service, the stop repository, the owner-problem email
processor, two test files, the overview) — nothing on the escalation list, no schema, no route. Tests: the new cases
red on the old code, then green; the lane service, core service, owner-problem email, repair and watch unit files;
the instagram-sending integration files and the channel-connection / channel-account files that read the history.

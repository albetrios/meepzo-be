# fix-stop-history-replace-2026-12-04-vonz — as built

Baseline: none · KICKOFF.md go (lite) 2026-12-04 — the user's overnight brief gave every approval in advance
([P-D2](plans/decisions.md), [P-D6](plans/decisions.md)) · built in the detached worktree `meepzo-be-wt-reconnect`
from `a5b90b33`

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The regression tests first | `instagram-send-lane.service.db.unit.test.ts`: "ends a lane’s open stop row when the next stop of its group starts (fix-stop-history-replace AC-1)" — `broadcast` + `fast` `too_fast`, a `slow` `instagram_down`, then `broadcast` + `fast` `too_fast` again: the first two rows ended `test` at the new rows' `started_at`, the `instagram_down` row open, `stop_count` 2; and "an every-lane stop of the group ends the earlier all and lane rows; a some-lanes one leaves all open (AC-2)". Two local operator reads (`readStopHistory` with the times, `readLaneStopCounts`) — the shared `readStopRows` is left as is, since other files compare its rows with `toEqual`. `instagram-owner-problem-email.unit.test.ts`: "tells a ladder of back-to-back stops of one group an hour after its first start (AC-3)" — 15 + 30 ended + one still on → one `long_stop` due an hour after the first start; two back-to-back rows over before the hour → none; another group right after does not join | none | — | P-D1, P-D5 | the iteration's one commit | Claude (overnight go) |
| R2 | `endOpenStops` lane filter; `startLaneStop` ends the replaced rows before the insert | `InstagramSendStopRepository.endOpenStops` takes an optional `lanes` (an empty list ends nothing). `InstagramSendLaneService.startLaneStop`: after the guarded lane update, `endOpenStops({ reasons: [reason], lanes: every lane ? ['all', ...stopped] : stopped, endedBy: 'test' })`, then the inserts — same unit, so `ended_at` (`greatest(started_at, now())`) equals the new rows' `started_at`. TSDoc of both; the schema's comment; `instagram-sending.overview.md` | none — no migration, no CHECK change, no new constant, no route change | — | P-D1, P-D4 | the iteration's one commit | Claude (overnight go) |
| R3 | `decideOwnerProblems` joins touching rows | `withJoinedStopEnds` (module-private): rows of one account and reason, by start, that touch or overlap an earlier one form one stop; each row's `endedAt` is read as that stop's end (open → `null`). `decideOwnerProblems` runs it before `dueProblemOf`; TSDoc | none | — | P-D5 | the iteration's one commit | Claude (overnight go) |
| R4 | Acceptance and close | `plans/acceptance.md` filled; the gates below; `plans/test-report.md` and its log row (`pnpm iteration:test-report --base HEAD`, the change since `a5b90b33`); Status `done`, then `frozen`; the change staged, the commit message in a file | the full Close (`pnpm ci:local --selected`, `pnpm sonar:scan`, `/be-pre-merge-review`) not run — the brief's gate list | P-D6 | P-D6 | the iteration's one commit | — |

## Verification

All runs in the worktree's own test lane (`pnpm test:lane`: its own test databases and Redis database — never the
live `meepzo` / `meepzo_ti` databases).

| # | Test | Command | Result |
| --- | --- | --- | --- |
| 1 | Red proof — the three new cases on the old code (before R2 and R3) | `vitest run --project unit-db --project unit instagram-send-lane.service.db.unit.test.ts instagram-owner-problem-email.unit.test.ts` | **red as expected, 3 failed / 10 passed**: AC-1 — both `too_fast` rows of each lane open; AC-2 — `[fast, null]` where `[fast, test]` expected; AC-3 — no `long_stop` for the ladder |
| 2 | The same two files with the fix | same | **2 files, 13 / 13 passed** |
| 3 | Static | `pnpm lint`, `pnpm typecheck`, `pnpm tsdoc:check`, `vitest run --project global src/tests/global/object-params.global.test.ts` | clean; tsdoc 0 / 0; object-params 2 / 2 |
| 4 | Nearby unit tests: core service, repair, watch, held / idle wake, sending state, serializer, service, the app clean-up, the account tasks | `vitest run --project unit-db --project unit` (11 files) | **11 files, 163 / 163 passed** |
| 5 | Nearby integration and e2e: instagram-sending (+ notices, plan change), channel-account, message access, token check, channel-connection, the reconnect flow, the month limit — every file that reads the stop history | `vitest run --project integration --project e2e` (9 files) | **9 files, 133 / 133 passed**, 198 s |

## Standing deviations

None. Built behaviour touched: feat-instagram-dm-sending SN13 ("its end sets `ended_at` and `ended_by`") — a stop
replaced by the next of its group now ends when the next starts (`test`, P-D1); WC-57's `long_stop` joins touching
rows of one group so its timing is unchanged (P-D5).

## Revisions to upcoming rows

None.

## Summary

A send lane's next stop of the same group (the ladder's next step) now ends the lane's open stop history row in the
same commit, at the moment the new row starts (`ended_by = 'test'`), so the history shows each stop's real end. No
migration, no CHECK change, no route change. Readers checked: the lane rows (ladder `stop_count`, the test send, the
repair duties, the active stop) are untouched; route 63 shows the newest open row's start, unchanged; the owners'
problem emails join touching rows of one group, so "stop over 1 hour" keeps today's timing.

Follow-ups (not built): a stronger group replacing a weaker one still leaves the weaker row open until that group's
next end (P-D4); the rows already written in `meepzo_ti` keep their old ends; a clearer `replaced` value would need a
CHECK change (P-D1, option C).

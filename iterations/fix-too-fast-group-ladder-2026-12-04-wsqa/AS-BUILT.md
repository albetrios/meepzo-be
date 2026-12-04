# fix-too-fast-group-ladder-2026-12-04-wsqa — as built

Baseline: none · KICKOFF.md go (lite) 2026-12-04 — the user's overnight brief gave every approval in advance
([P-D2](plans/decisions.md), [P-D6](plans/decisions.md)) · built in the detached worktree `meepzo-be-wt-reconnect`
from `b4729fc3`

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The regression test first | `instagram-send-core.service.db.unit.test.ts`: "a lane group's too fast takes the ladder step of its furthest lane: broadcast already at count 1 → 30 minutes for slow and broadcast (fix-too-fast-group-ladder AC-1, AC-2)" — a slow-lane 613 on a fresh account: slow and broadcast count 1, 15 minutes; the slow lane freed, broadcast still holding; a second slow-lane 613: slow count 1, broadcast count 2, one shared `stop_until`, 30 minutes | none | — | P-D1 | the iteration's one commit | Claude (overnight go) |
| R2 | `startStop`: the step from the highest same-reason `stop_count` of the group | `InstagramSendCoreService.startStop` lane branch: `Math.max(0, …counts of the group's lanes whose stop_reason is this reason)` instead of the first lane of the group in `INSTAGRAM_SEND_LANES` order; a comment; one line in `instagram-sending.overview.md` | none — no repository, signature, constant, migration or route change | — | P-D1, P-D4, P-D5 | the iteration's one commit | Claude (overnight go) |
| R3 | Acceptance and close | `plans/acceptance.md` filled; the gates below; Status `done`, then `frozen`; the change staged, the commit message in a file | the full Close (`pnpm ci:local --selected`, `pnpm sonar:scan`, `/be-pre-merge-review`, `iteration:test-report`) not run — the brief's gate list | P-D6 | P-D6 | the iteration's one commit | — |

## Verification

All runs in the worktree's own test lane (`pnpm test:lane`: its own test databases and Redis database — never the
live `meepzo` / `meepzo_ti` databases). The proof rows were read only (`meepzo_ti` stops 26–29, 4 Dec 01:19–01:45Z).

| # | Test | Command | Result |
| --- | --- | --- | --- |
| 1 | Red proof — the new case on the old code | `vitest run --project unit-db instagram-send-core.service.db.unit.test.ts -t "furthest lane"` | **red as expected**: `expected 14.999633333333334 to be greater than 29` (the second stop took 15 minutes) |
| 2 | The core service file with the fix | `vitest run --project unit-db instagram-send-core.service.db.unit.test.ts` | **27 / 27 passed** |
| 3 | Static | `pnpm lint`, `pnpm typecheck`, `vitest run --project global src/tests/global/object-params.global.test.ts`, markdownlint on the changed docs | clean; object-params 2 / 2; 0 markdown issues |
| 4 | Nearby unit tests: lane service, error util, broadcast / fast / slow / reply lanes, repair, sending state | `vitest run --project unit-db --project unit` (8 files) | **107 / 108** in the parallel run — the one failure, "ends a lane's open stop row when the next stop of its group starts (fix-stop-history-replace AC-1)", only uses the lane service (not touched here); re-run alone **8 / 8 passed** — a timing flake under load, not this change |
| 5 | Integration | `vitest run --project integration instagram-sending.integration.test.ts` | **14 / 14 passed**, 115 s |

## Standing deviations

None. Built behaviour touched: feat-instagram-dm-sending 6.A.10 / plan §30.14 rule 3 — a group stop's shared time now
follows the group's furthest lane of that reason (P-D1); the same applies to every-lane stops of other reasons
(P-D4).

## Revisions to upcoming rows

None.

## Summary

When one send answer stops a group of lanes, the shared `stop_until` now takes the ladder step of the highest
`stop_count` among the group's lanes that already hold this reason, not the first lane's in `slow, reply, fast,
broadcast` order. A broadcast lane at count 1 that a slow-lane 429 stops again now gets 30 minutes (step 2), as its
own count says. The ×2 for a broadcast message's own too fast, the Retry-After rule and the `stop_count` reset timing
are unchanged. No migration, no route change.

Follow-ups (not built): the `stop_count` reset timing (P-D7); plan v8 line 3407's wider "broadcast 2 times longer"
wording against §30.14 rule 3 (P-D5); the flaky stop-history AC-1 case under parallel load.

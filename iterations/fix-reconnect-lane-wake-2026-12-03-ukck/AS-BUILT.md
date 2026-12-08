# fix-reconnect-lane-wake-2026-12-03-ukck — as built

Baseline: none · KICKOFF.md go (lite) 2026-12-03 — the user's overnight brief gave every approval in advance
([P-D2](plans/decisions.md), [P-D6](plans/decisions.md)) · built in the detached worktree `meepzo-be-wt-reconnect`
from `3bc27095`

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The regression test first: connect → disconnect → connect again → four lanes `ready`, no stop; a second case with a `login_expired` stop held at disconnect | Two new cases in `channel-connection.integration.test.ts` › "list, read and disconnect": "wakes the lanes of a disconnected account picked again through the login and the picker (fix-reconnect-lane-wake AC-1)" and "ends a login stop the account held when it was disconnected, then wakes its lanes on the pick (fix-reconnect-lane-wake AC-2)", with two local helpers (`readLaneWaits` — the lanes with `wait_reason`; `connectThenDisconnect`). The second connect reuses the same business id, as a real owner's login would | none | — | P-D1 | the iteration's one commit | Claude (overnight go) |
| R2 | `commitPick` calls `lanePort.endLoginStops` for each account it brings back from `revoked`; TSDoc | `ChannelConnectionService.commitPick`: a `revokedHere` set (the organization's own revoked rows among the picks, from the `findAccountsByProviderIds` read it already made); after `createLanesForAccount`, `endLoginStops` for an identifier in it, in the same commit under the organization lock. TSDoc: `commitPick`, `ChannelConnectionLanePort.endLoginStops`, `InstagramSendLaneService.createLanesForAccount` / `endLoginStops`. `src/FLOWS.md` › the connect flow's side effects: one bullet for the lanes and stops (callback MC6, pick) | none — no migration, no new port method, no route contract change | — | P-D1, P-D5 | the iteration's one commit | Claude (overnight go) |
| R3 | Acceptance and close | `plans/acceptance.md` filled; the gates below; `plans/test-report.md` and its log row (`pnpm iteration:test-report --base HEAD`, the change since `3bc27095`); Status `done`, then `frozen` | the full Close (`pnpm ci:local --selected`, `pnpm sonar:scan`, `/be-pre-merge-review`) not run — the brief's gate list | P-D6 | P-D6 | the iteration's one commit | — |

## Verification

All runs in the worktree's own test lane (`pnpm test:lane`: its own test databases and Redis database 1 — never the
live `meepzo` / `meepzo_ti` databases).

| # | Test | Command | Result |
| --- | --- | --- | --- |
| 1 | Red proof — the two new cases on the old code (before R2's edit) | `vitest run --project integration channel-connection.integration.test.ts -t "fix-reconnect-lane-wake"` | **red as expected, 2 failed / 39 skipped**: AC-1 — the four lanes `stopped` / `wait_reason 'stop'` where `ready` expected; AC-2 — the four lanes still `stopped` with `stop_reason 'login_expired'` |
| 2 | The whole channel-connection integration file with the fix | `vitest run --project integration channel-connection.integration.test.ts` | **41 / 41 passed** (the two new cases and the existing pick and disconnect cases — AC-3), 236 s |
| 3 | Nearby unit tests: the lane service (DB) and the connection service | `vitest run --project unit-db --project unit instagram-send-lane.service.db.unit.test.ts channel-connection.service.unit.test.ts` | **2 files, 23 / 23 passed** |
| 4 | Nearby integration: instagram-sending, channel-account, the Meta callback | `vitest run --project integration instagram-sending.integration.test.ts channel-account.integration.test.ts channel-connection-meta-callback.integration.test.ts` | **3 files, 62 / 62 passed** |
| 5 | Static | `pnpm lint`, `pnpm typecheck` | clean (one Biome format fix in the new test helper's type, applied with `biome format --write`) |

## Standing deviations

None. Built behaviour touched: feat-instagram-dm-sending MC7 ("a reconnect or a pick back keeps the rows it has") —
the rows are still kept; a pick back now also wakes them (P-D1).

## Revisions to upcoming rows

None.

## Summary

A revoked Instagram account picked again in the Meta login picker now gets its four send lanes woken in the pick's
commit (its reconnect stops ended, then `wakeLanes`), the same step the login's own reconnect runs for an account
that was never revoked. Its DMs send at the next lane turn; the owner no longer needs route 10's resume.

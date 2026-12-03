# AS-BUILT — fix-loose-ends-2026-12-03-acof

What each ROUTE row of [KICKOFF.md](KICKOFF.md) actually built.

## Rows

| Row | Requirement | What was built | Deviation from the plan | Why | Decisions | Commits | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | P414: the send day counts cleaned up | `InstagramSendDayCountRepository.deleteDaysBefore` (batches by `ctid`, `idx_instagram_send_day_counts_day`) and `readDaysOverdueSeconds`; `createRetentionInstagramSendDayCountRepository` (asserts the global-retention context); `INSTAGRAM_SEND_DAY_COUNT_KEEP_DAYS = 7` beside the stop history's keep days; the hourly clean-up's new entry `app.instagram_send_day_counts` with the small-table cap; the repository TSDoc now says what is true. No migration — the RLS policy's retention arm and the day index already existed | — | — | L-D4 | (this row's commit) | — |
| R2 | D-1: the team reply's routing fact | `InstagramConversationMessageService` gains an optional `routingPort` (`recordRoutingOwnedElsewhere`, the same extension service the send core uses, wired in `createInboxServices`); `readFailure` records the fact on `conversation_owned_elsewhere`, best effort (a failure is a `…team_reply.routing_fact_failed` warning). Route 165's answer is unchanged — `200` with the reply saved `failed` | — | — | — | (this row's commit) | — |

## Verification

| Row | Ran | Result |
| --- | --- | --- |
| R1 | the clean-up database test (a day 8 days back deleted, one 6 days back kept, a second run deletes nothing), the partition upkeep worker test, the scheduler test, the retention erasure e2e (4 files, 55 tests); typecheck, Biome | all green |
| R2 | route 165 refused with 100 / 2534037 (the new case: `200` failed, `routing_owned_elsewhere_at` set); the message folder's unit and integration tests, the app domain wiring, the never-silent flow e2e (10 files, 68 tests); typecheck, Biome | all green |

## Revisions to upcoming rows

none

## Summary

(written at Close)

## Standing deviations

(written at Close)

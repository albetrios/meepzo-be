# AS-BUILT — fix-loose-ends-2026-12-03-acof

What each ROUTE row of [KICKOFF.md](KICKOFF.md) actually built.

## Rows

| Row | Requirement | What was built | Deviation from the plan | Why | Decisions | Commits | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | P414: the send day counts cleaned up | `InstagramSendDayCountRepository.deleteDaysBefore` (batches by `ctid`, `idx_instagram_send_day_counts_day`) and `readDaysOverdueSeconds`; `createRetentionInstagramSendDayCountRepository` (asserts the global-retention context); `INSTAGRAM_SEND_DAY_COUNT_KEEP_DAYS = 7` beside the stop history's keep days; the hourly clean-up's new entry `app.instagram_send_day_counts` with the small-table cap; the repository TSDoc now says what is true. No migration — the RLS policy's retention arm and the day index already existed | — | — | L-D4 | (this row's commit) | — |

## Verification

| Row | Ran | Result |
| --- | --- | --- |
| R1 | the clean-up database test (a day 8 days back deleted, one 6 days back kept, a second run deletes nothing), the partition upkeep worker test, the scheduler test, the retention erasure e2e (4 files, 55 tests); typecheck, Biome | all green |

## Revisions to upcoming rows

none

## Summary

(written at Close)

## Standing deviations

(written at Close)

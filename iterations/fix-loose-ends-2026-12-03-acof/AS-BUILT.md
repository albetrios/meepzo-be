# AS-BUILT — fix-loose-ends-2026-12-03-acof

What each ROUTE row of [KICKOFF.md](KICKOFF.md) actually built.

## Rows

| Row | Requirement | What was built | Deviation from the plan | Why | Decisions | Commits | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | P414: the send day counts cleaned up | `InstagramSendDayCountRepository.deleteDaysBefore` (batches by `ctid`, `idx_instagram_send_day_counts_day`) and `readDaysOverdueSeconds`; `createRetentionInstagramSendDayCountRepository` (asserts the global-retention context); `INSTAGRAM_SEND_DAY_COUNT_KEEP_DAYS = 7` beside the stop history's keep days; the hourly clean-up's new entry `app.instagram_send_day_counts` with the small-table cap; the repository TSDoc now says what is true. No migration — the RLS policy's retention arm and the day index already existed | — | — | L-D4 | (this row's commit) | — |
| R2 | D-1: the team reply's routing fact | `InstagramConversationMessageService` gains an optional `routingPort` (`recordRoutingOwnedElsewhere`, the same extension service the send core uses, wired in `createInboxServices`); `readFailure` records the fact on `conversation_owned_elsewhere`, best effort (a failure is a `…team_reply.routing_fact_failed` warning). Route 165's answer is unchanged — `200` with the reply saved `failed` | — | — | — | (this row's commit) | — |
| R3 | D-2: a refused best-effort field held back | The subscription check reads a per-account, per-field Redis marker (`app:instagram_account:optional_field_refused:<channel_account_public_id>:<field>`, one `MGET`) before asking Meta and sets it for 24 hours (`INSTAGRAM_OPTIONAL_FIELD_REFUSED_TTL_SECONDS`) on each field Meta did not take — 144 asks a day become 1. Fails open: a Redis read failure asks every field as before; a failed mark is a warning. The added-fields log line now carries `fieldsToAsk` | a field not taken because of an outage also waits 24 hours (the Meta client does not tell a refusal from an outage) | the fields are best effort; a day's delay costs nothing the core fields need | L-D5 | (this row's commit) | — |

## Verification

| Row | Ran | Result |
| --- | --- | --- |
| R1 | the clean-up database test (a day 8 days back deleted, one 6 days back kept, a second run deletes nothing), the partition upkeep worker test, the scheduler test, the retention erasure e2e (4 files, 55 tests); typecheck, Biome | all green |
| R2 | route 165 refused with 100 / 2534037 (the new case: `200` failed, `routing_owned_elsewhere_at` set); the message folder's unit and integration tests, the app domain wiring, the never-silent flow e2e (10 files, 68 tests); typecheck, Biome | all green |
| R3 | the processor unit tests with a Redis fake (refused → marked, the next check does not ask, an expired mark → asked again; a taken field marks nothing; Redis down → asked as before) and the messages-webhook watch e2e against real Redis (2 files, 46 tests); typecheck, Biome | all green |

## Revisions to upcoming rows

none

## Summary

(written at Close)

## Standing deviations

(written at Close)

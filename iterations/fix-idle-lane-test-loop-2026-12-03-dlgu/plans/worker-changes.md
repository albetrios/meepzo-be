# Worker changes — fix-idle-lane-test-loop-2026-12-03-dlgu

Lite · Intake mode `brief` · Intake hash `7c9df2dacb63` · 2026-12-03.

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 2 | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | a stopped lane's restart test when the lane has nothing to send | on the lane's turn, once the stop's time is over (the repair re-adds a late lane within a minute) | the account's test claim; the stop's end time is no longer written | as today: the claim's release is retried until saved; the claim also expires on its own after its lease | nobody | `background.idle-test-hands-on` | `intake-files/BRIEF.md` | the lane-turn ticket's no-message case in `InstagramSendCoreService`; no queue or job change ([AS-BUILT L2](../AS-BUILT.md)) |
| WC-2 | CHANGED | the lane turn's end: the next ticket of each lane of the account | after each lane turn's release | which lanes get a ticket: a stopped lane whose stop is already over gets none | as today: a lost ticket is re-added by the repair's late-lane pass | nobody | `background.idle-test-hands-on` | [L-D11](decisions.md) | `scheduleLaneTickets` in `InstagramSendCoreService`: the SN10 skip no longer depends on the flag; no queue or job change ([AS-BUILT revision #1](../AS-BUILT.md)) |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | idle restart test | the stop's end time | flag off (the default): pushed back 60 s for every lane holding the same stop reason, so the empty broadcast lane can hold a fast or slow 429 stop forever · flag on: left alone, test handed on | left alone and the test handed on, whatever the flag; the next lane with a message takes the test and sends | [L-D3](decisions.md), D19, plan §33.4 rule 2 |
| WC-2 | turn-end re-ticket | a stopped lane whose stop is over | flag off: re-ticketed at once (0 s delay) on every turn end; once WC-1 stopped the 60 s push back, an idle lane looped on itself · flag on: skipped (SN10) | skipped whatever the flag; with the flag off the repair's late-lane pass brings it back about once a minute, with the flag on the test's end or the held-lane wake | [L-D11](decisions.md), SN10 |

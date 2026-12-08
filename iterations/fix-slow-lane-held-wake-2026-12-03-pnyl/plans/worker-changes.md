# Worker changes — fix-slow-lane-held-wake-2026-12-03-pnyl

Mode initial · Intake hash `c6ae167ffd1b` · 2026-12-03

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 2 | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | wake an account's slow (or reply) lane when a DM due now is saved | right after the save commits | the account's send lane (next run, turn) and one lane ticket | logged and skipped; the minute repair (WC-2) wakes the lane within a minute; never sends twice (new turn number, the old ticket is ignored) | nobody | P-D1, P-D6, P-D7 | `BRIEF.md` › Rules |
| WC-2 | CHANGED | the minute repair wakes an idle lane that has work | every minute | same | retried next minute | nobody | P-D1, P-D8 → P-D11 | `BRIEF.md` › Rules |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | save-time lane wake | which lanes count as idle | only a lane with no next run | also a lane asleep on a message's time (`not_before`) whose next run is later than the new message | a held opening DM put the lane to sleep up to 24 h and new people's DMs waited behind it (P-D1) |
| WC-2 | minute repair idle wake | same | same | same | covers a save that commits while a turn is running and the turn then sleeps on the held time (P-D1) |
| WC-2 | minute repair idle wake | what counts as the lane's work | any waiting DM due now | only a DM its lane's pick sends: a broadcast's, or a live, not deleted automation's created after its cancel cut-off (slow lane: also not stopped) | a keep-paused automation's due DM woke a lane asleep on a held time every minute for a turn that sent nothing (the review's minor, P-D11) |

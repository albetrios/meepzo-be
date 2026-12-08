# Worker changes — fix-lock-order-upkeep-keys-2026-12-07-oqhz

Mode initial (Baseline `none`) · brief · Intake hash `b125f945718d` · 2026-12-07

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 1 | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | the time-split tables' upkeep: make the coming parts, drop the parts past their keep time | hourly, as today | every time-split app table's parts | a busy table: it gives up within the lock timeout, holding nothing, and the part waits for the next round (counted as a lock timeout, alerted as today); never doubled | the team, as today (counts only) | AC-1, AC-1b, AC-3 | `BRIEF.md` › What changes 1 |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | the time-split tables' upkeep | how it waits for its locks | takes the parent, then waits up to 2 s (× 3 tries with the flag off) for the tables the foreign keys point at, while holding the parent: a deadlock with a request that read `tenancy.organizations` first, and up to 2 s of app-wide queueing | takes every lock it needs in one go, waits at most the lock timeout (below `deadlock_timeout`), holds nothing if it gives up, and never waits again once it has them: it can never be in a deadlock; at most 0.3 s of queueing | P-D6 |

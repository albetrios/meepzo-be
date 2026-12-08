# Worker changes — fix-never-connected-retry-and-attachment-claim-2026-12-08-ccqm

Mode initial (lite fix) · Intake hash `49a031f6f83f` · 2026-12-08

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 2 | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | send one waiting DM — its "never connected" retry wait (fair sending off) | each lane turn or fast ticket whose Meta call surely did not leave | the outgoing message (its wait and its connection-failure count) | retried after the wait; never a used try; never doubled (Meta was not reached) | nobody | `flow.never-connected-wait` | `BRIEF.md` › What changes 1 |
| WC-2 | CHANGED | send one waiting DM with a file — a file error after the claim (fence off) | a lane turn or fast ticket whose file preparation fails after the claim | the outgoing message, its attempt, the claim's counts | put back to waiting at once and retried after the WC-1 wait; never `unknown` | nobody | `flow.attachment-error-after-claim` | `BRIEF.md` › What changes 2 |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | "never connected" retry wait | the wait between retries and what counts them | 5 s every time (keyed on tries, which never move); the failure count stays 0 | 5 s, 15 s, 60 s, then 60 s by the failure count, which now goes up on every such answer | P-D1, P-D8 |
| WC-2 | file error after the claim | the message's end state | stuck `sending` until the lease runs out, then `unknown` · worker lost (never retried) | `waiting` at once, no try used, counts given back, retried | P-D2, P-D9 |

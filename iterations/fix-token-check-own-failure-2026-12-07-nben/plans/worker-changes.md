# Worker changes — fix-token-check-own-failure-2026-12-07-nben

Mode initial (lite fix) · Intake hash `b83640888b00` · 2026-12-07.

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 1 | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | the daily check of a channel connection's login (its token, account list and profiles) | each connected connection once a day, added by the hourly sweep when due | the connection's check fields, its token's encryption version, its accounts' profiles | Meta down or busy → deferred to a later sweep, no attempt spent (unchanged); **our own failure (a token that does not decrypt, a missing app setting, a code error) → retried by the queue, then given up and flagged** — never a silent defer; a repeat does nothing twice (the failing step writes nothing; earlier accounts' writes are safe to repeat) | the on-call engineer, through the error alert after the last retry; owners: nobody (unchanged) | `flow.token-check-own-failure` | `intake-files/BRIEF.md` (What changes 1–3) |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | the daily login check | on failure, for our own failures | treated like "Meta down": the check is put off, the job counts as done, nobody is told, and the connection is checked again every hour forever | the job fails, is retried by the queue, then is given up and raises one error alert; Meta down or busy is still put off as before | P-D1, P-D2 |

The other background work that reads the same failure classes — the callback check after a person removes the app,
and the Instagram account tasks — is unchanged (P-D3, P-D4).

## Built

| # | Built as | Commit |
| --- | --- | --- |
| WC-1 | queue `channel-connection-token-check` (job per connection, unchanged attempts 3 / exponential 1 min) — `processChannelConnectionTokenCheckJob` rethrows a failure classified `own_failure`; the worker runtime's dead letter (`<queue>-dlq`) + Sentry do the rest ([AS-BUILT](../AS-BUILT.md) R2) | uncommitted (P-D6) |

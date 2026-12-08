# Worker changes — fix-intake-slot-try-2026-12-07-xbdd

Iteration `fix-intake-slot-try-2026-12-07-xbdd` · lite · Mode initial · Intake hash `29ed29a39321` · 2026-12-07

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 1 | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | take in a saved Instagram event (DM, comment, Live, mention, story insight) | each event of an account's waiting group, after the webhook saved it | the event's status, tries and lease; contact, runs, inbox | a slot shortage (the worker's database slots all busy for 2 s) gives the event back **with its try** and the group retries with backoff; other failures as today | nobody (a log line) | `flow.intake-slot-shortage-keeps-try` | `intake-files/BRIEF.md` (What changes) |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | take in a saved Instagram event | a slot shortage during the take-in | spends the event's try (tries 1–4); fails the event on the 5th, retried only an hour later | gives the try back on every try, like a database outage; the event is never failed by contention | P-D1, P-D8 |

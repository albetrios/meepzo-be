# Worker changes — fix-attachment-upload-stop-2026-12-08-pmjq

Mode initial (lite fix) · Intake hash `8da5dd761b09` · 2026-12-08

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 1 | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | send one waiting DM with a file — Meta refuses the file's upload with a stop answer | a lane turn or fast ticket whose upload Meta refuses with too fast, blocked, account flagged, login expired, account not shared, access off, app not approved or app limit | the outgoing message (back to waiting, no try used, counts given back) and the stop: the lane's stop, the connection's or account's break, or the app limit | the stop holds the lane (or the connection) as for a refused DM; the message is retried when the stop ends; never doubled (the file never reached her) | the account owner, for a broken connection or account (the existing reconnect notice) | `flow.attachment-upload-stop` | `BRIEF.md` › What changes |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | upload refused with a stop answer | whether the stop starts | no stop; the message back with no wait, so the next turn uploads again to the same throttled or logged-out account; a login expired on an upload never marks the connection broken | the same stop as a refused DM starts; the lane (or connection) waits; the owner is told about a broken connection | U-D1, U-D7 |

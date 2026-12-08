# Worker changes — fix-check-reconnect-race-2026-12-07-oyai

Iteration `fix-check-reconnect-race-2026-12-07-oyai` · Mode initial (lite fix) · Intake hash `967b4ce18726` · 2026-12-07

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 2 | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | the connection's token check | as today (the hourly sweep of due connections) | channel connection, its accounts — only while the token it read is still the stored one | as today; a reconnect meanwhile → nothing written, the next check reads the new token | as today; nobody when skipped | `flow.check-reconnect-race` | `intake-files/BRIEF.md` (What changes, item 1) | token-check queue, job per connection — `processChannelConnectionTokenCheckJob`, outcome `superseded` ([AS-BUILT R2](../AS-BUILT.md)); uncommitted |
| WC-2 | CHANGED | the paced check after Meta's callbacks | as today (every minute) | channel connection, its accounts, token, check — the revoke only while the token it read is still the stored one | as today; a reconnect meanwhile → nothing revoked, the check waits and is asked again with the current token | as today; nobody when skipped | `flow.check-reconnect-race` | `intake-files/BRIEF.md` (What changes, item 2) | token-check queue, `work-channel-connection-checks` — `runChannelConnectionCallbackChecks`, `deferred` on a replaced token ([AS-BUILT R2](../AS-BUILT.md)); uncommitted |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | the connection's token check | its verdict after a reconnect | breaks the new connection or account, overwrites its permissions | changes nothing; logged as superseded | P-D1, P-D9, P-D10 |
| WC-2 | the paced check after Meta's callbacks | an invalid answer after a reconnect | revokes the new connection, deletes its token, erases data on a data-deletion callback | revokes nothing; the check stays pending and is asked again | P-D1, P-D9, P-D10 |

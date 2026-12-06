# Worker changes — fix-callback-check-head-of-line-2026-12-06-dgne

Mode initial · Baseline `none` · no drop · 2026-12-06.

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 1 | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | the paced callback check — asks Meta whether a callback's connection token is still valid, revokes it only when Meta says invalid | every minute, up to 60 due checks (10 at ≥ 80 % app usage, none at ≥ 95 %) | callback checks, connections, accounts, tokens, owner notices | Meta busy or down → retried later with a doubling wait, at most 8 tries, then `failed`; any other failure → `failed` at once; never decided twice | the owners, as today (valid after a person's removal, revoked); nobody for `failed` | `flow.callback-check-head-of-line` | B-02 | job `work-channel-connection-checks` on the token-check queue (unchanged name); `runChannelConnectionCallbackChecks` — [AS-BUILT R3](../AS-BUILT.md) |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | the paced callback check | which failures retry | every failure that is not a Meta error, and every outage (malformed answers included) stays pending | only a throttled answer or a transport outage (5xx, timeout, network, open circuit) retries; the rest is `failed` | P-D6 |
| WC-1 | the paced callback check | how a retry waits | no wait, no count — the same check is read first every minute | one more try; next try 1, 2, 4 … 60 min later; `failed` after 8 | P-D5 |
| WC-1 | the paced callback check | which checks a round reads | the oldest requests, due or not | the earliest due next tries | P-D8 |

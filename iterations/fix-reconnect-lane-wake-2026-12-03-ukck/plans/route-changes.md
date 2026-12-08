# Route changes — fix-reconnect-lane-wake-2026-12-03-ukck

Mode initial · Intake hash `2be09187542c` · 2026-12-03

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 1 | 0 |

| # | Change | Route | What changes | Contract | Requirement | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED (behaviour only) | route 3, the pick — `POST /api/v1/app/social/channel-connections/:id/accounts` | its commit also wakes the send lanes of each account it brings back from `revoked` (`endLoginStops`) | unchanged: same request, answer, errors, permissions | P-D1, P-D5 | `BRIEF.md` › Rules |

## Before → after

| # | Route | Before | After | Why |
| --- | --- | --- | --- | --- |
| RC-1 | route 3, the pick | a revived account keeps its four lanes `stopped` (`wait_reason 'stop'`, no stop) from the disconnect; its DMs wait forever until the owner calls route 10's resume | the revived account's reconnect stops are ended and its lanes woken in the pick's commit (`ready`, due now); its DMs send at the next turn | the insert of the lanes ignores the existing rows and nothing else woke them (P-D1) |

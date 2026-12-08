# fix-never-connected-retry-and-attachment-claim-2026-12-08-ccqm

| Field | Value |
| --- | --- |
| Type | fix |
| Process | lite |
| Topic | never-connected-retry-and-attachment-claim |
| Owner | Claude |
| Opened | 2026-12-08 |
| Branch | feat/instagram-automation |
| Baseline | none |
| Status | frozen |
| Summary | With FAIR_SENDING_ENABLED off, a sure "not sent" (`never_connected`) waits 5 / 15 / 60 s by the message's `connection_failures` (now counted on every such answer), not 5 s forever by `tries`; with SEND_FENCE_ENABLED off, a database or file error while the message's file is prepared after the claim settles it `never_connected` (back to `waiting`, no try used, counts given back) instead of leaving it `sending` for the repair to mark `unknown` · `worker_lost` |
| Drop placed | 2026-12-08 |
| Drop source | /tmp/claude-0/s/662529885066/scratchpad/never-connected-intake |
| Intake mode | brief |
| Intake note | 1 received (BRIEF.md) · from scratch |
| Schema-routes | — |
| Intake hash | 49a031f6f83f |

## History

- 2026-12-08 · planning → implementing · — · Claude
- 2026-12-08 · implementing → done · — · Claude
- 2026-12-08 · done → frozen · — · Claude

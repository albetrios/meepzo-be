# fix-broadcast-missing-automation-2026-12-07-mesw

| Field | Value |
| --- | --- |
| Type | fix |
| Process | lite |
| Topic | broadcast-missing-automation |
| Owner | Claude |
| Opened | 2026-12-07 |
| Branch | feat/instagram-automation |
| Baseline | none |
| Status | frozen |
| Summary | B-08: a broadcast whose conditions name a missing (purged) or deleted automation no longer resolves it to id 0 — Send refuses a deleted automation (422 broadcast_incomplete), the audience build and the chat-opens match cancel the broadcast (`cancelled` · `automation_gone`) and notify the owner, and the segment SQL throws on an unresolved id. |
| Drop placed | 2026-12-07 |
| Drop source | /tmp/claude-0/s/361807529351/scratchpad/b08-brief/BRIEF.md |
| Intake mode | brief |
| Intake note | 1 received (BRIEF.md) · from scratch |
| Schema-routes | — |
| Intake hash | 69a5c4b06d7c |

## History

- 2026-12-07 · planning → implementing · — · Claude
- 2026-12-07 · implementing → done · — · Claude
- 2026-12-07 · done → frozen · — · Claude

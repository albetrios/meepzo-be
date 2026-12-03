# fix-webhook-intake-load-2026-12-03-apah

| Field | Value |
| --- | --- |
| Type | fix |
| Process | lite |
| Topic | webhook-intake-load |
| Owner | Rimeet Mavani |
| Opened | 2026-12-03 |
| Branch | feat/instagram-automation |
| Baseline | none |
| Status | frozen |
| Summary | A big Meta delivery answers fast — one account's entries are stored in batches of up to 250 events (one lookup, one unit, multi-row inserts) — and a flooded account's comment intake jobs (priority 10) waiting over 10 minutes are raised to the tail of priority 1, so they never wait without end |
| Drop placed | 2026-12-03 |
| Drop source | /private/tmp/claude-501/-Users-rimeetmavani--claude-spares-spare-uUfWsU/ed4c3a34-2017-4193-99b7-d374c1552bb3/scratchpad/webhook-intake-load-intake/BRIEF.md |
| Intake mode | brief |
| Intake note | 1 received (BRIEF.md) · from scratch |
| Schema-routes | — |
| Intake hash | 5ad646eb0ca7 |

## History

- 2026-12-03 · planning → implementing · — · Rimeet Mavani
- 2026-12-03 · implementing → done · — · Rimeet Mavani
- 2026-12-03 · done → frozen · — · Rimeet Mavani

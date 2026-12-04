# fix-webhook-deadlock-answer-2026-12-04-ybdr

| Field | Value |
| --- | --- |
| Type | fix |
| Process | lite |
| Topic | webhook-deadlock-answer |
| Owner | Rimeet Mavani |
| Opened | 2026-12-04 |
| Branch | feat/instagram-automation |
| Baseline | none |
| Status | frozen |
| Summary | A webhook delivery whose store meets a Postgres deadlock (40P01) or serialization failure (40001) — e.g. against the hourly partition upkeep — is stored on one quick in-request retry and answered 200, else answered 503 with Retry-After like a store timeout, never 409 |
| Drop placed | 2026-12-04 |
| Drop source | /private/tmp/claude-501/-Users-rimeetmavani--claude-spares-spare-uUfWsU/ed4c3a34-2017-4193-99b7-d374c1552bb3/scratchpad/webhook-deadlock-intake |
| Intake mode | brief |
| Intake note | 1 received (BRIEF.md) · from scratch |
| Schema-routes | — |
| Intake hash | e2352852d809 |

## History

- 2026-12-04 · planning → implementing · — · Rimeet Mavani
- 2026-12-04 · implementing → done · — · Rimeet Mavani
- 2026-12-04 · done → frozen · — · Rimeet Mavani

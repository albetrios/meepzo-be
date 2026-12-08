# fix-lock-order-upkeep-keys-2026-12-07-oqhz

| Field | Value |
| --- | --- |
| Type | fix |
| Process | lite |
| Topic | lock-order-upkeep-keys |
| Owner | Claude |
| Opened | 2026-12-07 |
| Branch | feat/instagram-automation |
| Baseline | none |
| Status | frozen |
| Summary | The partition upkeep and the event-key inserts take their locks in the one order every tenant unit takes (referenced tables → parent; keys sorted), so neither can deadlock a request |
| Drop placed | 2026-12-07 |
| Drop source | /tmp/claude-0/s/736191541226/scratchpad/lock-order-upkeep-keys-intake-v2 |
| Intake mode | brief |
| Intake note | 1 received (BRIEF.md) · from scratch |
| Schema-routes | — |
| Intake hash | b125f945718d |

## History

- 2026-12-07 · planning → implementing · — · Claude
- 2026-12-07 · implementing → done · — · Claude
- 2026-12-07 · done → frozen · — · Claude

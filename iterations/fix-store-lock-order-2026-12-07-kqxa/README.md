# fix-store-lock-order-2026-12-07-kqxa

| Field | Value |
| --- | --- |
| Type | fix |
| Process | lite |
| Topic | store-lock-order |
| Owner | Claude |
| Opened | 2026-12-07 |
| Branch | feat/instagram-automation |
| Baseline | none |
| Status | frozen |
| Summary | The webhook store takes an account's event keys before its account row: the seen mark and the hand-off fact move after the store, so two deliveries of one account can no longer deadlock (40P01) |
| Drop placed | 2026-12-07 |
| Drop source | /tmp/claude-0/s/736191541226/scratchpad/store-lock-order-intake |
| Intake mode | brief |
| Intake note | 1 received (BRIEF.md) · from scratch |
| Schema-routes | — |
| Intake hash | dc23a69e803f |

## History

- 2026-12-07 · planning → implementing · — · Claude
- 2026-12-07 · implementing → done · — · Claude
- 2026-12-07 · done → frozen · — · Claude

# fix-bad-text-stop-clear-2026-12-06-cupy

| Field | Value |
| --- | --- |
| Type | fix |
| Process | lite |
| Topic | bad-text-stop-clear |
| Owner | Claude |
| Opened | 2026-12-06 |
| Branch | feat/instagram-automation |
| Baseline | none |
| Status | frozen |
| Summary | Clear the bad_text stop only when an edit really changes the steps: compare by content (isDeepStrictEqual), not by JSON text, since jsonb reorders keys (B-05). |
| Drop placed | 2026-12-06 |
| Drop source | /tmp/claude-0/s/368263235388/scratchpad/b05/BRIEF.md |
| Intake mode | brief |
| Intake note | 1 received (BRIEF.md) · from scratch |
| Schema-routes | — |
| Intake hash | b15ecd1ef6c8 |

## History

- 2026-12-06 · planning → implementing · — · Claude
- 2026-12-06 · implementing → done · — · Claude
- 2026-12-06 · done → frozen · — · Claude

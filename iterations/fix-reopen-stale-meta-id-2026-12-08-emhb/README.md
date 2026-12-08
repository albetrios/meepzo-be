# fix-reopen-stale-meta-id-2026-12-08-emhb

| Field | Value |
| --- | --- |
| Type | fix |
| Process | lite |
| Topic | reopen-stale-meta-id |
| Owner | Claude |
| Opened | 2026-12-08 |
| Branch | feat/instagram-automation |
| Baseline | none |
| Status | frozen |
| Summary | A reopened message no longer keeps its old Meta id: every reopen (`sent` / `unknown` → `waiting`) clears `instagram_message_id` whether `SEND_FENCE_ENABLED` is on or off, so the repair settles a stuck re-send by its own facts (`unknown · worker_lost`), never `sent` with the old id; the owner retry (`failed` → `waiting`) is checked for the same gap |
| Drop placed | 2026-12-08 |
| Drop source | /tmp/claude-0/s/680399745390/scratchpad/reopen-stale-meta-id-intake |
| Intake mode | brief |
| Intake note | 1 received (BRIEF.md) · from scratch |
| Schema-routes | — |
| Intake hash | 6b026502eb1e |

## History

- 2026-12-08 · planning → implementing · — · Claude
- 2026-12-08 · implementing → done · — · Claude
- 2026-12-08 · done → frozen · — · Claude

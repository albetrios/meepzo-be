# fix-automation-ref-code-race-2026-12-06-phje

| Field | Value |
| --- | --- |
| Type | fix |
| Process | lite |
| Topic | automation-ref-code-race |
| Owner | Claude |
| Opened | 2026-12-06 |
| Branch | feat/instagram-automation |
| Baseline | none |
| Status | frozen |
| Summary | B-06: two automation saves racing on one `ref_code` answer 409 `automation_ref_code_exists`, not 500 — the unique violation on `idx_automations_account_ref_code` is caught on create, update and duplicate |
| Drop placed | — |
| Drop source | — |
| Intake mode | — |
| Intake note | — |
| Schema-routes | — |
| Intake hash | — |

## History

- 2026-12-06 · planning → implementing · — · Claude
- 2026-12-07 · implementing → done · — · Claude
- 2026-12-07 · done → frozen · — · Claude

# Operations requirements — fix-dm-engine-hardening-2026-11-27-yqjt

| Requirement | Kind | Rule |
| --- | --- | --- |
| `operations.resets-on-period` | CHANGED | `resets_on` on the sending status and the entitlements is the quota period's end (RC-1, RC-2) |
| `operations.segment-count-stale` | CHANGED | the audience count returns at once, with `is_stale: true` while one recount runs (RC-5, D32) |
| `operations.bulk-action-resumable` | CHANGED | a bulk contact action always finishes, even if a piece's job is lost; the response is unchanged (CT1, CT2) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.resets-on-period` | first of the next calendar month | the period end | D2 |
| `operations.segment-count-stale` | every caller waits up to 2 s on a miss | last value + `is_stale`, one recount | F24 |
| `operations.bulk-action-resumable` | could stay half-done | resumed within 2 min | F5 |

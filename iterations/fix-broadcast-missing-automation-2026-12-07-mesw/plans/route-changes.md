# Route changes — fix-broadcast-missing-automation-2026-12-07-mesw

Mode initial · Intake hash `69a5c4b06d7c` · 2026-12-07

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Broadcasts | 0 | 2 | 0 |

## Broadcasts

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED (behaviour) | POST | route 75 — Send (path unchanged, see `docs/routes.txt`) | automations · update | send a draft | BRIEF.md › What changes 2 |
| RC-2 | CHANGED (output value) | GET | routes 70 / 72 — list / read (paths unchanged) | automations · read | `cancel_reason` may be `automation_gone` | BRIEF.md › What changes 1 |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | route 75 Send | behaviour + description | a soft-deleted automation in the conditions is sent | refused: the incomplete answer gains an item on `conditions` | P-D2, P-D10 |
| RC-2 | routes 70 / 72 | output | cancel reason one of three values | one of four (`automation_gone`) | P-D3 |

**Built (R3):** RC-1 `POST /api/v1/app/broadcasts/{broadcast_id}/send` — `errors[]` item `{ field: conditions, reason: automation_deleted }`; RC-2 `cancel_reason` `automation_gone` (R4). See [AS-BUILT R3/R4](../AS-BUILT.md).

# DB changes — fix-broadcast-missing-automation-2026-12-07-mesw

Mode initial · Intake hash `69a5c4b06d7c` · 2026-12-07

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 1 | 0 |

## Overview

```mermaid
erDiagram
  broadcast["broadcast · CHANGED · app.broadcasts"]
  automation["automation · EXISTING · app.automations"]
  broadcast }o--o{ automation : "names in its conditions"
```

## Stage 1 — broadcast

- **Holds:** a broadcast; a system cancel records why.
- **Table:** `app.broadcasts`
- **Sources:** BRIEF.md › What changes 1; [P-D3](decisions.md)
- **Changed:** the cancel reason's allowed values gain `automation_gone` (no new column, no new status).
- **Open:** none.

```mermaid
erDiagram
  broadcast["broadcast · CHANGED · app.broadcasts"] {
    id id PK
    choice status
    choice cancel_reason "CHANGED: adds automation_gone"
    json conditions
  }
```

## Before → after

| Item | Before | After | Why |
| --- | --- | --- | --- |
| `app.broadcasts.cancel_reason` | `owner`, `plan_feature_off`, `organization_off` | + `automation_gone` | P-D3 |

**Built (R4):** `migrations/20261207120000_app_broadcasts_cancel_reason_automation_gone.sql` — see [AS-BUILT R4](../AS-BUILT.md).

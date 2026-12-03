# DB changes — fix-automation-leftovers-2026-12-02-xxmg

Iteration `fix-automation-leftovers-2026-12-02-xxmg` · MODE initial (lite) · Intake hash `329b1530417f` · 2026-12-02

| Change | Count |
| --- | --- |
| NEW tables | 0 |
| CHANGED tables | 0 (no field added, changed or removed) |
| REMOVED tables | 0 |

No change to the data model. Two existing records are read or written differently, with no field change:

- **instagram_account** — its next missed-comment check date now also moves forward while the account
  is not connected ([L-D9](decisions.md)); the field and its meaning stay.
- **health_problem** — one lookup is narrowed to automation problems only ([L-D12](decisions.md)); the
  storage itself does not change. The physical detail is decided at kickoff and recorded in `AS-BUILT.md`.

```mermaid
erDiagram
  instagram_account["instagram_account · EXISTING · app.instagram_accounts"] {
    id id PK
    datetime next_comment_check_at "CHANGED: also moves forward while not connected"
  }
  health_problem["health_problem · EXISTING · app.health_problems"] {
    id id PK
    id automation_id FK
  }
```

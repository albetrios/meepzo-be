# DB changes — change-automation-lifecycle-2026-12-08-qvyl

MODE initial · Intake mode `brief` · Intake hash `7ebdfb52a4ec` · 2026-12-08. One table changes; no table is added or
removed. The design detail is in [`routes-final.md` § 1.A.3](routes-final.md#1a3-tables-and-relations).

## Overview

```mermaid
erDiagram
  channel_account["channel_account · EXISTING · app.channel_accounts"]
  automation["automation · CHANGED · app.automations"]
  channel_account ||--o{ automation : "runs"
```

## Stage 1 — the automation

### `automation` — `app.automations` · CHANGED

- **Holds:** one automation of a channel account (unchanged); now also when it last went live and when its status
  last changed.
- **Table:** `app.automations` (existing).
- **Sources:** BRIEF.md:12, BRIEF.md:14, BRIEF.md:18, BRIEF.md:22, BRIEF.md:24, BRIEF.md:48–60.
- **Added:** `published_at` (L-D11), `state_changed_at` (L-D10); `public_reply_hour_limit` also takes `0` (L-D12);
  `steps.tags.when` inside the steps JSON (L-D19).
- **Replaced:** none. Restore clears `deleted_at`, `delete_reason`, `delete_note` (L-D8).
- **Open:** none.

```mermaid
erDiagram
  automation["automation · CHANGED · app.automations"] {
    id id PK
    id channel_account_id FK "→ channel_account"
    choice status
    text keywords
    text ref_code
    number public_reply_hour_limit "CHANGED: also 0 = no per-automation cap"
    json steps "CHANGED: tags.when = sent; tags cleaned on save"
    datetime published_at "ADDED"
    datetime state_changed_at "ADDED"
    datetime deleted_at
    choice delete_reason
    text delete_note
    datetime created_at
  }
```

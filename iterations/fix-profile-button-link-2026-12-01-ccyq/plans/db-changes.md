# DB changes — fix-profile-button-link-2026-12-01-ccyq

Mode initial (lite fix) · Intake hash `109aaaa79766` · 2026-12-02

| | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Tables | 0 | 0 | 0 |

**No database change** (the brief of 2026-12-02, [F-D11](decisions.md)): R5 removes the
`no_profile_link` reason and its migration `20261201120000`, so `app.instagram_outgoing_messages`
keeps its HEAD reason check. `instagram_account.username` is only read. Stage 1 below is the
earlier plan (2026-12-01), kept as a record and superseded.

## Overview

```mermaid
erDiagram
  channel_account["channel_account · EXISTING"]
  instagram_account["instagram_account · EXISTING"]
  instagram_outgoing_message["instagram_outgoing_message · CHANGED"]
  channel_account ||--|| instagram_account : "is extended by"
  channel_account ||--o{ instagram_outgoing_message : "sends"
```

## Stage 1 — the skip reason (superseded by F-D11 — not built after R5)

### instagram_outgoing_message

- **Holds:** one message waiting to be sent, and why it was skipped.
- **Table:** `app.instagram_outgoing_messages` (existing).
- **Sources:** BRIEF.md:87-89 · [F-D2](decisions.md).
- **Added:** `reason` may hold one new value — a follow ask skipped because its sending account has
  no valid Instagram username (working name `no_profile_link`; agent-os names it).
- **Replaced:** nothing.
- **Open:** none.

```mermaid
erDiagram
  instagram_outgoing_message["instagram_outgoing_message · CHANGED"] {
    id id PK
    id channel_account_id FK "→ channel_account"
    choice reason "CHANGED: adds no_profile_link"
  }
  instagram_account["instagram_account · EXISTING"] {
    id id PK
    id channel_account_id FK "→ channel_account"
    text username
  }
  channel_account["channel_account · EXISTING"] {
    id id PK
    text display_name
  }
  channel_account ||--|| instagram_account : "is extended by"
  channel_account ||--o{ instagram_outgoing_message : "sends"
```

`instagram_account.username` is read (the sending account's handle); `channel_account.display_name`
is no longer read for the button and is left as it is (F-D9).

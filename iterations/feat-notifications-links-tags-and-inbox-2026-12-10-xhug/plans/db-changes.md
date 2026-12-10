# DB changes — feat-notifications-links-tags-and-inbox-2026-12-10-xhug

MODE initial · Intake mode brief · Intake hash `1778c285466b` · 2026-12-10

Four new tables (tags, tracked links, their global code lookup, clicks) and two changed tables (what we sent, the
tap payload). Notification defaults are code values, not data: no table changes for them. Tables live under `app` ([L-D30](decisions.md)).

| Change | Count |
| --- | --- |
| NEW tables | 4 (`contact_tag`, `tracked_link`, `tracked_link_code`, `tracked_link_click`) |
| CHANGED tables | 2 (`app.instagram_outgoing_messages`, `app.instagram_conversation_messages`) |
| REMOVED tables | 0 |

## Overview

```mermaid
erDiagram
  organization["organization · EXISTING"]
  channel_account["channel_account · EXISTING · app.channel_accounts"]
  contact["contact · EXISTING · app.contacts"]
  contact_tag["contact_tag · NEW · app.contact_tags"]
  automation_run["automation_run · EXISTING · app.automation_runs"]
  broadcast["broadcast · EXISTING · app.broadcasts"]
  instagram_outgoing_message["instagram_outgoing_message · CHANGED · app.instagram_outgoing_messages"]
  instagram_conversation_message["instagram_conversation_message · CHANGED · app.instagram_conversation_messages"]
  tracked_link["tracked_link · NEW · app.tracked_links"]
  tracked_link_code["tracked_link_code · NEW · app.tracked_link_codes"]
  tracked_link_click["tracked_link_click · NEW · app.tracked_link_clicks"]
  organization ||--o{ channel_account : "owns"
  channel_account ||--o{ contact_tag : "ADDED: names and colours"
  channel_account ||--o{ contact : "has"
  automation_run ||--o{ instagram_outgoing_message : "sends"
  broadcast ||--o{ instagram_outgoing_message : "sends"
  instagram_outgoing_message ||--o{ tracked_link : "ADDED: carries"
  contact ||--o{ tracked_link : "ADDED: received"
  tracked_link ||--|| tracked_link_code : "ADDED: is found by"
  tracked_link ||--o{ tracked_link_click : "ADDED: is clicked"
```

## Stage 1 — tags

### contact_tag — NEW

- **Holds:** one row per (channel account, tag name): its public id, so a tag can be renamed, coloured, merged and
  deleted by id, and its colour. Backfilled from the tags contacts hold today. Contacts keep their tag names (no
  change to how contacts store tags).
- **Table:** `app.contact_tags` (organization-scoped, FORCE RLS) — [L-D26](decisions.md), [L-D30](decisions.md).
- **Sources:** `intake-files/BRIEF.md:26`, `:83`; decisions [L-D12](decisions.md).
- **Added:** everything (new).
- **Open:** none — colour = 10 names, default gray ([L-D31](decisions.md)); merge keeps the target ([L-D32](decisions.md)).

```mermaid
erDiagram
  contact_tag["contact_tag · NEW · app.contact_tags"] {
    id id PK
    id organization_id FK
    id channel_account_id FK
    text public_id "ctag_…"
    text name "trimmed, lowercase, ≤ 50"
    choice color "10 names, default gray"
    datetime created_at
    datetime updated_at
  }
```

## Stage 2 — link tracking

### tracked_link — NEW

- **Holds:** one row per (outgoing message × URL slot): the original URL, who it went to, and which automation run or
  broadcast sent it; the first click time and the click count (so unique clicks need no count-on-read). Kept
  forever ([L-D9](decisions.md)).
- **Table:** `app.tracked_links` (organization-scoped, FORCE RLS).
- **Sources:** `BRIEF.md:12`, `:18`, `:72`, `:78`.
- **Open:** retention when the contact is erased (the link keeps redirecting; personal links cleared) — Step 5.

```mermaid
erDiagram
  tracked_link["tracked_link · NEW · app.tracked_links"] {
    id id PK
    id organization_id FK
    id channel_account_id FK
    id instagram_outgoing_message_id FK
    id contact_id FK
    id automation_id FK "nullable"
    id automation_run_id FK "nullable"
    id broadcast_id FK "nullable"
    text code "12 random [a-z0-9]"
    text slot "which button / card"
    text target_url
    datetime first_clicked_at "nullable"
    number click_count
    datetime created_at
  }
```

### tracked_link_code — NEW (global)

- **Holds:** only `code → organization`, so the public `/l/{code}` request (no sign-in) can open the organization's
  context before it reads anything tenant-owned ([L-D11](decisions.md)). No URL, no contact.
- **Table:** `app.tracked_link_codes` (global, no tenant data).
- **Sources:** `BRIEF.md:75`.
- **Open:** none.

```mermaid
erDiagram
  tracked_link_code["tracked_link_code · NEW · app.tracked_link_codes"] {
    text code PK
    id organization_id FK
    datetime created_at
  }
```

### tracked_link_click — NEW

- **Holds:** every raw click: when, whether it counted (first click of that link by a person, not a crawler), and a
  coarse client hint. Kept 13 months ([L-D29](decisions.md)).
- **Table:** `app.tracked_link_clicks` (organization-scoped, FORCE RLS; split by month if the app's other
  event tables are).
- **Sources:** `BRIEF.md:12`, `:72`, `:78`.
- **Open:** none.

```mermaid
erDiagram
  tracked_link_click["tracked_link_click · NEW · app.tracked_link_clicks"] {
    id id PK
    id organization_id FK
    id tracked_link_id FK
    datetime clicked_at
    boolean is_counted
    choice client "person · crawler"
  }
```

## Stage 3 — what we sent, the tap payload

### instagram_outgoing_message (`app.instagram_outgoing_messages`) — CHANGED

- **Holds:** one sent message; adds the snapshot of what was sent.
- **Sources:** `BRIEF.md:31`, `:99`; [L-D20](decisions.md).
- **Added:** `content` — the composed message (text, buttons, quick replies, cards, the version drawn) with the
  **original** URLs; size-capped; null for older messages.

```mermaid
erDiagram
  instagram_outgoing_message["instagram_outgoing_message · CHANGED · app.instagram_outgoing_messages"] {
    id id PK
    choice message_kind
    choice status
    json content "ADDED"
  }
```

### instagram_conversation_message (`app.instagram_conversation_messages`) — CHANGED

- **Holds:** every inbox message both ways; adds the payload of a button / quick-reply / starter tap.
- **Sources:** `BRIEF.md:35`; coverage F1.
- **Added:** `tap_payload` for postback, starter and quick-reply taps from now on ([L-D23](decisions.md)).

```mermaid
erDiagram
  instagram_conversation_message["instagram_conversation_message · CHANGED · app.instagram_conversation_messages"] {
    id id PK
    choice kind
    text text
    text tap_payload "ADDED"
  }
```

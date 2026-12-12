# DB changes — feat-instagram-collabs-and-media-2026-12-11-cvzp

MODE initial · Intake mode brief · Intake hash `85babc2ed67d` · 2026-12-11

Two existing tables change; no new table. Logical types only; kickoff decides the physical design.

## Overview

```mermaid
erDiagram
  channel_account["channel_account · EXISTING · app.channel_accounts"]
  instagram_media["instagram_media · CHANGED · app.instagram_media"]
  automation["automation · EXISTING · app.automations"]
  health_problem["health_problem · CHANGED · app.health_problems"]
  channel_account ||--o{ instagram_media : "has posts"
  automation }o--o| instagram_media : "targets (by Instagram media id)"
  automation ||--o{ health_problem : "has problems"
```

## Stage 1 — posts

### instagram_media

- **Holds:** the posts we stored (a commented or linked post). Gains the post's collab partners and the time
  Meta last said it no longer exists.
- **Table:** `app.instagram_media` (existing)
- **Sources:** `BRIEF.md:9` (collaborators), `BRIEF.md:37` + finding F2 (unavailable)
- **Added:** `collaborators` (C-D8) — a list of at most 5 `{id, username, invite_status}`, empty by default;
  `unavailable_at` (F2) — set when an existing lookup gets Meta's "not found", cleared when the post reads again
- **Replaced:** none
- **Open:** none

```mermaid
erDiagram
  instagram_media["instagram_media · CHANGED · app.instagram_media"] {
    id id PK
    id channel_account_id FK
    text instagram_media_id
    json collaborators "ADDED"
    datetime unavailable_at "ADDED"
  }
```

## Stage 2 — health

### health_problem

- **Holds:** one open or resolved problem episode per subject and kind.
- **Table:** `app.health_problems` (existing)
- **Sources:** `BRIEF.md:37`
- **Added:** the kind `post_unavailable` (subject `automation`) — a degrading kind, never stopping
- **Replaced:** none
- **Open:** none

```mermaid
erDiagram
  health_problem["health_problem · CHANGED · app.health_problems"] {
    id id PK
    id automation_id FK
    choice kind "CHANGED: adds post_unavailable"
  }
```

# DB changes — change-instagram-ux-polish-2026-11-30-omdr

Mode initial · Intake mode `brief` · Intake hash `eb8578b8e9f9` · 2026-11-30 · Step 4 — every RED answered (the route review may still
change details).

No new table. Four existing tables change; every change is additive.

## Overview

```mermaid
erDiagram
  channel_account["channel_account · CHANGED · app.channel_accounts"]
  instagram_insight_snapshot["instagram_insight_snapshot · EXISTING · app.instagram_insight_snapshots"]
  instagram_mention["instagram_mention · CHANGED · app.instagram_mentions"]
  instagram_comment["instagram_comment · CHANGED · app.instagram_comments"]
  contact["contact · CHANGED · app.contacts"]
  channel_account ||--o{ instagram_insight_snapshot : "has"
  channel_account ||--o{ instagram_mention : "is mentioned in"
  channel_account ||--o{ instagram_comment : "receives"
  contact ||--o{ instagram_mention : "wrote"
```

## Stage 1 — insights (U2, U3)

### channel_account — the insights refusal (U2)

- **Holds:** the account's granted permissions as Meepzo last learned them; U2 adds that Meta refused the insights
  permission, so route 153 and the sweep stop treating insights as allowed.
- **Table:** `app.channel_accounts` (existing).
- **Sources:** BRIEF.md:8; `channel-account.service.ts:1857`; `channel-account.schema.ts:89-91`.
- **Added / Replaced:** the refusal recorded on the account's permission list — the insights permission removed from
  `scopes`, `scopes_read_at` set (the column exists and is never written today) ([U-D7](decisions.md)). No new column.
- **Open:** none — a reconnect that grants the permission rewrites the list.

```mermaid
erDiagram
  channel_account["channel_account · CHANGED · app.channel_accounts"] {
    id id PK
    text scopes "CHANGED: the insights permission removed when Meta refuses it"
    datetime scopes_read_at "CHANGED: first written — when Meepzo last learned the permissions"
  }
```

### instagram_insight_snapshot — the catch-up (U3)

- **Holds:** the daily account and post numbers; unchanged in shape — U3 writes an account row for a missed past day.
- **Table:** `app.instagram_insight_snapshots` (existing, split by month).
- **Sources:** BRIEF.md:12; `instagram-insight.schema.ts:28-81`.
- **Added / Replaced:** none — the once-per-day unique key already makes a late day an upsert.
- **Open:** none — up to 7 ended days back, the account only ([U-D8](decisions.md)).

## Stage 2 — mentions (U4, U5)

### contact — a contact from a mention (U4)

- **Holds:** the people who wrote to the account; U4 creates one from a mention whose author Meepzo can identify.
- **Table:** `app.contacts` (existing).
- **Sources:** BRIEF.md:15; `contact.service.ts:1309-1340`; `contact.constants.ts:70-75`.
- **Added / Replaced:** none to the shape — `came_in_via` already allows `mention` (`20261128110300`).
- **Open:** none — the author's id is read on the mention read; without it, no contact ([U-D9](decisions.md)).

### instagram_mention — the author and the text re-read (U4, U5)

- **Holds:** each @mention; U4 fills its author's id and contact; U5 counts the text reads so the repair stops.
- **Table:** `app.instagram_mentions` (existing, split by month, 90 days).
- **Sources:** BRIEF.md:15, :18; `instagram-mention.schema.ts:34-67`.
- **Added / Replaced:** a count of text reads and when the next may run (proposal).
- **Open:** none — up to 3 more reads ([U-D12](decisions.md)).

```mermaid
erDiagram
  instagram_mention["instagram_mention · CHANGED · app.instagram_mentions"] {
    id id PK
    id contact_id FK "CHANGED: also set for a new person (U4)"
    text mentioned_by_instagram_user_id "CHANGED: filled when Meta gives the author (U4)"
    text text
    boolean is_text_read
    number text_read_count "ADDED"
    datetime next_text_read_at "ADDED"
  }
```

## Stage 3 — comments (U6)

### instagram_comment — the unconfirmed reply (U6)

- **Holds:** each comment and the team's public reply; U6 adds a reply that may exist on Meta (sent, no answer) and its
  settle.
- **Table:** `app.instagram_comments` (existing, split by month, 90 days).
- **Sources:** BRIEF.md:21; `instagram-comment.schema.ts:64-68`, `:144-163`.
- **Added / Replaced:** `reply_state` gains `unconfirmed`; the reply's text and when it is next checked are kept until it
  settles (proposal).
- **Open:** none — up to 3 reads over about 15 minutes; a second reply refused meanwhile ([U-D10](decisions.md)).

```mermaid
erDiagram
  instagram_comment["instagram_comment · CHANGED · app.instagram_comments"] {
    id id PK
    choice reply_state "CHANGED: adds unconfirmed"
    datetime replied_at
    id replied_by_user_id FK "→ user"
    text unconfirmed_reply_text "ADDED"
    datetime reply_check_at "ADDED"
  }
```

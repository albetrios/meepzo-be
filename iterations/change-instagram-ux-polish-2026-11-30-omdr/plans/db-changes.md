# DB changes — change-instagram-ux-polish-2026-11-30-omdr

Mode initial · Intake mode `brief` · Intake hash `eb8578b8e9f9` · 2026-11-30 · Step 5 — matched to the route review
([`routes-final.md`](routes-final.md), rev 1).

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
- **Open:** none. A refusal writes the connection's list (or the account's own) minus the insights permission; a
  reconnect sets `scopes` and `scopes_read_at` back to empty, so the new login's list stands (both reconnect writes).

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
- **Added / Replaced:** none to the shape — `came_in_via` already allows `mention` (`20261128110300`); it is written by
  her first run, as for every contact today ([U-D19](decisions.md)).
- **Open:** none — the author's id is read on the mention read; without it, no contact ([U-D9](decisions.md)).

### instagram_mention — the author and the text re-read (U4, U5)

- **Holds:** each @mention; U4 fills its author's id and contact; U5 counts the text reads so the repair stops.
- **Table:** `app.instagram_mentions` (existing, split by month, 90 days).
- **Sources:** BRIEF.md:15, :18; `instagram-mention.schema.ts:34-67`.
- **Added / Replaced:** `text_reread_count` (0–3, the repair's reads only) and `next_text_read_at` (when the next read
  is due; set at intake for a row with no text, back-filled for existing rows with no text, cleared by the contact
  erase); two checks and a due-listing index, in a migration of their own.
- **Open:** none — up to 3 more reads ([U-D12](decisions.md)).
- **Built (R3):** `app.instagram_mentions.text_reread_count` and `.next_text_read_at`, index
  `idx_instagram_mentions_text_reread_due` (`(next_text_read_at, id) WHERE next_text_read_at IS NOT NULL` — keyed as
  the duty's `(due, id)` keyset; was `(next_text_read_at, organization_id)` until the pre-merge review, edited in place,
  [U-D29](decisions.md)), checks `chk_instagram_mentions_text_reread_count` and
  `chk_instagram_mentions_text_reread_due` — migrations `20261130035930_app_instagram_mentions_text_reread.sql` (the
  columns, the back-fill, the index) and `20261130035931_app_instagram_mentions_text_reread_checks.sql` (the checks);
  `contact_id` and `mentioned_by_instagram_user_id` unchanged in shape ([AS-BUILT R3](../AS-BUILT.md#rows)). The
  back-fill skips a row linked to an erased contact (its read never made due, [U-D26](decisions.md)) and brackets
  `app.contacts` with NO FORCE / FORCE RLS as well, since it reads it.

```mermaid
erDiagram
  instagram_mention["instagram_mention · CHANGED · app.instagram_mentions"] {
    id id PK
    id contact_id FK "CHANGED: also set for a new person (U4)"
    text mentioned_by_instagram_user_id "CHANGED: filled when Meta gives the author (U4)"
    text text
    boolean is_text_read
    number text_reread_count "ADDED"
    datetime next_text_read_at "ADDED"
  }
```

## Stage 3 — comments (U6)

### instagram_comment — the unconfirmed reply (U6)

- **Holds:** each comment and the team's public reply; U6 adds a reply that may exist on Meta (sent, no answer) and its
  settle.
- **Table:** `app.instagram_comments` (existing, split by month, 90 days).
- **Sources:** BRIEF.md:21; `instagram-comment.schema.ts:64-68`, `:144-163`.
- **Added / Replaced:** the stored `reply_state` keeps `none` / `team` and its checks; `unconfirmed` is derived by the
  serializer (as `automation` is) from the new `unconfirmed_reply_*` fields — so a second reply to a team-answered
  comment keeps `team` if Meta never posted it, and no check on the split table is swapped. Added:
  `unconfirmed_reply_text`, `unconfirmed_reply_at`, `unconfirmed_reply_by_user_id` (→ user, cleared when the user is
  removed), `reply_check_count`, `reply_check_at`; three checks and a due index, in a migration of their own.
- **Open:** none — up to 3 reads over about 15 minutes; a second reply refused meanwhile ([U-D10](decisions.md)).
- **Built (R4):** `app.instagram_comments.unconfirmed_reply_text`, `.unconfirmed_reply_at`,
  `.unconfirmed_reply_by_user_id` (key `instagram_comments_unconfirmed_reply_by_user_fk` → `auth.users` `ON DELETE SET
  NULL`, index `idx_instagram_comments_unconfirmed_reply_by_user`), `.reply_check_count`, `.reply_check_at` (index
  `idx_instagram_comments_reply_check_due` — `(reply_check_at, id) WHERE reply_check_at IS NOT NULL`, keyed as the
  duty's `(due, id)` keyset; was `(reply_check_at, organization_id)` until the pre-merge review, edited in place,
  [U-D29](decisions.md); the user key now added after both index builds), checks `chk_instagram_comments_unconfirmed`,
  `chk_instagram_comments_unconfirmed_text`, `chk_instagram_comments_reply_check_count` — migrations
  `20261130050000_app_instagram_comments_unconfirmed_reply.sql` (the columns, the key, the indexes) and
  `20261130050001_app_instagram_comments_unconfirmed_reply_checks.sql` (the checks); `reply_state` and its checks
  unchanged ([AS-BUILT R4](../AS-BUILT.md#rows)).

```mermaid
erDiagram
  instagram_comment["instagram_comment · CHANGED · app.instagram_comments"] {
    id id PK
    choice reply_state
    datetime replied_at
    id replied_by_user_id FK "→ user"
    text unconfirmed_reply_text "ADDED"
    datetime unconfirmed_reply_at "ADDED"
    id unconfirmed_reply_by_user_id FK "ADDED: → user"
    number reply_check_count "ADDED"
    datetime reply_check_at "ADDED"
  }
```

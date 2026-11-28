# DB changes — feat-instagram-engage-2026-11-26-suzw

Mode initial · Intake mode brief · 2026-11-26 · logical types only (the physical design is the route review's, Step 5).

## Overview

```mermaid
erDiagram
  instagram_account["instagram_account · EXISTING · app.instagram_accounts"]
  instagram_media["instagram_media · EXISTING · app.instagram_media"]
  automation_comment_log["automation_comment_log · EXISTING · app.automation_comment_logs"]
  contact["contact · EXISTING · app.contacts"]
  instagram_comment["instagram_comment · NEW · app.instagram_comments"]
  instagram_mention["instagram_mention · NEW · app.instagram_mentions"]
  instagram_account ||--o{ instagram_comment : "ADDED: receives"
  instagram_media ||--o{ instagram_comment : "ADDED: is commented on (by Meta's media id, no key — AS-BUILT R1)"
  instagram_comment |o--o{ automation_comment_log : "ADDED: answered by"
  contact |o--o{ instagram_comment : "ADDED: wrote"
  instagram_account ||--o{ instagram_mention : "ADDED: is mentioned in"
```

## Stage 1 — the comment

### instagram_comment

- **Holds** — one row per comment on the account's posts and reels (any automation or none), so the inbox lists them
  in one place; the team's reply, hide and delete state.
- **Table** — `app.instagram_comments` ([E-D5](decisions.md)).
- **Sources** — B:5-8, B:23, B:32-33, B:38, B:42.
- **Added / Replaced** — new; the per-automation comment log stays (E1).
- **Open** — none: every comment ([E-D2](decisions.md)), kept 90 days ([E-D3](decisions.md)).
- **As built (R1)** — `instagram_media_id`: our media row, nullable → **Meta's media id, NOT NULL, no key** (a comment
  can arrive before its post is stored; stored media has no public id, [E-D13](decisions.md)); `reply_state`:
  `none · automation · team` → **`none · team` stored, `automation` derived at read** from the comment log (K1).
- **As built (Close review)** — route 175's post index `idx_instagram_comments_media` is `(organization_id,
  channel_account_id, instagram_media_id, commented_at DESC, id DESC) WHERE deleted_at IS NULL` (the list's keyset
  order on one post); the webhook writer goes through `createWorkerInstagramCommentRepository` (organization context
  asserted).

```mermaid
erDiagram
  instagram_comment["instagram_comment · NEW · app.instagram_comments"] {
    id id PK
    id organization_id FK
    id channel_account_id FK
    text instagram_media_id "Meta's media id (was FK — AS-BUILT R1)"
    text instagram_comment_id
    text parent_comment_id "a reply's parent"
    id contact_id FK
    text commenter_username
    text commenter_instagram_user_id
    text text
    datetime commented_at
    boolean is_hidden
    datetime hidden_at
    datetime deleted_at "soft delete (B:32)"
    choice reply_state "none · team stored; automation derived (AS-BUILT R1)"
    datetime replied_at
    id replied_by_user_id FK
    datetime created_at
  }
```

## Stage 2 — the mention

### instagram_mention

- **Holds** — one row per @mention of the account in someone's caption or comment (B:9).
- **Table** — `app.instagram_mentions` ([E-D5](decisions.md)).
- **Sources** — B:9-10, B:23-24, B:36-37, B:45.
- **Added / Replaced** — new.
- **As built (R2, R4)** — `mentioned_by_username` ≤ 64 (`CONTACT_USERNAME_MAX_LENGTH`); the text cap 2,200 is the
  shared `INSTAGRAM_TEXT_MAX_CHARACTERS`. CHANGED `app.automations`: + `mention_sources TEXT[] NOT NULL DEFAULT
  {caption,comment}` ([E-D9](decisions.md)); the trigger-type CHECKs on automations and runs + `mention`; the webhook
  event-kind CHECK + `mention`.
- **As built (Close review)** — `text` is `TEXT` + `chk_instagram_mentions_text` (≤ 2,200, as the comments); the
  contact key is **RESTRICT** (contacts are erased in place, CT7 — planned `SET NULL`); `mentioned_at` is the
  **webhook event's time**, not Meta's post time (an old post's caption would land in the DEFAULT part); the once
  rule is a look-up on account + media + comment before the insert, whatever the time; the contact erase also empties
  her mentions from before she was a contact (no link, her username) and the permalink. The two partitioned CHECK
  swaps moved to migrations of their own: `20261128110100` (runs' trigger type), `20261128110200` (events' kind).
- **As built (Close verifier)** — CHANGED `app.contacts`: `chk_contacts_came_in_via` + `mention` (`20261128110300`,
  NOT VALID then validated) — a contact's first run started by a mention saves `came_in_via = 'mention'` (CT3), which
  the CHECK refused (the Drizzle list, read from the channel capabilities, already held it).
- **Open** — Meta's payload and text reads under Unified Login (E7, owner test EO1). Settled: kept 90 days ([E-D3](decisions.md)); both sources start the `mention` trigger ([E-D4](decisions.md)); columns as the route review § 2.3 ([E-D7](decisions.md)).

```mermaid
erDiagram
  instagram_mention["instagram_mention · NEW · app.instagram_mentions"] {
    id id PK
    text public_id "igmn_"
    id organization_id FK
    id channel_account_id FK
    choice source "caption · comment"
    text instagram_media_id "the other account's media"
    text instagram_comment_id "exactly when source = comment"
    id contact_id FK "when already a contact · RESTRICT"
    text mentioned_by_username
    text mentioned_by_instagram_user_id
    text text "≤ 2,200; empty when the read failed"
    bool is_text_read
    text permalink
    text media_type
    datetime mentioned_at "the event time · month split key, kept 90 days"
    datetime created_at
  }
```

Tagged media (B:11) is read live from Meta — no table.

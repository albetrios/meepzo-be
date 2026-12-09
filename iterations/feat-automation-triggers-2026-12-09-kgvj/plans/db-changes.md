# DB changes — feat-automation-triggers-2026-12-09-kgvj

MODE initial · Intake mode brief · Intake hash `401d522262de` · 2026-12-09

One table changes, nothing new, nothing removed. Builds on A1's `published_at` (change-automation-lifecycle).

| Change | Count |
| --- | --- |
| NEW tables | 0 |
| CHANGED tables | 1 (`app.automations`) |
| REMOVED tables | 0 |

## Overview

```mermaid
erDiagram
  channel_account["channel_account · EXISTING · app.channel_accounts"]
  automation["automation · CHANGED · app.automations"]
  instagram_media["instagram_media · EXISTING · app.instagram_media"]
  channel_account ||--o{ automation : "listens on"
  channel_account ||--o{ instagram_media : "owns"
```

## Stage 1 — the automation's trigger fields

### automation (`app.automations`) — CHANGED

- **Holds:** one automation; this iteration adds how its keywords match and when it may start runs.
- **Table:** `app.automations` (existing, FORCE RLS, organization-scoped — unchanged).
- **Sources:** `intake-files/BRIEF.md` What changes 1, 2, 4; Rules "Match modes", "Date window", "`from_post`".
- **Added:** `keyword_match` (choice `contains` · `exact` · `similar` · `any`, always set, default `contains`;
  existing rows backfilled: rows with keywords → `similar`, the rest keep `contains` — T-D7, T-D37: an empty keyword
  list already matches any message, so no `any` fill); `active_starts_at`, `active_ends_at` (optional; end after start when both are
  set — T-D8, T-D16).
- **Replaced:** `target_scope` adds `from_post` (T-D18, T-D19); for `from_post`, `target_starts_at` holds the picked
  post's publish time, set by the save (read-only there).
- **Open:** none.

```mermaid
erDiagram
  automation["automation · CHANGED · app.automations"] {
    id id PK
    id channel_account_id FK
    choice trigger_type
    choice target_scope "CHANGED: adds from_post"
    text target_instagram_media_id "CHANGED: required for from_post"
    datetime target_starts_at "CHANGED: for from_post, the picked post's publish time"
    datetime target_ends_at
    text keywords
    choice keyword_match "ADDED"
    datetime active_starts_at "ADDED"
    datetime active_ends_at "ADDED"
    text ad_id "CHANGED: empty means any ad"
    datetime published_at
  }
```

## Before → after

| Item | Before | After | Why |
| --- | --- | --- | --- |
| How keywords match | one rule: substring, then a one-letter typo | stored choice `contains` / `exact` / `similar` / `any`; today's rule is `similar` | T-D7 |
| "Any" | no keywords on comment-type triggers only | `keyword_match = any` on any keyword-reading trigger, `dm_keyword` included | BRIEF 1 |
| When it may start runs | whenever `live` | `live` and inside `active_starts_at` … `active_ends_at` | T-D8 |
| Post targets | `any`, `specific`, `next`, `between` | + `from_post` | T-D18 |
| `ad_id` on ad triggers | required at go-live | empty = any ad | BRIEF 5 |

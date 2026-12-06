# DB changes — fix-callback-check-head-of-line-2026-12-06-dgne

Mode initial · Baseline `none` · no drop · 2026-12-06. One table changes; nothing new, nothing removed.

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 1 | 0 |

## Overview

```mermaid
erDiagram
  channel_connection["channel_connection · EXISTING · app.channel_connections"]
  channel_connection_check["channel_connection_check · CHANGED · app.channel_connection_checks"]
  channel_connection ||--o{ channel_connection_check : "is checked through"
```

## Stage 1 — `app.channel_connection_checks`

- **Holds:** one token check a Meta callback asked for (deauthorize · data deletion · scheduled), worked by the paced
  duty; now also how many times it was tried and when it may be tried next.
- **Table:** `app.channel_connection_checks` (existing).
- **Sources:** B-02; `channel-connection-check.schema.ts`; `migrations/20261127170000_app_channel_connection_checks.sql`.
- **Added:** `attempt_count` (tries so far, starts at 0) and `next_attempt_at` (when the duty may try it next; the
  request time for a new check) — P-D1, P-D5, P-D8. The duty's read changes from "oldest request first" to "earliest
  next try first, due only".
- **Replaced:** the pending-queue order on `requested_at` (P-D8).
- **Open:** none. **Built (R2):** `migrations/20261206063213_app_channel_connection_checks_next_attempt.sql`; index `idx_channel_connection_checks_next_attempt_pending`; a `>= 0` CHECK on the count — [AS-BUILT R2](../AS-BUILT.md).

```mermaid
erDiagram
  channel_connection_check["channel_connection_check · CHANGED · app.channel_connection_checks"] {
    id id PK
    id organization_id FK "→ organization"
    id channel_connection_id FK "→ channel_connection"
    choice result
    datetime requested_at
    number attempt_count "ADDED"
    datetime next_attempt_at "ADDED"
  }
  channel_connection["channel_connection · EXISTING · app.channel_connections"] {
    id id PK
  }
  channel_connection ||--o{ channel_connection_check : "is checked through"
```

## Before → after

| Item | Before | After | Why |
| --- | --- | --- | --- |
| a deferred check | stays `pending` with its old request time — the front of the queue forever | one more try, next try moved forward (1 → 60 min); `failed` after 8 tries | P-D1, P-D5 |
| the duty's queue order | oldest `requested_at` first | earliest due `next_attempt_at` first | P-D8 |

# DB changes — fix-dm-engine-hardening-2026-11-27-yqjt

Mode initial · Intake mode brief · Intake hash `26350e2b4876` · 2026-11-27 · Stage: Step 4 (D16–D24 applied).
These are proposals at the requirement level. Logical types only; agent-os decides the physical design at kickoff.
Existing tables are named by their live table (`app.*`).

## Overview

```mermaid
erDiagram
  subscription["subscription · EXISTING"]
  message_month_count["message_month_count · CHANGED"]
  contact_tag_count["contact_tag_count · EXISTING"]
  contact_tag_count_delta["contact_tag_count_delta · NEW · app.contact_tag_count_deltas"]
  automation_count["automation_count · EXISTING"]
  automation_count_delta["automation_count_delta · NEW · app.automation_count_deltas"]
  instagram_message["instagram_message · CHANGED"]
  instagram_send_attempt["instagram_send_attempt · CHANGED"]
  instagram_unmatched_echo["instagram_unmatched_echo · NEW · app.instagram_unmatched_echoes"]
  broadcast["broadcast · CHANGED"]
  contact_bulk_action["contact_bulk_action · NEW · app.contact_bulk_actions"]
  instagram_account["instagram_account · CHANGED · app.instagram_accounts"]
  instagram_send_lane["instagram_send_lane · CHANGED · app.instagram_send_lanes"]
  instagram_webhook_event["instagram_webhook_event · CHANGED"]
  sending_state["sending_state · CHANGED"]
  channel_connection["channel_connection · CHANGED"]
  channel_connection_check["channel_connection_check · NEW · app.channel_connection_checks"]
  subscription ||--o{ message_month_count : "ADDED: sets the period of"
  contact_tag_count ||--o{ contact_tag_count_delta : "ADDED: is folded from"
  automation_count ||--o{ automation_count_delta : "ADDED: is folded from"
  instagram_message ||--o{ instagram_send_attempt : "is tried by"
  instagram_send_attempt ||--o| instagram_unmatched_echo : "ADDED: is matched by"
  channel_connection ||--o{ channel_connection_check : "ADDED: is verified by"
```

## Stage 0 — See it

No table changes: gauges and alerts read the existing tables.

## Stage 1 — Counters

### message_month_count (CHANGED)

- **Holds:** the organization's DM count, now per **billing period** instead of per calendar month (O3).
- **Table:** `app.message_month_counts`
- **Sources:** `BRIEF.md:12`, `BRIEF.md:125` (O3), review F10, F19
- **Added:** the period it counts (start and end), read from the subscription and rolled forward. **Replaced:** the calendar month taken from the editable time zone.
- **Decided:** a Free or plan-ended organization counts by a monthly period from its creation day (D24); cutover carries the current month's used (D8).

```mermaid
erDiagram
  message_month_count["message_month_count · CHANGED · app.message_month_counts"] {
    id id PK
    id organization_id FK
    date period_start "CHANGED: renamed from month_start; the period's start date (D41)"
    number slot
    number count
  }
```

### contact_tag_count_delta (NEW)

- **Holds:** the +1 / −1 changes to a tag's contact count, folded into `contact_tag_count` every minute (F14).
- **Table:** `app.contact_tag_count_deltas` (D21)
- **Sources:** `BRIEF.md:12`, review F14
- **Decided:** automation counts get the same treatment (D17), next section. Rows are deleted when folded (D23).

```mermaid
erDiagram
  contact_tag_count_delta["contact_tag_count_delta · NEW · app.contact_tag_count_deltas"] {
    id id PK
    id organization_id FK
    id channel_account_id FK
    id tag_id FK
    number change
    datetime created_at
  }
```

### automation_count_delta (NEW)

- **Holds:** the +1 / −1 changes to an automation's counts (runs, sends), folded into `automation_count` every minute, so intake never locks the automation row (D17, v3 X4).
- **Table:** `app.automation_count_deltas` (D21) · rows deleted when folded (D23)
- **Sources:** `BRIEF.md:12`, D17

```mermaid
erDiagram
  automation_count_delta["automation_count_delta · NEW · app.automation_count_deltas"] {
    id id PK
    id organization_id FK
    id automation_id FK
    choice counter
    number change
    datetime created_at
  }
```

## Stage 2 — Fence the send

### instagram_send_attempt (CHANGED)

- **Holds:** each try of a message; now also the **facts** of that try (F1, F3, F10).
- **Table:** `app.instagram_send_attempts`
- **Sources:** `BRIEF.md:19`, review F1, F3, F8, F10, F16
- **Added:** when the Meta call started, Meta's message id, a payload fingerprint (the counted period comes from the claim's time, D42).

```mermaid
erDiagram
  instagram_send_attempt["instagram_send_attempt · CHANGED · app.instagram_send_attempts"] {
    id id PK
    id instagram_message_id FK
    datetime call_started_at "ADDED"
    text provider_message_id "ADDED"
    text payload_fingerprint "ADDED"
  }
```

### instagram_message (CHANGED)

- **Holds:** the message; gains a count of connection failures separate from real tries (v3: `tries` stays for real attempts).
- **Sources:** `BRIEF.md:19`, review F9

```mermaid
erDiagram
  instagram_message["instagram_message · CHANGED · app.instagram_messages"] {
    id id PK
    number connection_failures "ADDED"
  }
```

### instagram_unmatched_echo (NEW)

- **Holds:** Meta echoes of our sends that matched no record yet, kept 15 minutes (F15, the duplicate net 2).
- **Table:** `app.instagram_unmatched_echoes` (D21) · kept 15 min (D23)
- **Sources:** `BRIEF.md:19`, review F15
- **Open:** which echo fields form the fingerprint for buttons and templates (AMBER A3).

```mermaid
erDiagram
  instagram_unmatched_echo["instagram_unmatched_echo · NEW · app.instagram_unmatched_echoes"] {
    id id PK
    id organization_id FK
    id channel_account_id FK
    id contact_id FK
    text provider_message_id
    text payload_fingerprint
    datetime received_at
  }
```

## Stage 3 — Resume chained work

### broadcast (CHANGED)

- **Holds:** a broadcast; gains where its audience build has reached (F5).
- **Sources:** `BRIEF.md:27`, review F5, F25

```mermaid
erDiagram
  broadcast["broadcast · CHANGED · app.broadcasts"] {
    id id PK
    text audience_cursor "ADDED"
    datetime audience_piece_at "ADDED"
  }
```

### contact_bulk_action (NEW)

- **Holds:** one bulk contact action (tag, untag, delete…), its filter or ids, its status and resume cursor (F5, R1).
- **Table:** `app.contact_bulk_actions` (D16, D21) · kept 90 days after it finishes (D23)
- **Sources:** `BRIEF.md:27`, R1
- **Decided:** the table is added (D16).

```mermaid
erDiagram
  contact_bulk_action["contact_bulk_action · NEW · app.contact_bulk_actions"] {
    id id PK
    id organization_id FK
    id channel_account_id FK
    choice action
    json selection
    choice status
    text cursor
    number done_count
    datetime started_at
    datetime finished_at
  }
```

## Stage 4 — Sweeps that keep up

### instagram_account (CHANGED)

- **Holds:** the Instagram part of an account (1:1); gains when its missed-comment check is next due (F13). Instagram-only, so L3 (D15).
- **Sources:** `BRIEF.md:30`, review F13

```mermaid
erDiagram
  instagram_account["instagram_account · CHANGED · app.instagram_accounts"] {
    id id PK
    datetime next_comment_check_at "ADDED"
  }
```

### instagram_webhook_event (CHANGED)

- **Holds:** the stored webhook event; keeps its **masked** payload for 72 h after processing (O2, F37).
- **Sources:** `BRIEF.md:124`, review F37

```mermaid
erDiagram
  instagram_webhook_event["instagram_webhook_event · CHANGED · app.instagram_webhook_events"] {
    id id PK
    json payload "CHANGED: masked and kept 72 h after processing, then removed"
    datetime payload_expires_at "ADDED"
  }
```

### broadcast_recipient (CHANGED, storage only)

- **Holds:** unchanged fields; the requirement is that old rows leave by time-split parts, not by batch deletes (F36). The physical split is agent-os's.

### instagram_send_lane (CHANGED, behaviour)

- **Holds:** unchanged fields. The account test already lives on the slow lane (`testing_lane`, `testing_until`). Now only the lane that holds the test may end it, and a test never extends a stop (D18, D19, F33).

## Stage 5 — Fairness

### sending_state (CHANGED)

- **Holds:** the platform sending state; the app-limit stop now names the **organization** that caused it (F6).
- **Sources:** `BRIEF.md:34`, review F6, F20

```mermaid
erDiagram
  sending_state["sending_state · CHANGED · app.sending_states"] {
    id id PK
    id app_limit_organization_id "ADDED"
    number app_usage_percent "CHANGED: written by the in-memory meter on 80 / 95 % crossings"
  }
```

## Stage 6 — Meta callbacks

### channel_connection (CHANGED)

- **Holds:** the connection; gains the Meta id returned by `/me` and when its token was last verified (F7).
- **Sources:** `BRIEF.md:40`, review F7

```mermaid
erDiagram
  channel_connection["channel_connection · CHANGED · app.channel_connections"] {
    id id PK
    text provider_user_id "ADDED"
    datetime token_verified_at "ADDED"
  }
```

### channel_connection_check (NEW)

- **Holds:** a token check asked for by a Meta callback, worked off at a paced rate (verify before revoke).
- **Table:** `app.channel_connection_checks` (D21) · kept 90 days (D23)
- **Sources:** `BRIEF.md:40`

```mermaid
erDiagram
  channel_connection_check["channel_connection_check · NEW · app.channel_connection_checks"] {
    id id PK
    id channel_connection_id FK
    choice reason
    choice result
    datetime requested_at
    datetime checked_at
  }
```

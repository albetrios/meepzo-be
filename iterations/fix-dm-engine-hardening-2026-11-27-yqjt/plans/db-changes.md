# DB changes — fix-dm-engine-hardening-2026-11-27-yqjt

Mode initial · Intake mode brief · Intake hash `26350e2b4876` · 2026-11-27 · Stage: Step 4 (D16–D24 applied).
These are proposals at the requirement level. Logical types only; agent-os decides the physical design at kickoff.
`Built` filled at Close (R22, 2026-11-28): each table's final `domain.table`, its migration, the row and its local commit;
the physical detail is the [AS-BUILT](../AS-BUILT.md#rows) row. Twelve migrations: `20261127100000` … `20261127190000` for the rows, and the Close's review fixes
`20261128115200_app_dm_engine_review_fixes.sql` (index renames `uq_` → `idx_`, `provider_user_id` `varchar(64)`, the
limited upkeep stopping at its first lock timeout — [D71](decisions.md)).
Existing tables are named by their live table (`app.*`).

## Overview

```mermaid
erDiagram
  subscription["subscription · EXISTING"]
  message_month_count["message_month_count · CHANGED"]
  contact_tag_count["contact_tag_count · EXISTING"]
  contact_tag_count_delta["contact_tag_count_delta · NEW · app.contact_tag_count_deltas"]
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
- **Built:** `app.message_month_counts` — migration `20261127100000_app_message_month_counts_period.sql` (`month_start` → `period_start`, the day-1 check dropped, D41); the cutover is lazy (D45); the trial → paid carry (BP3) built at Close with no migration — the previous stored period carried once, never into a Free window after a subscription (D65, D67, D68, D70) · R4, `96e16028` + `54c49013`; Close · [AS-BUILT R4](../AS-BUILT.md#rows)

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
- **Built:** `app.contact_tag_count_deltas` — migration `20261127110000_app_contact_tag_count_deltas.sql` (FORCE RLS); the tag is held by its name, as `contact_tag_count` holds it · R5, `54c49013` · [AS-BUILT R5](../AS-BUILT.md#rows)

```mermaid
erDiagram
  contact_tag_count_delta["contact_tag_count_delta · NEW · app.contact_tag_count_deltas"] {
    id id PK
    id organization_id FK
    id channel_account_id FK
    text tag "CHANGED: the tag's name, not an id (as built)"
    number change
    datetime created_at
  }
```

### automation_count_delta — dropped (D46)

Not built: `app.automation_counts` is already sharded by slot. **Built:** — (dropped, D46).

## Stage 2 — Fence the send

### instagram_send_attempt (CHANGED)

- **Holds:** each try of a message; now also the **facts** of that try (F1, F3, F10).
- **Table:** `app.instagram_send_attempts`
- **Sources:** `BRIEF.md:19`, review F1, F3, F8, F10, F16
- **Added:** when the Meta call started, Meta's message id, a payload fingerprint (the counted period comes from the claim's time, D42).
- **Built (R7):** `app.instagram_send_attempts` — migration `20261127120000_app_instagram_send_facts.sql`; index `idx_instagram_send_attempts_message` (the message's attempts, newest first — full, not partial; see [AS-BUILT R7](../AS-BUILT.md)) · `f9dc2b68`.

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

- **Built (R7):** `app.instagram_messages` — `connection_failures` (default 0, never negative) in the same migration · `f9dc2b68`.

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

- **Built (R7):** `app.instagram_unmatched_echoes` in the same migration (FORCE RLS, Meta's id unique per account, the contact `CASCADE`); schema `instagram-message/instagram-unmatched-echo.schema.ts` · `f9dc2b68`; held and matched from R8 (`38b4755d`); the 15-min clean-up in R16 (`3ac9ed53`).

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
- **Built:** `app.broadcasts` — migration `20261127140000_app_broadcasts_audience_cursor.sql` (`audience_cursor`, `audience_piece_at`, the resume index; `cancel_reason` gains `organization_off`, D52) · R12, `12965309` · [AS-BUILT R12](../AS-BUILT.md#rows)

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
- **Built:** `app.contact_bulk_actions` — migration `20261127130000_app_contact_bulk_actions.sql` (FORCE RLS); no public id, plus `token`, `tag`, the actor and `last_piece_at` (D52) · R11, `12965309` · [AS-BUILT R11](../AS-BUILT.md#rows)

```mermaid
erDiagram
  contact_bulk_action["contact_bulk_action · NEW · app.contact_bulk_actions"] {
    id id PK
    id organization_id FK
    id channel_account_id FK
    text token "ADDED (as built): the jobs' handle"
    choice action
    text tag "ADDED (as built)"
    json selection
    text actor_user_public_id "ADDED (as built)"
    choice status
    text cursor
    number done_count
    datetime started_at
    datetime last_piece_at "ADDED (as built)"
    datetime finished_at
  }
```

## Stage 4 — Sweeps that keep up

### instagram_account (CHANGED)

- **Holds:** the Instagram part of an account (1:1); gains when its missed-comment check is next due (F13). Instagram-only, so L3 (D15).
- **Sources:** `BRIEF.md:30`, review F13
- **Built:** `app.instagram_accounts` — migration `20261127150000_app_instagram_accounts_next_comment_check.sql` (required, default now; index not partial, D53) · R14, `a77cfffe` · [AS-BUILT R14](../AS-BUILT.md#rows)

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
- **Built:** `app.instagram_webhook_events` — migration `20261127160000_app_instagram_webhook_hygiene.sql` (`payload_expires_at`, event kind `unsend`, skip reasons `erased` / `unsent`, the per-conversation index used by R19) · R15, `ecc15914` · [AS-BUILT R15](../AS-BUILT.md#rows)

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
- **Built:** `app.broadcast_recipients` — migration `20261127180000_app_broadcast_recipients_split.sql`, split weekly by the broadcast's start (D57); the upkeep one part per commit in `20261127180100_app_partition_upkeep_part_per_commit.sql` · R16, `3ac9ed53` · [AS-BUILT R16](../AS-BUILT.md#rows)

### instagram_send_lane (CHANGED, behaviour)

- **Holds:** unchanged fields. The account test already lives on the slow lane (`testing_lane`, `testing_until`). Now only the lane that holds the test may end it, and a test never extends a stop (D18, D19, F33).
- **Built:** `app.instagram_send_lanes` — no migration (behaviour only) · R17, `e65edd31` · [AS-BUILT R17](../AS-BUILT.md#rows)

## Stage 5 — Fairness

### sending_state (CHANGED)

- **Holds:** the platform sending state; the app-limit stop now names the **organization** that caused it (F6).
- **Sources:** `BRIEF.md:34`, review F6, F20
- **Built:** `app.sending_states` — migration `20261127190000_app_sending_states_app_limit_organization.sql` (`app_limit_organization_id` + check) · R17, `e65edd31`; the usage meter R6, `f9dc2b68` · [AS-BUILT R17](../AS-BUILT.md#rows)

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
- **Built:** `app.channel_connections` — migration `20261127170000_app_channel_connection_checks.sql` (`provider_user_id`, `token_verified_at` + index; `provider_user_id` set to `varchar(64)` at Close, D71) · R20, `ecc15914` · [AS-BUILT R20](../AS-BUILT.md#rows)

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
- **Built:** `app.channel_connection_checks` — the same migration (FORCE RLS, one pending check per connection); kept 90 days, pending never (D57) · R20, `ecc15914`; clean-up R16, `3ac9ed53` · [AS-BUILT R20](../AS-BUILT.md#rows)

```mermaid
erDiagram
  channel_connection_check["channel_connection_check · NEW · app.channel_connection_checks"] {
    id id PK
    id organization_id FK "ADDED (as built)"
    id channel_connection_id FK
    choice reason
    choice result
    datetime requested_at
    datetime checked_at
  }
```

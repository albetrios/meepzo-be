# DB changes — feat-automation-health-2026-12-01-wegr

Mode initial · Intake hash `dab4192df8d7` · 2026-12-01 · Logical types only; the physical design is decided at kickoff
(be-schema-generator, be-sql-design-guard, be-rls-tenant-isolation-guard) and in the route review (Step 5).

| Change | Tables |
| --- | --- |
| NEW | 2 — `automation_outcome_day_count`, `health_problem` |
| CHANGED | 3 — `automation`, `contact_activity`, `instagram_account` |
| REMOVED | 0 |

## Overview

```mermaid
erDiagram
  organization["organization · EXISTING"]
  channel_account["channel_account · EXISTING"]
  instagram_account["instagram_account · CHANGED"]
  channel_connection["channel_connection · EXISTING"]
  automation["automation · CHANGED"]
  contact["contact · EXISTING"]
  contact_activity["contact_activity · CHANGED"]
  automation_outcome_day_count["automation_outcome_day_count · NEW · app.automation_outcome_day_counts"]
  health_problem["health_problem · NEW · app.health_problems"]
  organization ||--o{ automation : "owns"
  channel_account ||--|| instagram_account : "is"
  channel_connection ||--o{ channel_account : "logs in"
  channel_account ||--o{ automation : "runs"
  contact ||--|| contact_activity : "has"
  automation ||--o{ automation_outcome_day_count : "ADDED: is counted in"
  channel_account ||--o{ automation_outcome_day_count : "ADDED: is counted in"
  organization ||--o{ health_problem : "ADDED: has"
  automation |o--o{ health_problem : "ADDED: may have"
  channel_account |o--o{ health_problem : "ADDED: may have"
  channel_connection |o--o{ health_problem : "ADDED: may have"
```

## Stage 1 — counting and the ad window

### automation_outcome_day_count · NEW

- **Holds:** how many times each automation was triggered, sent, skipped, failed or replied to, per account and day,
  with the reason for skipped and failed — so the funnel lasts 13 months after the raw rows are gone (R1).
- **Table:** `app.automation_outcome_day_counts` ([H-D5](decisions.md)).
- **Sources:** `BRIEF.md:5`, `BRIEF.md:61`; coverage R1.
- **Added / replaced:** new; it sits beside `instagram_analytics_day_counts` (which keeps sent / replies / taps
  without reasons) rather than widening it — see Open.
- **Decided:** a table of its own ([H-D5](decisions.md)); kept 13 months ([H-D9](decisions.md)).

```mermaid
erDiagram
  automation_outcome_day_count["automation_outcome_day_count · NEW · app.automation_outcome_day_counts"] {
    id id PK
    id organization_id FK
    id channel_account_id FK
    id automation_id FK
    date day
    choice outcome "triggered, sent, skipped, failed, replied"
    choice reason "why skipped or failed; empty otherwise"
    number count
  }
```

### contact_activity · CHANGED

- **Holds (added):** when this person's current ad-started conversation began — her first message after clicking a
  Click-to-Direct ad — so automations may follow up for up to 7 days instead of 24 hours (R12).
- **Table:** `app.contact_activities` (existing).
- **Sources:** `BRIEF.md:27`, `BRIEF.md:55`, `BRIEF.md:71`; coverage R12.
- **Decided:** built — Meta's Instagram Login messaging page confirms the 7-day rule (checked 2026-12-01, [H-D18](decisions.md)); one window rule for every caller ([routes-final § 4](routes-final.md) AW3).

```mermaid
erDiagram
  contact_activity["contact_activity · CHANGED"] {
    id id PK
    id contact_id FK
    datetime last_direct_message_received_at
    datetime ad_conversation_started_at "ADDED"
  }
```

## Stage 2 — health state and problems

### health_problem · NEW

- **Holds:** one row per problem episode — what is wrong (token expiring or expired, a missing permission, insights
  refused, webhooks silent, account disconnected, delivery failing, delivery stopped), on which automation, account or
  connection, when it opened, when it was last seen, when it was resolved, and when the team was told. A problem that
  is fixed and comes back is a new episode, which is what lets an alert go out again (R10).
- **Table:** `app.health_problems` ([H-D6](decisions.md)).
- **Sources:** `BRIEF.md:10`, `BRIEF.md:19–26`, `BRIEF.md:51`, `BRIEF.md:63`, `BRIEF.md:69`; coverage R2, R5–R7, R9, R10.
- **Decided:** its own table ([H-D6](decisions.md)); resolved episodes kept 90 days ([H-D9](decisions.md)); thresholds [H-D13](decisions.md) (AMBER).

```mermaid
erDiagram
  health_problem["health_problem · NEW · app.health_problems"] {
    id id PK
    id organization_id FK
    choice subject "automation, instagram account, connection"
    id automation_id FK "when the subject is an automation"
    id channel_account_id FK "the account concerned"
    id channel_connection_id FK "when the subject is a connection"
    choice kind "token expiring, token expired, permission missing, insights refused, webhooks silent, account disconnected, delivery failing, delivery stopped"
    json detail "counts, Meta codes, the permission names — no personal data"
    datetime opened_at
    datetime last_seen_at
    datetime resolved_at
    datetime notified_at
    boolean notified_by_existing_notice "a check already told the team (HP6)"
  }
```

### automation · CHANGED

- **Holds (added):** the automation's current health — status, the one deciding reason, since when — and when it last
  delivered and last failed, so lists read it without counting (R2). Written by the evaluation only, without changing
  the automation's last-edited time ([routes-final § 2](routes-final.md) HP5).
- **Table:** `app.automations` (existing).
- **Sources:** `BRIEF.md:10`, `BRIEF.md:63`.

```mermaid
erDiagram
  automation["automation · CHANGED"] {
    id id PK
    choice status "draft, live, paused (unchanged)"
    choice health_status "ADDED: healthy, degraded, stopped; empty unless live"
    choice health_reason "ADDED"
    datetime health_since "ADDED"
    datetime last_delivered_at "ADDED"
    datetime last_failed_at "ADDED"
  }
```

### instagram_account · CHANGED

- **Holds (added):** when the account last received any webhook event and since when it has been silent, for the
  account-health read and the silence detector (R4, R5).
- **Table:** `app.instagram_accounts` (existing; `messages_webhook_seen_at` / `messages_webhook_missing_at` stay).
- **Sources:** `BRIEF.md:15`, `BRIEF.md:19`.

```mermaid
erDiagram
  instagram_account["instagram_account · CHANGED"] {
    id id PK
    datetime messages_webhook_seen_at
    datetime last_event_received_at "ADDED"
    datetime webhooks_silent_since "ADDED"
  }
```

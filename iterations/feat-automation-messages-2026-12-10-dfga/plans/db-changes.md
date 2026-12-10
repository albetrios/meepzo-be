# DB changes — feat-automation-messages-2026-12-10-dfga

MODE initial · Intake mode brief · Intake hash `e9c2c7f87599` · 2026-12-10

No new table. Four existing tables change: three only inside a `json` field, one only in an allowed-values check. Builds on A1 and A2.

| Change | Count |
| --- | --- |
| NEW tables | 0 |
| CHANGED tables | 4 (`app.automations`, `app.automation_runs`, `app.broadcasts`, `app.instagram_outgoing_messages`) |
| REMOVED tables | 0 |

## Overview

```mermaid
erDiagram
  automation["automation · CHANGED · app.automations"]
  automation_run["automation_run · CHANGED · app.automation_runs"]
  broadcast["broadcast · CHANGED · app.broadcasts"]
  instagram_outgoing_message["instagram_outgoing_message · CHANGED · app.instagram_outgoing_messages"]
  instagram_media["instagram_media · EXISTING · app.instagram_media"]
  automation ||--o{ automation_run : "runs"
  automation_run ||--o{ instagram_outgoing_message : "sends"
  broadcast ||--o{ instagram_outgoing_message : "sends"
  instagram_media ||--o{ automation : "ADDED: next_live locks to"
```

## Stage 1 — the automation's steps and Live scope

### automation (`app.automations`) — CHANGED

- **Holds:** one automation; this iteration adds message versions, the "no reply" condition and the hello wait inside
  `steps`, and two Live scopes.
- **Table:** `app.automations` (existing, FORCE RLS, organization-scoped — unchanged).
- **Sources:** `intake-files/BRIEF.md` What changes 1, 2, 3, 5; Rules "Versions", "No reply", "Hello wait", "Live".
- **Added:** inside `steps`: `messages[].versions` (1–3 bodies of the message's kind), `messages[].condition` adds
  `no_reply`, `hello.wait` (`now` · `human` · `slow`). `target_scope` adds `any_live` and `next_live`; `next_live`
  uses the existing lock fields (`next_post_status`, `target_instagram_media_id` once locked) — R8.
- **Replaced:** stored `live_comment` rows' `target_scope` `any` → `any_live` (M-D16).
- **Open:** none.

```mermaid
erDiagram
  automation["automation · CHANGED · app.automations"] {
    id id PK
    choice trigger_type
    choice target_scope "CHANGED: adds any_live, next_live"
    choice next_post_status "CHANGED: also next_live's lock"
    text target_instagram_media_id "CHANGED: also the locked Live"
    json steps "CHANGED: messages[].versions, messages[].condition no_reply, hello.wait"
  }
```

**Built (R1):** migrations `20261210053855` + `20261210053856`; `live_comment` also keeps the previous release's `any` for one release ([M-D24](decisions.md), [AS-BUILT R1](../AS-BUILT.md)).

## Stage 2 — the run's drawn versions

### automation_run (`app.automation_runs`) — CHANGED

- **Holds:** one run; this iteration keeps the version drawn for each message.
- **Table:** `app.automation_runs` (existing).
- **Sources:** `BRIEF.md` What changes 1; Rule "Versions — pick".
- **Added:** `version_numbers.messages` (message number → version number) inside the existing `json`.
- **Replaced:** none. **Open:** none.

```mermaid
erDiagram
  automation_run["automation_run · CHANGED · app.automation_runs"] {
    id id PK
    id automation_id FK
    json version_numbers "CHANGED: adds messages"
  }
```

## Stage 3 — the broadcast's messages

### broadcast (`app.broadcasts`) — CHANGED

- **Holds:** one broadcast; its `messages` reuse the automation message shape, so they gain `versions` and
  `condition: no_reply` with no change to the broadcast's own files.
- **Table:** `app.broadcasts` (existing; Developer B's folder — no file change planned).
- **Sources:** `BRIEF.md` What changes 1, 2; Rule "No reply … Applies to broadcasts too".
- **Added:** inside `messages`: `versions`, `condition: no_reply`. **Replaced:** none.
- **Open:** whether a broadcast's first message may carry `no_reply` (there is no previous message) — refused like
  the automation's first message; the refusal path sits in the shared message schema or the broadcast's own check
  (route review).

```mermaid
erDiagram
  broadcast["broadcast · CHANGED · app.broadcasts"] {
    id id PK
    json messages "CHANGED: versions, condition no_reply"
  }
```

## Stage 4 — the outgoing message's reasons

### instagram_outgoing_message (`app.instagram_outgoing_messages`) — CHANGED

- **Holds:** one waiting or sent message; this iteration adds the skip reason `replied` and the text picture's own row.
- **Table:** `app.instagram_outgoing_messages` (existing, split by week, FORCE RLS — unchanged).
- **Sources:** `BRIEF.md` What changes 2; routes-final AS6–AS8.
- **Added:** `reason` allows `replied`. A text message with a picture now saves its `image` row too (the key already
  allows it — F2). **Replaced:** none. **Open:** none (M-D20).

```mermaid
erDiagram
  instagram_outgoing_message["instagram_outgoing_message · CHANGED · app.instagram_outgoing_messages"] {
    id id PK
    number message_number
    choice message_kind
    number version_number
    choice reason "CHANGED: adds replied"
  }
```

**Built (R1):** migration `20261210053857`; plus `20261210053858` — `app.automation_outcome_day_counts`' reason check takes `replied` too (the outcome counts mirror the message reasons) ([AS-BUILT R1](../AS-BUILT.md)).

## Context — unchanged tables this iteration reads

- `app.broadcast_recipients` — `version_number` (exists, 1–3, empty today) gets the per-recipient draw (M-D21).
- `app.contact_activity` — `last_direct_message_received_at` is the "no reply" signal (R4).
- `app.instagram_media` — `live_ended_at` (exists) is read for the Live lock and the Live end.

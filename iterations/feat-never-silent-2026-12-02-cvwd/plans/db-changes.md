# DB changes — feat-never-silent-2026-12-02-cvwd

MODE initial · Intake hash `05090ad57aca` · 2026-12-02 · matched to the route review (final 2026-12-02)

| Change | Count |
| --- | --- |
| NEW tables | 0 (planned) |
| CHANGED tables | 6 (allowed values and a few fields) |
| REMOVED tables | 0 |

```mermaid
erDiagram
  instagram_outgoing_message["instagram_outgoing_message · CHANGED · app.instagram_outgoing_messages"]
  instagram_send_attempt["instagram_send_attempt · CHANGED · app.instagram_send_attempts"]
  automation_outcome_day_count["automation_outcome_day_count · CHANGED · app.automation_outcome_day_counts"]
  health_problem["health_problem · CHANGED · app.health_problems"]
  instagram_account["instagram_account · CHANGED · app.instagram_accounts"]
  automation_comment_log["automation_comment_log · CHANGED · app.automation_comment_logs"]
  instagram_account ||--o{ instagram_outgoing_message : "sends"
  instagram_outgoing_message ||--o{ instagram_send_attempt : "is tried by"
  instagram_account ||--o{ health_problem : "has"
```

## Stage 1 — reasons and facts (routing guard)

### instagram_outgoing_message · instagram_send_attempt · automation_outcome_day_count

- **Holds:** a message's settled reason; an attempt's result group; the funnel's reason per outcome.
- **Sources:** BRIEF.md:9, BRIEF.md:31; reconciliation RC-a.
- **Changed:** each allowed-values list gains the routing reason (proposed name `conversation_owned_elsewhere`), so subcode 2534037 stops settling as `person_error`. Logical change only: one more allowed value.
- **Open:** the exact name (Step 4); whether the attempt's result group splits from `other_app` or keeps it with a sub-reason.

```mermaid
erDiagram
  instagram_outgoing_message["instagram_outgoing_message · CHANGED"] {
    id id PK
    choice reason "CHANGED: adds the routing reason"
  }
  instagram_send_attempt["instagram_send_attempt · CHANGED"] {
    id id PK
    choice result_group "CHANGED: the routing case named (pending)"
  }
  automation_outcome_day_count["automation_outcome_day_count · CHANGED"] {
    id id PK
    choice reason "CHANGED: skipped and failed lists add the routing reason"
  }
```

### instagram_account

- **Holds:** the account's routing facts.
- **Sources:** BRIEF.md:9; RC-c, RC-d.
- **Added (proposed, N-D8):** only from what Instagram sends — when a send was last refused with 2534037 or a hand-off field last arrived, and that last hand-off reason; account level, nothing per conversation.

```mermaid
erDiagram
  instagram_account["instagram_account · CHANGED"] {
    id id PK
    datetime routing_owned_elsewhere_at "ADDED (proposed)"
    choice last_handoff_reason "ADDED (proposed): purchase_intent, payment_received, human_requested, other"
  }
```

### health_problem

- **Holds:** problem episodes.
- **Sources:** BRIEF.md:9.
- **Changed:** the kind list gains an account kind (proposed `conversation_routing`).

```mermaid
erDiagram
  health_problem["health_problem · CHANGED"] {
    id id PK
    choice kind "CHANGED: adds conversation_routing (account subject)"
  }
```

## Stage 2 — the trace's missing record (N-D7)

### automation_comment_log

- **Holds:** one comment's handling per automation.
- **Sources:** BRIEF.md:7, BRIEF.md:36; RC-b.
- **Changed (N-D7):** a comment no automation matched is also logged — on an account with a live comment automation — with status `nothing_matched` and no automation; the automation link becomes optional for that status only.

## Stage 3 — Meta names only (F1–F3)

No structural change expected: the account-insight snapshot and the story insights store their metrics by name; only the names asked for and accepted change (BRIEF.md:32). Kickoff confirms against the schema.

## As built (R3, 2026-12-02)

- `app.instagram_send_attempts.result_group`: varchar(20) → **varchar(30)**, shape CHECK `^[a-z_]{1,30}$` — `conversation_owned_elsewhere` is 28 characters (not in the plan; agent-os decided). In its own migration `20261202120100_app_instagram_send_attempts_result_group_widen.sql` (the pre-merge SQL review: the send path's lock is not held through the other tables), one `ALTER TABLE`.
- `app.instagram_accounts.routing_owned_elsewhere_at` (timestamptz, null) and `last_handoff_reason` (varchar(20), null, CHECK on `purchase_intent`, `payment_received`, `human_requested`, `other`) — as planned.
- The three value CHECKs (outgoing-message reason, outcome-count reason, health-problem kind) restated with the new values — as planned. The `conversation_routing` problem reads `sent` send attempts after the fact (index `idx_instagram_send_attempts_account`); no new index.


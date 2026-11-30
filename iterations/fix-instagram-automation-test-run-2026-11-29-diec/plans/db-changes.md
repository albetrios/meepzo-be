# DB changes — fix-instagram-automation-test-run-2026-11-29-diec

Mode initial · Intake mode brief · Intake hash `07f3f58e86eb` · 2026-11-29 · Stage: Step 4 (D4–D9 applied).
Proposals at the requirement level, logical types only; agent-os decides the physical design at kickoff.
Existing tables are named by their live table (`app.*`). No new table: two tables change;
every other finding writes columns that already exist.

## Overview

```mermaid
erDiagram
  instagram_webhook_event["instagram_webhook_event · CHANGED · app.instagram_webhook_events"]
  automation_run["automation_run · EXISTING · app.automation_runs"]
  automation_comment_log["automation_comment_log · CHANGED · app.automation_comment_logs"]
  instagram_comment["instagram_comment · EXISTING · app.instagram_comments"]
  contact["contact · EXISTING · app.contacts"]
  instagram_outgoing_message["instagram_outgoing_message · EXISTING · app.instagram_outgoing_messages"]
  instagram_webhook_event ||--o| automation_run : "starts"
  automation_run ||--o| automation_comment_log : "logs a comment start in"
  instagram_comment ||--o| automation_comment_log : "is answered in"
  contact ||--o{ automation_run : "is run for"
  automation_run ||--o{ instagram_outgoing_message : "sends"
```

## Stage 1 — Reasons that name the real case

### instagram_webhook_event — T7

- **Holds:** every Instagram webhook event and how it was handled.
- **Table:** `app.instagram_webhook_events` (EXISTING, split by day).
- **Sources:** `BRIEF.md:23`, `:87`, `:99`; `instagram-webhook-event.schema.ts:164`; `instagram-webhook-intake.processor.ts`.
- **Added:** why a handled event started no run (`ignored_reason`), its allowed values named by start type (`once_per_day` for a DM keyword, `once_per_story` for a story reply, `once_per_post` for a comment, plus the other held reasons a DM or story start can get).
- **Replaced:** nothing. The intake `skip_reason` keeps its meaning (the event was not processed).
- **Open:** none ([D4](decisions.md)).
- **Decided:** [D4](decisions.md).

```mermaid
erDiagram
  instagram_webhook_event["instagram_webhook_event · CHANGED · app.instagram_webhook_events"] {
    id id PK
    choice status
    choice skip_reason
    choice ignored_reason "ADDED"
  }
```

- **Built (R2):** `ignored_reason` (`varchar(30)`, `chk_instagram_webhook_events_ignored_reason` = `AUTOMATION_RUN_IGNORED_REASONS`, `chk_instagram_webhook_events_ignored`: only on `processed`). List: [AS-BUILT](../AS-BUILT.md) R2, [D17](decisions.md). **Written (R10):** by the intake after the run engine (`recordIgnoredReason`, [D23](decisions.md)); route 62 returns it.

### automation_comment_log — T6, N4

- **Holds:** one row per comment an automation matched: the reply, the hide and the run's outcome.
- **Table:** `app.automation_comment_logs` (EXISTING).
- **Sources:** `BRIEF.md:22`, `:32`, `:86`, `:98`, `:103`; `automation-comment-log.schema.ts:74`, `:93`, `:218`; `automation-run.constants.ts:190`.
- **Added:** `hide_skip_reason` (why a hide was skipped).
- **Replaced:** `public_reply_skip_reason` allows every reason a waiting public reply can be skipped with (today only `duplicate`, `random`, `hour_limit`, `deleted_comment`). `public_reply_text` is now written when the reply is sent (no shape change).
- **Open:** none.

```mermaid
erDiagram
  automation_comment_log["automation_comment_log · CHANGED · app.automation_comment_logs"] {
    id id PK
    text public_reply_text "CHANGED: now written when the reply is sent"
    datetime public_reply_at
    choice public_reply_status
    choice public_reply_skip_reason "CHANGED: every reply skip reason"
    choice hide_status
    choice hide_skip_reason "ADDED"
  }
```

- **Built (R1):** `public_reply_skip_reason` (`varchar(20)`, `chk_automation_comment_logs_public_reply_skip_reason` = `AUTOMATION_PUBLIC_REPLY_SKIP_REASONS`), `hide_skip_reason` (`varchar(20)`, `chk_automation_comment_logs_hide_skip_reason` = `AUTOMATION_HIDE_SKIP_REASONS`, `chk_automation_comment_logs_hide_skipped`). Lists: [AS-BUILT](../AS-BUILT.md) R1, [D16](decisions.md).
- **Written (R9):** `public_reply_text` (on a `sent` reply, the text as it went), `public_reply_skip_reason` / `hide_skip_reason` (on a listed `skipped`), for any run state. [AS-BUILT](../AS-BUILT.md) R9, [D22](decisions.md).

## Stage 2 — Columns that exist and are now written

No shape change. Listed so the review sees every table this iteration writes.

| Table | Field | Written by (after) | Finding |
| --- | --- | --- | --- |
| `app.contacts` | `is_following_account`, `follow_checked_at` | the profile read and the follow check; the run still checks live ([D5](decisions.md)) — **Written (R11):** `recordContactProfile` from `toContactProfile` and `applyFollowCheckResult` ([AS-BUILT](../AS-BUILT.md)) | T5 |
| `app.instagram_comments` | `is_hidden`, `hidden_at` | the automation's hide step, not only routes 177 / 178 (built: `markHiddenByInstagramCommentId` R8, called on a sent hide R12) | N2 |
| `app.instagram_mentions` | `is_text_read` | `false` when Meta's answer lacks the field — **Written (R15):** the mention readers answer `null`, the intake's `isTextRead: read !== null` ([AS-BUILT](../AS-BUILT.md)) | N5 |
| `app.broadcast_recipients`, `app.broadcasts` | the `sent` result, `replied_at`, the counts | a DM proved `sent` late (N1); a reply, tap or chat-open on a skipped event (N3, [D6](decisions.md)) | N1, N3 |
| the conversation messages, `app.instagram_analytics_day_counts` | the DM and `dms_sent` | a DM proved `sent` late | N1 |

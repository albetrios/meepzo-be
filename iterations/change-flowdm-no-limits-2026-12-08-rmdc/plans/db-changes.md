# DB changes — change-flowdm-no-limits-2026-12-08-rmdc

Iteration `change-flowdm-no-limits-2026-12-08-rmdc` · MODE initial (Baseline none) · Intake `brief`,
hash `2b4577f1a75b` · 2026-12-08 · **release 1 of 2** (D12).

**No new table, no new column, nothing dropped in release 1.** Production runs the migrations before the
new code rolls out (`docs/reference/data/migrations.md` › Expand / contract), and the running code
parses plan features strictly, so release 1 only **changes values** and **stops writing** what release
2 drops (K1). Release 2 is listed at the end.

## Overview

```mermaid
erDiagram
  organization["organization · EXISTING · tenancy.organizations"]
  plan["plan · CHANGED · billing.plans"]
  organization_entitlement_override["organization_entitlement_override · CHANGED · billing.organization_entitlement_overrides"]
  subscription["subscription · CHANGED · billing.subscriptions"]
  trial_account["trial_account · EXISTING · billing.trial_accounts"]
  channel_account["channel_account · CHANGED · app.channel_accounts"]
  instagram_send_stop["instagram_send_stop · CHANGED · app.instagram_send_stops"]
  message_month_count["message_month_count · EXISTING · app.message_month_counts"]
  organization ||--o{ subscription : "pays for"
  plan ||--o{ subscription : "is bought as"
  organization ||--o{ organization_entitlement_override : "is granted"
  organization ||--o{ trial_account : "trialled"
  organization ||--o{ channel_account : "connects"
  channel_account ||--o{ instagram_send_stop : "is stopped by"
  organization ||--o{ message_month_count : "counts DMs in"
```

## Stage 1 — plan data (ROUTE R1)

### plan

- **Holds:** each plan's price and its features — two limits, priority support and one on / off switch per feature.
- **Table:** `billing.plans` (EXISTING table; values change).
- **Sources:** `BRIEF.md:21`, `:24`, `:12`, `:19`; D3 (v18), D11, D18, D26.
- **Changed:** Free and the retired Starter, Growth and Pro rows turn on `multiple_public_reply_lines`, `message_versions`, `past_comments`, `extra_delay` (Creator and Studio already have them). `message_month_limit` and `channel_accounts_max` stay stored but are **read as optional and ignored** (release 2 strips them). `included_seats` is no longer read (release 2 drops it). `audit_log` is **not** written yet (D26). Built in R1 by migration `20261208175602_billing_free_plan_reply_lines_versions_comments_delay.sql` ([AS-BUILT R1](../AS-BUILT.md#rows)).
- **Open:** D26 — confirm the audit-log switch turns on for Studio in release 2.

```mermaid
erDiagram
  plan["plan · CHANGED · billing.plans"] {
    id id PK
    text name
    json features "CHANGED: Free and retired rows turn on 4 switches; the 2 limit keys stay stored, read as optional and ignored"
    number included_seats "CHANGED: no longer read (dropped in release 2)"
  }
```

### organization_entitlement_override

- **Holds:** a per-workspace exception to the plan, set by a platform admin (key, value, until when).
- **Table:** `billing.organization_entitlement_overrides` (EXISTING; FORCE RLS).
- **Sources:** D16, D23, D26.
- **Changed:** rows whose key is `message_month_limit` or `channel_accounts_max` are soft-deleted (the code that reads overrides refuses an unknown key, and it reads expired rows too). The allowed keys gain `audit_log` (support can grant the audit log, D16). Release 2 removes the two limit keys from the allowed list. Built in R1 by migration `20261208175603_billing_entitlement_overrides_audit_log_retired_limits.sql`: the key check holds the 14 stored keys (`ENTITLEMENT_OVERRIDE_STORED_KEYS`) ([AS-BUILT R1](../AS-BUILT.md#rows)).
- **Open:** none.

```mermaid
erDiagram
  organization_entitlement_override["organization_entitlement_override · CHANGED · billing.organization_entitlement_overrides"] {
    id id PK
    id organization_id FK
    choice key "CHANGED: adds audit_log; the 2 limit keys no longer used"
    datetime deleted_at "CHANGED: set on every row keyed to a removed limit"
  }
```

## Stage 2 — what the code stops writing (ROUTE R3, R4, R6)

### subscription

- **Holds:** a workspace's paid plan at Stripe, its status, period and scheduled change.
- **Table:** `billing.subscriptions` (EXISTING).
- **Sources:** `BRIEF.md:27`, `:29`, `:19`; D6, D13, D15, D20.
- **Changed:** a subscription made without Stripe starts `ACTIVE`, not `TRIALING` (D20). `seats` is no longer written or read, and `downgrade_keep` is no longer written (both dropped in release 2). No new subscription starts a trial; `trial_end` stays for the running trials and as history.
- **Open:** none.

```mermaid
erDiagram
  subscription["subscription · CHANGED · billing.subscriptions"] {
    id id PK
    id organization_id FK
    id plan_id FK
    choice status "CHANGED: a subscription made without Stripe starts ACTIVE, not TRIALING"
    number seats "CHANGED: no longer written or read (dropped in release 2)"
    json downgrade_keep "CHANGED: no longer written (dropped in release 2)"
    datetime trial_end
  }
```

### trial_account

- **Holds:** one trial per workspace and per Instagram account.
- **Table:** `billing.trial_accounts` (EXISTING; FORCE RLS).
- **Sources:** `BRIEF.md:27`; D6, D17.
- **Changed:** nothing in release 1 — no new trial starts, so no new trial adds rows; an account connected while a trial from before the deploy is still running (at most 7 days) is still recorded, as today. Existing rows stay. Dropped in release 2 (D17).
- **Open:** none.

```mermaid
erDiagram
  trial_account["trial_account · EXISTING · billing.trial_accounts"] {
    id id PK
    id organization_id FK
    text instagram_user_id
  }
```

## Stage 3 — releasing what the old limits hold (ROUTE R2, R3, R7)

### channel_account

- **Holds:** a connected social account and why it is stopped, if it is.
- **Table:** `app.channel_accounts` (EXISTING).
- **Sources:** `BRIEF.md:12`, `:19`; D14, D21.
- **Changed:** nothing writes `plan_downgrade` (account cap) or `plan_limit` (DM month limit) any more; the 15-minute plan-stop repair releases the accounts holding them within minutes of the deploy (WC-6, D27). Both values stay allowed as history (D21); release 2 narrows the allowed list.
- **Open:** none.

```mermaid
erDiagram
  channel_account["channel_account · CHANGED · app.channel_accounts"] {
    id id PK
    id organization_id FK
    choice plan_stop_reason "CHANGED: plan_downgrade and plan_limit no longer written; cleared once after the deploy"
    datetime plan_stopped_at
  }
```

### instagram_send_stop

- **Holds:** each stop of an account's sending, open until lifted, kept as history.
- **Table:** `app.instagram_send_stops` (EXISTING).
- **Sources:** `BRIEF.md:12`, `:19`; D14, D21.
- **Changed:** open stops with reason `plan_limit` or `plan_downgrade` are ended by the month wake (WC-4), which in release 1 lifts them without waiting for the month to turn (D27); nothing opens one again. Ended rows stay as history.
- **Open:** none.

```mermaid
erDiagram
  instagram_send_stop["instagram_send_stop · CHANGED · app.instagram_send_stops"] {
    id id PK
    id channel_account_id FK
    choice reason "CHANGED: plan_limit and plan_downgrade no longer opened"
    datetime ended_at "CHANGED: set on every open plan_limit / plan_downgrade stop after the deploy"
  }
```

### message_month_count

- **Holds:** how many DMs a workspace sent in a counting period.
- **Table:** `app.message_month_counts` (EXISTING — **kept unchanged**, K6).
- **Sources:** `BRIEF.md:12`; D9.
- **Changed:** nothing; it is still written on every send and read by the usage page — never to refuse.
- **Open:** none.

```mermaid
erDiagram
  message_month_count["message_month_count · EXISTING · app.message_month_counts"] {
    id organization_id FK
    date period_start
    number count
  }
```

## Release 2 (out of scope here — the follow-up iteration)

| Table | Release 2 change |
| --- | --- |
| `billing.plans` | strip `message_month_limit`, `channel_accounts_max` from `features` and rewrite its check; drop `included_seats`; turn on `audit_log` for Studio (D26) |
| `billing.organization_entitlement_overrides` | remove the two limit keys from the allowed list; allow on / off values only (D31) |
| `billing.subscriptions` | drop `seats`, `downgrade_keep` and their checks; drop the two trial indexes; the status no longer defaults to `TRIALING` (D31) |
| `billing.trial_accounts` | drop the table and its cross-workspace lookup function (D17) |
| `app.channel_accounts` | remove `plan_downgrade` and `plan_limit` from the allowed stop reasons |

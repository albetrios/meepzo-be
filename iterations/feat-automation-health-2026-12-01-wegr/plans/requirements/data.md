# Data — feat-automation-health

Diagrams and per-table detail: [`db-changes.md`](../db-changes.md); the physical design: [`routes-final.md`](../routes-final.md).

| Id | Requirement | New / changed |
| --- | --- | --- |
| `data.delivery-counts` | Every automation outcome (triggered, ignored, sent, unknown, skipped, failed, expired, replied) is counted per account, automation, day and reason, kept 13 months ([db-changes › automation_outcome_day_count](../db-changes.md)) | NEW |
| `data.health-problems` | One record per problem episode — kind, subject, opened, last seen, resolved, notified — at most one open per subject and kind; resolved kept 90 days ([db-changes › health_problem](../db-changes.md)) | NEW |
| `data.health-state` | Each live automation carries its health status, deciding reason, since, last delivered and last failed — written by the evaluation only, never as a user edit ([db-changes › automation](../db-changes.md)) | NEW (fields on an existing record) |
| `data.account-signals` | Each Instagram account records when it last received an event and since when it has been silent ([db-changes › instagram_account](../db-changes.md)) | NEW (fields on an existing record) |
| `data.ad-conversation-start` | Each contact records when her current ad-started conversation began ([db-changes › contact_activity](../db-changes.md)) | NEW (field on an existing record) |

## Before → after

none — every requirement here is NEW (fields added to existing records change nothing that is there).

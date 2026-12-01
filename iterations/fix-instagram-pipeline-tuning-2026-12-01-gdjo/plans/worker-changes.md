# Worker changes — fix-instagram-pipeline-tuning-2026-12-01-gdjo

Lite · Intake mode `brief` · 2026-12-01.

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 3 | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | the 19 every-minute repair duties | each at its own second of the minute (index × 3 s), still once a minute | the database slots' load | as today | nobody | T2 | BRIEF.md | the 19 schedulers `instagram-repair-<duty>` on `instagram-sending-repair`, cron `instagramSendRepairDutyCron(index)` = `<index × 3> * * * * *` — [AS-BUILT R3](../AS-BUILT.md) |
| WC-2 | CHANGED | the every-minute webhook pick-up also raises old comment intake jobs | every minute, as today | comment intake jobs' priority | a failed raise is logged; the job keeps its priority | nobody | T3 | BRIEF.md | job `reclaim-instagram-webhook-events` on `instagram-webhook` → `raiseAgedInstagramCommentIntakeJobs`: waiting `intake-comments` jobs older than `INSTAGRAM_COMMENT_INTAKE_AGE_MINUTES` (2) → `changePriority({ priority: 1, lifo: true })`, read from the priority-5 band only up to the first younger job; a vanished or taken job is a skip (P-D13) — [AS-BUILT R4](../AS-BUILT.md) |
| WC-3 | CHANGED | the metrics refresh also reads the oldest waiting job per queue and the Meta usage bands | on each metrics refresh, as today | metrics only | a failed read is logged; the queue's age series is dropped until the next good read (P-D13) | nobody (alerts, when configured) | T1 | BRIEF.md | `refreshBullMQQueueGauges` → `readQueueOldestWaitingSeconds` per queue (`bullmq_queue_oldest_waiting_seconds{queue}`); `meta_usage_percent_max` / `meta_usage_connections{band}` collected at the scrape from this process's Meta answers (memory, not the table); plus `worker_database_slot_wait_seconds{limiter,class}` and `worker_database_slot_given_back_total{limiter,queue}` from the slot limiter — [AS-BUILT R2](../AS-BUILT.md) |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | repair duties | start time | all 19 at second 0 | spread over seconds 0–54 | T2, P-D6 |
| WC-2 | webhook pick-up | comment ageing | none — comments wait behind any DM job | a comment job waiting > 2 min is raised to priority 1 | T3, P-D7 |
| WC-3 | metrics refresh | what it reads | queue counts | + oldest waiting age per queue; Meta usage max and bands from the process's own Meta answers | T1, P-D5 |

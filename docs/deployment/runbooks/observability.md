# Observability (production)

What is **in place today** for production signals, and what is **deferred**. For the 2026-05-15 review snapshot, see [production-readiness-2026-05-15.md](../../reviews/production-readiness-2026-05-15.md).

---

## In place

| Signal                      | Tool / path                                                         | Notes                                                                                                |
| --------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Errors, traces, profiling   | [Sentry](../../../src/infrastructure/observability/sentry/sentry.ts)       | `SENTRY_DSN` (required in production), release + environment tags; database spans from `postgresIntegration` (node-postgres, the driver in use) |
| Structured logs             | Pino ([`logger.util.ts`](../../../src/shared/utils/infrastructure/logger.util.ts)) | JSON to stdout; Railway log drain                                                                    |
| Liveness / readiness        | `GET /livez`, `GET /readyz`                             | See [health-checks.md](../../reference/reliability/health-checks.md); deploy probes and load tests               |
| Idempotency cardinality     | Repeatable BullMQ job `idempotency-cardinality`                     | Bounded Redis SCAN + log / Sentry thresholds (`IDEMPOTENCY_CARDINALITY_*`)                           |
| DB pool exhaustion          | API process poll (`db-pool-metrics.ts`)                             | Sentry `database.pool.exhaustion.*` — independent of `METRICS_ENABLED`; see [resource-limits.md](resource-limits.md) |
| Redis memory saturation     | [`redis-saturation.service.ts`](../../../src/infrastructure/observability/redis-saturation/redis-saturation.service.ts) sampled by the dlq-depth worker | `used_memory`/`maxmemory` ratio; warn/critical via `REDIS_MEMORY_WARN_RATIO` / `REDIS_MEMORY_CRITICAL_RATIO` → log + Sentry. Leading indicator for the `noeviction` write-outage mode — see [redis-topology.md](redis-topology.md) |
| BullMQ waiting depth        | [`redis-saturation.service.ts`](../../../src/infrastructure/observability/redis-saturation/redis-saturation.service.ts) sampled by the dlq-depth worker | `waiting`+`delayed` across source queues; warn via `QUEUE_WAITING_DEPTH_WARN_THRESHOLD` → log + Sentry. Surfaces a worker outage before the backlog fills Redis |
| Queue inspection (optional) | Bull Board at `/admin/queues`                                       | `ENABLE_QUEUE_DASHBOARD=true` + super_admin JWT — see [bull-board.md](../../reference/runtime/bull-board.md) |
| **Prometheus metrics** | `GET /metrics` on API + worker (`WORKER_HEALTH_PORT`)              | **On by default** (`METRICS_ENABLED` defaults true); bearer auth required — see [Prometheus](#prometheus-opt-in) below |

---

## Prometheus (opt-in)

Code is in place (`@prometheus-io/client`, the Prometheus project's Node client, formerly `prom-client`). `METRICS_ENABLED` defaults to **`true`** in every runtime (set `METRICS_ENABLED=false` to disable). Configure a scraper (Grafana Alloy, Prometheus, etc.) and set `METRICS_SCRAPE_TOKEN` (min 32 chars). No in-repo Grafana/Prometheus server.

### Enable

| Variable | Purpose |
| -------- | ------- |
| `METRICS_ENABLED` | `true` — exposes `GET /metrics` on API and worker health server |
| `METRICS_SCRAPE_TOKEN` | Required when metrics are enabled (min 32 chars); send `Authorization: Bearer …` on scrape |

### Scrape targets

| Process | URL | Notes |
| ------- | --- | ----- |
| API | `https://<api-host>/metrics` | Same port as Fastify (`PORT`) |
| Worker | `http://<worker-host>:9090/metrics` | `WORKER_HEALTH_PORT` (default **9090**); health server starts with `pnpm dev:worker` / worker process (`startWorkerHealthServer` in `src/worker.ts`) |

Dynamic gauges (pool, BullMQ depth, event loop) refresh on each scrape via [`refreshMetricsBeforeScrape()`](../../../src/infrastructure/observability/metrics/metrics.ts).

### Key metrics (audit #10)

| Metric | Type | Use |
| ------ | ---- | --- |
| `event_loop_lag_ms` | Gauge | Node event-loop delay p99 (ms) |
| `postgres_pool_connections` | Gauge (`pool`: `primary` / `maintenance`, `state`: `in_use` / `idle`) | This process's own pooled connections, counted live by node-postgres (the maintenance pool appears once it has been opened) |
| `postgres_pool_waiting` | Gauge (`pool`) | Units of work in this process queued for a pooled connection — above 0 for consecutive scrapes, the pool is exhausted |
| `postgres_pool_max_connections` | Gauge (`pool`) | Each pool's configured size (`DATABASE_POOL_MAX`, `DATABASE_MAINTENANCE_POOL_MAX`) |
| `db_pool_connections` | Gauge (`state`: `active` / `idle` / `waiting`) | Server-side connections of this database role across **every** process, sampled from `pg_stat_activity` (`waiting` = neither active nor idle, e.g. idle in transaction) — the cluster-wide signal the pool-exhaustion alert compares with `max_connections` |
| `database_rls_active_checkouts` | Gauge | In-process organization-scoped RLS transaction checkouts held now; alert near `DATABASE_POOL_MAX` |
| `database_rls_checkout_hold_seconds` | Histogram (`path`) | How long an RLS checkout pins a pooled connection, by path: `scoped_context` (a unit of work), `session_context` (pre-auth session artifact), `maintenance_context` (bypass) |
| `http_request_duration_seconds` | Histogram | Per-route latency; p95 via `histogram_quantile` |
| `bullmq_queue_waiting` | Gauge (`queue`) | Queue backlog per BullMQ queue (with `bullmq_queue_active` / `_delayed` / `_failed`) |
| `bullmq_provider_outage_parked_jobs_total` | Counter (`queue`, `provider`, `reason`) | Jobs parked because their third-party provider (`resend`, `stripe`, `s3`) was down (`reason=outage` — each one re-arms the queue's five-minute pause) or throttling us (`reason=throttle` — paused for the provider's `Retry-After`). A steady `throttle` rate means `RESEND_MAX_REQUESTS_PER_SECOND` is above what the Resend team allows (another environment may share it). Alert when it keeps rising for more than ~15 minutes — the provider is still down and that queue's backlog is waiting (not lost). It drains on its own at most five minutes after the provider recovers. See [workers-and-events.md → Provider outage pause](../../reference/runtime/workers-and-events.md#provider-outage-pause) |
| `read_cache_requests_total` | Counter (`cache`, `result`) | Read-through cache lookups by cache name and result (`hit` \| `miss`). Alert on a **sustained drop**, never an absolute value — the right ratio differs per cache. A ratio near zero means that cache is pure overhead (a Redis round trip to still ask Postgres); a ratio that collapses after a deploy usually means an invalidation became too broad. The label is the cache's name, never its key, so cardinality stays bounded. See [read-caching.md](../../reference/runtime/read-caching.md) |
| `instagram_webhook_unknown_account_entries_total` | Counter | Instagram webhook delivery entries for an Instagram account no organization holds (never connected, or revoked) — answered 200, stored nowhere, one `instagram.webhook.unknown_account` log line each (launch routes-final WH4). A steady trickle after a disconnect is normal while Meta still delivers; a jump means a live account stopped resolving. |
| `instagram_webhook_entry_store_refused_total` | Counter | Instagram webhook delivery entries the database refused for their data (SQLSTATE class 22 or 23) and the receiver gave up — answered 200, stored nowhere, one `instagram.webhook.entry_store_refused` error line each (fix-webhook-poison-entry). Expected 0. **Alert on any rise** (`increase(...[5m]) > 0`), and page when it rises across many accounts at once: a bad deploy or migration whose SQL fails with class 22 / 23 on every entry is given up the same way, so Meta gets 200 and every event is lost until it is fixed. A rise for one account means a Meta input the store cannot keep. Either way, read the log lines (SQLSTATE, Instagram user id) and fix the store; those events are not replayed |
| `repair_duty_round_seconds` | Histogram (`duty`) | How long one round of a scheduled repair duty took (feat-instagram-dm-sending P94 — `repair-lost-turns`, `repair-stuck-sends`, `repair-expiry`, `repair-closed-windows`, `repair-reply-trim`, `repair-paused-cancel`, `repair-counts`, `repair-broadcast-start`, `repair-broadcast-end`, `repair-tag-event-pickup`, `repair-tag-count-fold`, `repair-open-run-keys`, `repair-bulk-action-resume`, `repair-broadcast-audience-resume`, `repair-run-wait-expiry`, `repair-missed-comment-sweep`, `repair-mention-text-reread`, `repair-comment-reply-settle`). Each round works until its 40 s budget is spent; rounds that keep reaching 40 s mean the duty cannot keep up — read `repair_duty_backlog` beside it. |
| `repair_duty_backlog` | Gauge (`duty`) | Rows a repair duty left due at the end of its last round (0 = caught up; otherwise at least its last piece of 500). Alert when a duty's backlog stays above 0 for more than ~5 minutes. |
| `repair_duty_seconds_behind` | Gauge (`duty`) | Seconds a repair duty has been behind, computed at each scrape: from the start of the first round of its current behind streak (a round that left a backlog or failed); a round still running keeps it growing, so a hung round alerts even when the duty was caught up before it; 0 while it keeps up. A fresh process counts from its first behind round's start (never 0 for a backlog it found), and between rounds the value stays as the last round left it, so a process whose duty another instance now runs never drifts upward. Per process: alert on the **max across instances**. The tiered alerts below read it (fix-dm-engine-hardening R1, D14) |
| `duplicate_delivery_total` | Counter (`net`: `save` / `echo` / `resend`) | DMs Meta delivered twice (`save`, `echo`), or a resend that was prevented (`resend`). A rare duplicate is detected and alerted, not prevented (D1). Incremented with `SEND_FENCE_ENABLED` on (fix-dm-engine-hardening R8): `save` when Meta's id write finds the message already holding another id; `echo` when an echo's payload fingerprint matches only sends that already hold another id (at intake, or by the held-echo match in `repair-stuck-sends`); `resend` when a reopened message's earlier call is proved by a held echo. Each increment logs `app.instagram_send.duplicate` with the organization and Meta id. Alert on any `save` / `echo` increase in an hour; above 0.1 % of an hour's sends once a send counter exists |
| `instagram_webhook_intake_oldest_waiting_seconds` | Gauge (`intake_group`: `comments` / `live` / `messages`) | Age in seconds of the oldest Instagram webhook event still waiting for intake, per kind group, as the stuck-event pick-up's indexed scan read it at its last minute (fix-dm-engine-hardening R15, WH10, F22) — the BullMQ depth stays flat while events pile up in Postgres, so this is the intake backlog's visible age; 0 when none waits. Set with `SCALED_SWEEPS_ENABLED`. Per process: alert on the **max across instances**; intake is in the sends tier below (warn 2 min, page 5 min) |
| `instagram_canary_last_pass_timestamp_seconds` | Gauge | Unix time (seconds) of the synthetic DM canary's last full pass (fix-dm-engine-hardening R8b, D36): the previous canary message went claim → send → save to `sent` with a synthetic `mid.canary.` id. Per process (the worker running `instagram-sending-repair`): alert on the **max across instances**; see [Synthetic DM canary](#synthetic-dm-canary) |
| `bullmq_queue_oldest_waiting_seconds` | Gauge (`queue`) | Age in seconds of the oldest job waiting in each queue — the `wait` list or any priority level of the `prioritized` set, from when it was added or became due; delayed jobs are not waiting — read on each metrics refresh with one read-only Lua call per queue that looks only at each list's next job and each priority level's head, never the backlog (fix-instagram-pipeline-tuning T1, WC-3). 0 when none waits; a failed read logs `metrics.bullmq.queue_oldest_waiting.failed` and drops that queue's series until the next good read (no stale age to hold an alert open or keep one quiet; P-D13). A job retried after a backoff keeps its first add time. See [Pipeline wait alerts](#pipeline-wait-alerts) |
| `worker_database_slot_wait_seconds` | Histogram (`limiter`, `class`: `result` / `repair` / `claim` / `intake`) | Seconds a unit of work waited for one of a worker database-slot limiter's slots (`worker-database-slot-limiter.ts`), by the unit's own slot class; a unit that found none within the 2 s wait is observed too (fix-instagram-pipeline-tuning T1). A p95 near 2 s means the limiter is full. Per process |
| `worker_database_slot_given_back_total` | Counter (`limiter`, `queue`) | Jobs given back to their queue (moved to `delayed`, no try spent) because no database slot came free within the wait — counted by `runWithDatabaseSlotTicketReturn` once the move succeeded (fix-instagram-pipeline-tuning T1). The inbound file copy's own give-back (its copy limiter, a memory cap) is not counted. Per process: **sum across instances**. See [Pipeline wait alerts](#pipeline-wait-alerts) |
| `meta_usage_percent_max` | Gauge | The highest Meta business use-case usage percent among the connections this process saw a Meta answer for in the last 15 minutes — a reading counts until Meta's regain time when Meta named an earlier one (fix-instagram-pipeline-tuning T1, P-D5, P-D13); 0 when none. 80 slows a connection's sends, 95 makes it wait. Per process: the Meta usage alert reads only **`max(meta_usage_percent_max)`** across instances |
| `meta_usage_connections` | Gauge (`band`: `normal` < 80 / `slow` 80–94 / `wait` ≥ 95) | Connections this process saw a Meta answer for in the last 15 minutes (or until Meta's regain time, if sooner), by the band of their highest usage percent over assets and types (P-D5: one series per band, never one per connection — no organization, username or connection in any label). Kept from each answer the process sees, in its memory — `app.channel_connection_usages` has only the organization RLS arm, so no metrics read crosses organizations. A **per-process lower bound**: each process counts only the connections it called itself, so neither the max nor the sum across instances is the true count (P-D13). Dashboard only — never alert on it; alert on `max(meta_usage_percent_max)` |
| `process_unhandled_rejections_total` | Counter (`process`) | Non-fatal `unhandledRejection` events tolerated by the burst handler (`process="api"` / `"worker"`); alert on a sustained sub-threshold rate — it hides a persistent failing path that never trips the fatal burst exit |

Also exported: `http_requests_total`, default Node metrics (`nodejs_eventloop_lag_*`, heap), and domain gauges (e.g. `stripe_webhook_events_failed`). See [health-checks.md](../../reference/reliability/health-checks.md) and [workers-and-events.md](../../reference/runtime/workers-and-events.md).

`database_rls_checkout_hold_seconds` is the primary scale signal for production-readiness finding #2 (per-request checkout pinning): a rising p95 on `path="scoped_context"` means units of work are holding pooled connections too long (often external I/O leaking into an RLS transaction), and `database_rls_active_checkouts` approaching `DATABASE_POOL_MAX` predicts checkout starvation before requests start queuing.

### Example PromQL

```promql
histogram_quantile(0.95, sum(rate(http_request_duration_seconds_bucket[5m])) by (le, route))
max_over_time(postgres_pool_waiting{pool="primary"}[5m])
sum by (pool) (postgres_pool_connections{state="in_use"}) / sum by (pool) (postgres_pool_max_connections)
sum by (queue) (bullmq_queue_waiting)
event_loop_lag_ms
max_over_time(database_rls_active_checkouts[5m])
histogram_quantile(0.95, sum(rate(database_rls_checkout_hold_seconds_bucket[5m])) by (le, path))
```

### Tiered backlog alerts (fix-dm-engine-hardening D14)

Every duty pages by how fast it hurts customers. Use `max by (duty) (repair_duty_seconds_behind)` across instances.

| Tier | Duties | Warn | Page |
| --- | --- | --- | --- |
| Sends and intake | `repair-lost-turns`, `repair-stuck-sends`; `instagram_webhook_intake_oldest_waiting_seconds` (by `intake_group`) | 2 min | 5 min |
| Repairs and sweeps | `repair-closed-windows`, `repair-reply-trim`, `repair-paused-cancel`, `repair-counts`, `repair-broadcast-start`, `repair-broadcast-end`, `repair-tag-event-pickup`, `repair-tag-count-fold`, `repair-open-run-keys`, `repair-bulk-action-resume`, `repair-broadcast-audience-resume`, `repair-missed-comment-sweep`, `repair-mention-text-reread`, `repair-comment-reply-settle` | 10 min | 30 min |
| Expiry and clean-ups | `repair-expiry`, `repair-run-wait-expiry`; `retention_cleanup_oldest_overdue_seconds`, `app_partition_oldest_overdue_seconds` (by `table`); `app_partition_default_rows` above 0 (by `table` — [DEFAULT-part rows](#default-part-rows)) | 1 h | 6 h |

```promql
# Sends — warn / page
max by (duty) (repair_duty_seconds_behind{duty=~"repair-lost-turns|repair-stuck-sends"}) > 120
max by (duty) (repair_duty_seconds_behind{duty=~"repair-lost-turns|repair-stuck-sends"}) > 300
# Intake (fix-dm-engine-hardening WH10) — warn / page
max by (intake_group) (instagram_webhook_intake_oldest_waiting_seconds) > 120
max by (intake_group) (instagram_webhook_intake_oldest_waiting_seconds) > 300
# Repairs and sweeps — warn / page
max by (duty) (repair_duty_seconds_behind{duty=~"repair-(closed-windows|reply-trim|paused-cancel|counts|broadcast-start|broadcast-end|tag-event-pickup|tag-count-fold|open-run-keys|bulk-action-resume|broadcast-audience-resume|missed-comment-sweep)"}) > 600
max by (duty) (repair_duty_seconds_behind{duty=~"repair-(closed-windows|reply-trim|paused-cancel|counts|broadcast-start|broadcast-end|tag-event-pickup|tag-count-fold|open-run-keys|bulk-action-resume|broadcast-audience-resume|missed-comment-sweep)"}) > 1800
# Expiry and clean-ups — warn / page
max by (duty) (repair_duty_seconds_behind{duty=~"repair-(expiry|run-wait-expiry)"}) > 3600
max by (table) (retention_cleanup_oldest_overdue_seconds) > 21600
# A DEFAULT part holds rows (fix-dm-engine-hardening AW1) — warn / page
max by (table) (min_over_time(app_partition_default_rows[1h])) > 0
max by (table) (min_over_time(app_partition_default_rows[6h])) > 0
# Duplicates — warn on any delivered twice in the last hour
sum(increase(duplicate_delivery_total{net=~"save|echo"}[1h])) > 0
```

A new duty is added to its tier's list when it lands (later rows of fix-dm-engine-hardening add the bulk-action resume,
the broadcast resume, the fold and the paced Meta checks). The held-echo match (R8, WC-9) runs inside
`repair-stuck-sends`, so it is already in the repairs tier.

### Pipeline wait alerts

The two alerts on the pipeline's waits (fix-instagram-pipeline-tuning T1, AC-1, P-D13). The oldest-waiting age is read
by every process that serves `/metrics`, so take the max across instances; the give-backs are per process, so sum them.
Meta usage alerts only on `max(meta_usage_percent_max)`; `meta_usage_connections{band}` is a per-process lower bound
(each process counts only the connections it called) for dashboards, never an alert.

| Alert | Fires when | First look |
| --- | --- | --- |
| Instagram queue waiting | `bullmq_queue_oldest_waiting_seconds` of `instagram-webhook` or `instagram-send-fast` above 60 s for 5 minutes | `bullmq_queue_waiting` of that queue, `worker_database_slot_wait_seconds` of the worker's limiter, the worker's job places |
| Database slots giving work back | `sum by (limiter) (rate(worker_database_slot_given_back_total[5m]))` above 0.1 per second (6 a minute) for 10 minutes — an occasional give-back is the limiter working, not an incident | `worker_database_slot_wait_seconds` by `class` — which class waits; `repair_duty_round_seconds` — a duty holding slots |

```promql
# Instagram queue waiting — for: 5m
max by (queue) (bullmq_queue_oldest_waiting_seconds{queue=~"instagram-webhook|instagram-send-fast"}) > 60
# Database slots giving work back — for: 10m
sum by (limiter) (rate(worker_database_slot_given_back_total[5m])) > 0.1
# Who waits for a slot (p95 by class)
histogram_quantile(0.95, sum by (le, limiter, class) (rate(worker_database_slot_wait_seconds_bucket[5m])))
# Meta usage — the only Meta usage series to alert on (80 slows a connection, 95 makes it wait)
max(meta_usage_percent_max)
# Connections per band — a per-process lower bound, dashboards only (never alert on it)
max by (band) (meta_usage_connections)
```

### DEFAULT-part rows

Every time-split `app` table (webhook events and their keys, send attempts, messages, broadcast recipients, comment logs,
run events, runs) has an explicit DEFAULT part. A row lands there only when its day, week or month has no part yet —
the partition upkeep (`app-partition-upkeep`, `app.fn_manage_time_partitions`) fell behind by longer than its lead
time: 60 days ahead with `SCALED_SWEEPS_ENABLED` (fix-dm-engine-hardening AW1, F26), 14 without. The upkeep alerts at
once (`app.partition_upkeep.default_part_rows`, a Sentry error naming the table and the part it blocks) and sets
`app_partition_default_rows{table}` (capped at 1,000); the tiered rules above warn after 1 h and page after 6 h.

**Why it matters:** a range whose rows sit in the DEFAULT part cannot get its own part until the rows leave — Postgres
refuses to make a part whose range the DEFAULT part holds — so the rows of that day keep landing there and are never
dropped with a part.

**Steps:**

1. Find why the upkeep stopped: the `app-partition-upkeep` queue and its DLQ, the worker's
   `app-partition-upkeep.start_pass_failed` / `app.partition_upkeep.table_failed` logs, `app_partition_ready_days`.
   Fix it first (a worker down, the maintenance login refused, a lock held for hours).
2. **A table nothing points into** (every one but `app.automation_runs`): nothing to do by hand. The next make pass (the
   worker's start pass, the daily 02:23 run or the hourly drop run at :37) makes the part and moves the DEFAULT rows of
   its range into it in the same step (`app.partition_upkeep.default_rows_moved`, a warning with the count). Restart a
   worker to run the pass at once; with `SCALED_SWEEPS_ENABLED` each part is its own short commit.
3. **`app.automation_runs`** — the open-run keys (`app.automation_run_open_keys`), the run events and the messages point
   into it, so the upkeep only reports the part it blocks (`blockedParts`). Move the rows by hand, as the operator
   (`DATABASE_OPERATOR_URL` — it bypasses RLS), **with the referencing keys handled in one transaction** so nothing
   points at a missing run for even a moment. For the blocked month (`<month>` = its first day, e.g. `2027-01-01`):

   ```sql
   BEGIN;
   SET LOCAL lock_timeout = '5s';
   -- 1. Copy the month's runs and everything pointing at them.
   -- (Through the parents: a part carries no grant of its own.)
   CREATE TEMP TABLE moved_runs ON COMMIT DROP AS
     SELECT * FROM app.automation_runs
      WHERE tableoid = 'app.automation_runs_default'::regclass
        AND started_at >= '<month>'::date AND started_at < ('<month>'::date + interval '1 month');
   CREATE TEMP TABLE moved_run_events ON COMMIT DROP AS
     SELECT e.* FROM app.automation_run_events e JOIN moved_runs r
       ON e.organization_id = r.organization_id AND e.automation_run_id = r.id
      AND e.automation_run_started_at = r.started_at;
   CREATE TEMP TABLE moved_open_keys ON COMMIT DROP AS
     SELECT k.* FROM app.automation_run_open_keys k JOIN moved_runs r
       ON k.organization_id = r.organization_id AND k.automation_run_id = r.id
      AND k.automation_run_started_at = r.started_at;
   CREATE TEMP TABLE moved_messages ON COMMIT DROP AS
     SELECT m.* FROM app.instagram_outgoing_messages m JOIN moved_runs r
       ON m.organization_id = r.organization_id AND m.automation_run_id = r.id
      AND m.automation_run_started_at = r.started_at;
   -- 2. Delete the runs: their events, open keys and messages go by cascade.
   DELETE FROM app.automation_runs r USING moved_runs m
    WHERE r.organization_id = m.organization_id AND r.id = m.id AND r.started_at = m.started_at;
   -- 3. Make the month's parts (runs and run events), then put everything back, parents first.
   SELECT app.fn_create_monthly_partitions('app.automation_runs'::regclass, '<month>'::date, '<month>'::date);
   SELECT app.fn_create_monthly_partitions('app.automation_run_events'::regclass, '<month>'::date, '<month>'::date);
   INSERT INTO app.automation_runs SELECT * FROM moved_runs;
   INSERT INTO app.automation_run_events SELECT * FROM moved_run_events;
   INSERT INTO app.automation_run_open_keys SELECT * FROM moved_open_keys;
   INSERT INTO app.instagram_outgoing_messages SELECT * FROM moved_messages;
   -- 4. Check, then commit: the month's runs now live in their part, the DEFAULT part holds none of them.
   SELECT count(*) FROM app.automation_runs
    WHERE tableoid = 'app.automation_runs_default'::regclass
      AND started_at >= '<month>'::date AND started_at < ('<month>'::date + interval '1 month');
   COMMIT;
   ```

   Run it at a quiet hour: the transaction holds the runs' parent while it moves the month (a send or an intake of one
   of these runs waits for it). If a column list differs (a generated column), name the columns in the `INSERT`s.
   Any other run events of the month left in `automation_run_events_default` move at the next make pass, as in
   step 2 (nothing points into run events).
4. Confirm: the next upkeep run reports `default_rows` 0 for the table and `app_partition_default_rows{table}` drops to 0.

### Synthetic DM canary

The canary (fix-dm-engine-hardening R8b, D36, WC-2) proves the DM engine end to end without Meta. Every 10 minutes
the `canary-pass` duty on `instagram-sending-repair` checks that its previous message landed `sent` with a synthetic
`mid.canary.<uuid>` id (on the message and its attempt), sets `instagram_canary_last_pass_timestamp_seconds`, then
records a synthetic inbound DM (`canary`) on the canary contact and lets the run engine start the next run — whose
message goes the normal way: the waiting message, the fast ticket, claim → send → save. The canary organization's
messages go through the **dry-run sender**: the send core never calls Meta for that organization (no request, no Meta
usage recorded, no file upload) and saves the synthetic id instead. With `SCALED_SWEEPS_ENABLED` (R13) the pass also
sends a run through expiry: before the next DM, the previous pass's run — which waits for its hello's tap — goes the run
engine's expiry way (`expireContactWaitingRuns` with a zero wait: the late-answer check, then `endRun('wait_expired')`,
its open key freed), and the gauge is set only when both the send check and this expiry check pass. With the flag off
the expiry check reads `deferred` and the pass checks the send only.

**Setup (once per environment):**

1. Create an ordinary organization for the canary (for example "Canary — do not use"), owned by an ops account.
2. Connect one Instagram account to it. The account must read `connected`; its token is stored but never used — the
   dry-run sender makes no Meta call for this organization. Turn the account's "once per person per post" off, so
   every pass starts a new run.
3. Give the account one contact with a provider id (any one person who wrote to it once; the canary only writes her
   synthetic DMs on her activity row and never reaches her).
4. Create one live automation on that account: a DM keyword automation answering the keyword `canary`, with a hello
   ("Say hello first") that has one "next" button, and one text message — so each run waits for her tap once its hello
   is sent, and the next pass sends that waiting run through expiry (R13). Without the waiting hello the expiry check
   fails and the gauge stays unset.
5. Set `INSTAGRAM_CANARY_ORGANIZATION_PUBLIC_ID=<org_…>` on the worker service (a GitHub Variable; unset = no canary)
   and turn `BACKLOG_ALERTS_ENABLED` on. A missing organization, account or contact logs
   `app.instagram_canary.not_set_up` every pass and sets nothing; an engine that starts no run logs
   `app.instagram_canary.not_started` with the outcome; a message that did not land, or a pass that left no waiting
   run to expire, logs `app.instagram_canary.check_failed` (with `expiryCheck`).

**Alert (page tier):** the last full pass is older than 30 minutes (three missed passes) for 5 minutes; and, once the
canary is set up, the gauge missing on every instance (no pass since the workers started).

```promql
# Page — for: 5m
time() - max(instagram_canary_last_pass_timestamp_seconds) > 1800
# Page — for: 30m (only where INSTAGRAM_CANARY_ORGANIZATION_PUBLIC_ID is set)
absent(instagram_canary_last_pass_timestamp_seconds)
```

### Local smoke

```bash
METRICS_ENABLED=true pnpm dev
curl -sS http://127.0.0.1:3000/metrics | head
```

**Security:** Never expose `/metrics` without bearer auth in production. Avoid high-cardinality labels (user id, organization id) on histograms.

### Still deferred (infra)

| Item | Status |
| ---- | ------ |
| Grafana / Prometheus server in-repo | Out of scope — configure scraper + dashboards in your platform |
| Redis memory / eviction Prometheus gauges | Threshold log + Sentry alerting is in place (see "In place" above); not yet exported as a `/metrics` gauge |
| Deploy workflow `METRICS_*` secret sync | Optional — set on Railway/GitHub Environment when enabling scrape |

---

## Deferred

| Item                             | Status                                                                                               | When to revisit                                         |
| -------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| **OpenTelemetry export**         | Not wired: Sentry is the one tracing pipeline (the API only carries trace context across jobs)       | When traces must also reach a non-Sentry backend — add an OTLP span processor to Sentry's setup |
| **Grafana Loki**                 | Direction only: Railway **stdout** as the log drain; no in-repo Loki pipeline                        | When centralizing logs in Grafana Cloud Loki            |

---

## Sentry sampling

Production defaults (override with `SENTRY_TRACES_SAMPLE_RATE` / `SENTRY_PROFILE_SAMPLE_RATE`):

| Setting | Prod default | Dev default |
| ------- | ------------ | ----------- |
| Trace baseline | **0.05** (`tracesSampleRate`) | **1.0** |
| Profile sessions | **0.10** (`profileSessionSampleRate`) | **1.0** |

[`tracesSampler`](../../../src/infrastructure/observability/sentry/sentry-sampling.util.ts) (head) and [`beforeSendTransaction`](../../../src/infrastructure/observability/sentry/sentry.ts) (tail) always keep at **100%**:

- HTTP **4xx/5xx** responses
- Transaction names matching **`/error`**
- Routes under **`/api/v1/billing`** and **Stripe webhook** paths
- Requests slower than **`SENTRY_SLOW_TRANSACTION_MS`** (default **3000** ms)

Health-check transactions are dropped. Fast successful requests use deterministic baseline sampling (~5% prod) so error and slow paths stay fully covered at lower volume.

Unit tests: `src/infrastructure/observability/__tests__/unit/sentry.unit.test.ts`.

---

## Logs on Railway

1. API and worker log to **stdout** (Pino).
2. Railway captures container logs in the project dashboard.
3. Optional: forward Railway logs to **Grafana Cloud Loki** (or another sink) via Railway integrations — outside this repo.

---

## Related

- [resource-limits.md](resource-limits.md) — memory, `NODE_OPTIONS`, worker RSS warnings
- [ci-cd/cicd-and-deployment.md](../ci-cd/cicd-and-deployment.md) — `SENTRY_*` and deploy env sync
- [production-go-live.md](production-go-live.md) — go-live steps

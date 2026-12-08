`src/infrastructure/queue/`

# Queue infrastructure

## Purpose

BullMQ + Redis runtime for the platform. Owns connection management, the worker bootstrap, the centralized scheduler for repeatable retention jobs, the per-queue dead-letter sibling, and the worker-runtime helpers (RLS context, heartbeat, health server, shutdown timing). Domain-owned queues and processors live in their respective domain folders — this module never holds business logic, only the runtime substrate.

## Design decisions

- **BullMQ over alternatives**: native delayed/repeatable jobs and Redis-backed durability fit the platform's at-least-once / idempotent-handler model. Postgres-backed queues were considered but rejected — the queue would compete with hot business workloads for the same connection pool.
- **One Redis connection per worker process** (not per queue) to bound the connection count visible to managed Redis providers.
- **Producer `enableOfflineQueue: false`**: API-side enqueue helpers use `getBullMQProducerConnectionOptions()` ([connection.ts](src/infrastructure/queue/connection.ts)) so a Redis partition fails the add immediately instead of buffering jobs that would never drain (workers keep the shared options from `getBullMQConnectionOptions()`).
- **Per-environment key prefix**: every `Queue` / `Worker` / `QueueEvents` passes `prefix: getBullMQKeyPrefix()` ([connection.ts](src/infrastructure/queue/connection.ts)) — `<REDIS_KEY_PREFIX>bull` — next to its `connection`. BullMQ reads the prefix only from that option (default `bull`), so without it environments sharing one Redis (two deploy targets, or the test harness and a running `pnpm dev:worker`) share every queue. Enforced by `src/tests/global/bullmq-key-prefix.global.test.ts`.
- **Centralized scheduler**: every repeatable retention job is registered through [scheduler.ts](src/infrastructure/queue/scheduler.ts) so the cron index is trivially auditable. Domains export their queue + processor; this module owns the registration moment.
- **Per-queue DLQ**: a final failure — retries exhausted, or `UnrecoverableError` — is recorded in `audit.dead_letter_jobs` (the durable ledger, with its `replay_depth`) and mirrored to the sibling `<name>-dlq` queue (a public-id summary, never the full payload). It fires one Sentry event (hook attached from [bootstrap.ts](src/infrastructure/queue/bootstrap.ts)) unless the error declares `expectedFinalFailure`.
- **Sanitized failure records**: BullMQ stores a failed job's error message and stack as `failedReason` / `stacktrace` in Redis. `buildWorkerHandle` — which every registered worker goes through — wraps the worker's per-job processor call ([worker-failure-sanitizer.util.ts](src/infrastructure/queue/worker-runtime/worker-failure-sanitizer.util.ts)), so a database failure is recorded as `sanitizeDatabaseError`'s code, constraint and table only, never Drizzle's statement and bound values (C-1). Other errors pass through unchanged.
- **Bounded DLQ mirrors**: nothing consumes a `<name>-dlq` mirror, so BullMQ's `removeOnComplete` / `removeOnFail` never fire for it. A mirror holds at most `DEAD_LETTER_MIRROR_MAX_JOBS` (1,000) snapshots — past that a final failure is recorded in the ledger only — and `trimDeadLetterQueueMirrors` drops snapshots older than 30 days on every DLQ-depth tick, so a failure storm cannot fill the Redis every queue runs on.
- **Provider outage pause**: a queue whose every job calls one third-party provider is built with `createProviderPausableWorker` ([worker-runtime/provider-outage-pause.util.ts](src/infrastructure/queue/worker-runtime/provider-outage-pause.util.ts)) — while the provider is down the whole queue pauses on every replica, probes every five minutes, and parks the failed job without spending an attempt. The worker declares a limiter because BullMQ enforces a queue-wide pause only for a worker that has one.
- **Automated replay**: the `dlq-auto-retry` sweeper replays each ledger row of a replayable queue once, after the cooldown, through the source queue's own producer, one level deeper in its lineage; a lineage stops at `DLQ_AUTO_RETRY_MAX_COUNT`. No counter lives in Redis.
- **Shared job-options policy**: cross-queue defaults that are not queue-specific (e.g. completed/failed job retention count) live in [queue.constants.ts](src/infrastructure/queue/queue.constants.ts) so every event-driven domain producer queue stays consistent; queue-specific options (attempts, backoff, failure caps) remain in each domain's queue file.
- **Workers must use `runOrganizationScopedWorkerJob` / `runGlobalRetentionWorkerJob` / `runUserScopedWorkerJob`** from [worker-runtime/worker-processor.util.ts](src/infrastructure/queue/worker-runtime/worker-processor.util.ts). Workers never call `getRequestDatabase()`: it throws in worker runtime (the guard in [contexts/database-context-runtime.ts](src/infrastructure/database/contexts/database-context-runtime.ts)), and `no-direct-db-in-services.global.test.ts` scans for it.
- **One queue catalog**: `WORKER_QUEUE_NAMES` / `WORKER_THROUGHPUT_QUEUE_NAMES` in [queue-catalog.ts](src/infrastructure/queue/queue-catalog.ts) are the only queue lists — depth gauges, the DLQ sampler and trim, the heartbeat read-out and Bull Board all read them, and `queue-catalog.coverage.unit.test.ts` pins them to the worker registry. Five hand-kept lists had drifted: 14 queues had no gauge and 6 DLQs were never sampled.
- **Heartbeat keys in Redis**: bootstrap attaches a heartbeat to every worker (`worker:queue:<name>:last_job_at`, TTL `WORKER_QUEUE_HEARTBEAT_TTL_SECONDS = 86 400`, written at most every 5 s per queue); worker `/readyz` and the admin worker-readiness script read them. Until bootstrap attached it, no worker wrote one and `/readyz` could never report `stalled`.

## Operational concerns

- **Worker stall detection**: `BULLMQ_STALLED_INTERVAL_MS = 30 000` and `BULLMQ_DEFAULT_LOCK_DURATION_MS = 30 000`. Webhook delivery uses a longer 60 000 ms lock; retention sweepers use 120 000 ms.
- **Graceful shutdown**: the worker process drains in-flight jobs and closes connections within `FIFTEEN_SECONDS_MS`. The shutdown-timing util records the exact phase durations for post-incident review. `drainWorkerHandles` (`worker-close.util.ts`) closes every worker — no new job — while `awaitStartedWork` (`worker-drain.util.ts`) waits for the started work a job registered with `startWorkUnlessDraining` (a provider call and its save, which cannot be taken back), all within the one budget; pools close after it. Work that sees `startWorkUnlessDraining` answer `null` puts its claim back instead of starting (the Instagram send core, fix-dm-engine-hardening K6, SNM8).
- **Leased claim** (fix-dm-engine-hardening K11, SNM1): [worker-runtime/leased-claim.util.ts](src/infrastructure/queue/worker-runtime/leased-claim.util.ts) — `runLeasedClaim` starts a lease clock before a claim's commit and answers the claim's token with `isLeaseHeld` / `assertLeaseHeld`; a worker checks it right before a provider call it cannot take back (the fenced Instagram send), and records the call's facts unfenced.
- **Due-date queue** (fix-dm-engine-hardening K11, AU2, IA1): [worker-runtime/due-date-queue.util.ts](src/infrastructure/queue/worker-runtime/due-date-queue.util.ts) — `runDueDateQueue` works a sweep's due rows inside one repair duty round: the caller's cross-organization listing (due by the database's clock, oldest first after a `(dueAt, id)` cursor), grouped by organization, each group worked in its own context where the caller re-checks and takes rows `FOR UPDATE SKIP LOCKED`; one organization's failure is logged and skipped. Used by the 7-day run expiry (`repair-run-wait-expiry`), the missed-comment sweep (`repair-missed-comment-sweep`) the mention text repair (`repair-mention-text-reread`, change-instagram-ux-polish WC-4) and the reply settle (`repair-comment-reply-settle`, WC-5).
- **Database slot limiter** (SN24, P91; fix-dm-engine-hardening K5): [worker-runtime/worker-database-slot-limiter.ts](src/infrastructure/queue/worker-runtime/worker-database-slot-limiter.ts) — an in-process semaphore over the connections a worker family may hold. With `FAIR_SENDING_ENABLED` each unit names its class (`result` › `repair` › `claim` › `intake`, `WORKER_DATABASE_SLOT_PRIORITIES`) and its organization: a freed slot goes to the highest class waiting, round-robin by organization inside it, and `claim` / `intake` never take the last free slot of a limiter larger than one; a limiter built with an `organizationLimit` (the Instagram webhook store's 2, fix-dm-engine-hardening WH3 / D20) never lets one organization hold more slots at once — its further units wait while other organizations' units go past. Flag off, one first-come line, no organization limit. Every unit's wait for its slot is observed on `worker_database_slot_wait_seconds{limiter,class}` and every ticket `runWithDatabaseSlotTicketReturn` gives back on `worker_database_slot_given_back_total{limiter,queue}` (fix-instagram-pipeline-tuning T1).
- **Connection-budget enforcement**: [worker-runtime/worker-connection-budget.ts](src/infrastructure/queue/worker-runtime/worker-connection-budget.ts) sums each process's Postgres demand from the registry; the boot check fails a worker whose demand exceeds `DATABASE_POOL_MAX`.
- **Queue dashboard**: optional Bull Board UI mounted by [queue-dashboard.ts](src/infrastructure/queue/queue-dashboard.ts) when `ENABLE_QUEUE_DASHBOARD=true`. Authenticated; admin-only.

## External dependencies

- **Redis** (managed in production via `REDIS_URL`). [src/infrastructure/cache/](src/infrastructure/cache/) owns the underlying client; this module re-exports through [connection.ts](src/infrastructure/queue/connection.ts).

## Tuning parameters

- `BULLMQ_DEFAULT_LOCK_DURATION_MS = 30 000`
- `BULLMQ_STALLED_INTERVAL_MS = 30 000`
- `BULLMQ_WEBHOOK_LOCK_DURATION_MS = 60 000`
- `BULLMQ_RETENTION_LOCK_DURATION_MS = 120 000`
- `WORKER_QUEUE_HEARTBEAT_TTL_SECONDS = 86 400`
- `DEFAULT_JOB_RETENTION_COUNT = 1 000` — completed/failed jobs kept per event-driven domain producer queue.
- `WORKER_CONCURRENCY` (env) — per-worker job parallelism.

## Failure modes

- **Redis unavailable** → workers fail fast and exit; Railway / Kubernetes restarts the pod once Redis recovers.
- **Worker crashes mid-job** → BullMQ stalls the job and another worker picks it up after the lock duration.
- **Job exceeds retries, or can never succeed** → final failure → ledger + DLQ + Sentry (warn and no Sentry for an expected one). Replay tooling lives in [dlq/dlq-replay.util.ts](src/infrastructure/queue/dlq/).
- **Third-party provider down** → its queues (`mail`; `stripe-webhook`, `subscription-seat-sync`; `user-data-export`) pause and probe every five minutes; jobs wait, they are not dead-lettered (`queue.provider_outage.paused`, `bullmq_provider_outage_parked_jobs_total`).

## Related runbooks

- DLQ replay procedure (when present in [docs/deployment/runbooks/](docs/deployment/runbooks/))
- Worker readiness investigation (`pnpm tool:worker-readiness`)

# Domain events and BullMQ workers

Event bus (in-process) and BullMQ workers (durable) are **not the same thing**. Mixing them up is the most common architectural mistake on this codebase.

Adding or changing a queue, worker, cron or sweep? Every rule — with the test that enforces it — is on one page: [queue-and-worker-rules.md](queue-and-worker-rules.md). This page explains the mechanisms behind them.

---

## Comparison

|                  | Event bus (in-process)                                            | BullMQ workers (durable)                                   |
| ---------------- | ----------------------------------------------------------------- | ---------------------------------------------------------- |
| **Where**        | `src/core/events/event-bus.ts`                                    | `src/infrastructure/queue/bootstrap.ts`, `pnpm dev:worker` |
| **When**         | Immediately after a successful service write                      | Async, retried, in a separate worker process               |
| **Runs in**      | API process                                                       | Worker process                                             |
| **Failure mode** | Handler enqueues side effects; **must not fail the HTTP request** | Retries → DLQ                                              |

**Typical flow:** `service` → `eventBus.emit` → handler → `recordOutboxEmail()` (+ `dispatchOutboxEmail()` on commit) → mail worker.

Workers and scripts (no HTTP request) call `recordOutboxEmail()` + `dispatchOutboxEmail()` directly — see [Post-commit enqueue](#post-commit-enqueue-transactional-outbox).

```mermaid
flowchart LR
  service[Service write] --> emit[eventBus.emit]
  emit --> handler[Event handler]
  handler --> enqueue[enqueue job]
  enqueue --> redis[Redis]
  redis --> worker[Worker process]
```

---

## Registration (two paths — bootstrap order matters)

1. **`buildApp()` → `registerEventHandlers()`** ([`register-event-handlers.ts`](../../../src/core/events/register-event-handlers.ts)) **before** routes. Handlers that only need `recordOutboxEmail()` or have no container deps (auth + tenancy email handlers).
2. **`registerRoutes()` → [`domain-containers.plugin.ts`](../../../src/domains/domain-containers.plugin.ts) → `createNotifyContainer()`**. Handlers that need repositories from DI (notify handlers today).

**Rule:** No container deps → path 1. Needs a repository from the composition root → path 2.

### Registrar reference

| Registrar                               | Example event types                                                   | Side effect             |
| --------------------------------------- | --------------------------------------------------------------------- | ----------------------- |
| `registerAuthMethodEventHandlers`       | `AUTH_EVENT.EMAIL_VERIFICATION_CODE_REQUESTED`, `AUTH_EVENT.ACCOUNT_SECURITY_NOTICE_REQUESTED` | Mail queue              |
| `registerMembershipInvitationEventHandlers` | `MEMBERSHIP_INVITATION_EVENT.CREATED`, `RESENT`                           | Mail queue              |
| `registerNotifyEventHandlers`           | `NOTIFY_EVENT.WEBHOOK_DELIVERY_REQUESTED`                             | BullMQ webhook delivery |
| `registerNotifyEventHandlers`           | `ORGANIZATION_EVENT.*`, `MEMBERSHIP_EVENT.*`, `SUBSCRIPTION_EVENT.*`   | PENDING webhook delivery attempts (organization-resource-webhook-flow) |

Billing side effects otherwise use BullMQ directly (for example [`stripe-webhook`](../../../src/domains/billing/sub-domains/stripe-webhook/)); its only domain events are `SUBSCRIPTION_EVENT.*`, and there is no top-level `billing/events/` aggregator.

Every unit of work releases its after-commit tasks only when it commits (`runInCommitUnit`, `src/core/events/on-commit-scope.ts`, wrapping each pooled transaction and `withSavepoint`): over HTTP into the request's `onResponse` flush, in a worker right after the commit, and never when it rolls back — so a delivery job never starts before its attempt row exists, and never for one that was rolled back.

---

## Core pattern

- **Services emit domain events** (in-process) after successful DB writes.
- **Event handlers enqueue BullMQ jobs** for side effects.
- **Workers process jobs** (pull-based) and interact with integrations/DB as needed.

Event handler failure must **not** fail the HTTP request (log and continue).

### Request id propagation

HTTP handlers pass `getRequestIdentifier(request)` into services as `context.requestId`. Services attach it when emitting:

```typescript
await eventBus.emit(buildDomainEvent({ type: EVENT_TYPE, payload, options: { requestId: context?.requestId } }));
```

Event handlers read `event.requestId` and pass it to `recordOutboxEmail()`, `enqueueNotification()`, `enqueueWebhookDelivery()`, etc. Job payloads store `requestId` (Zod-validated); workers log it on `mail.worker.processing` and **`email.sent`** so worker logs correlate with API `request.complete` (`requestId` field).

### Post-commit enqueue (transactional outbox)

When a handler runs inside an HTTP request, BullMQ enqueue helpers are scheduled with **`eventBus.onCommit(...)`** and run only after **`eventBus.flushOnCommit()`** in [`request-lifecycle.middleware.ts`](../../../src/shared/middlewares/core/request-lifecycle.middleware.ts) (once the response is sent — or, when the client left first, once the handler has finished). Mail uses a durable outbox row plus deferred `dispatchOutboxEmail`; webhook delivery, notification dispatch, and user-data export defer `queue.add` the same way. Outside HTTP scope (workers, scripts), use **`runEnqueueAfterCommit()`** from [`event-bus.ts`](../../../src/core/events/event-bus.ts) — it enqueues immediately when no onCommit scope is active. When a response closes unfinished (the client left, or the socket timed out), the middleware clears the request's in-process commit-dispatch marker at once (`eventBus.clearCommitDispatchMarker`), so a handler that never answers cannot leave it behind for the life of the process; if the handler still finishes, its flush drains the durable tasks anyway (`durableTasksPending`), and otherwise the recovery sweeper does.

Durable `scheduleCommitDispatch` tasks are appended to Redis at emit time (before commit) and recovered by the `commit-dispatch-recovery` sweeper if the process dies after commit. **On rollback / settle-failed**, `request-lifecycle.middleware.ts` calls **`eventBus.discardCommitDispatchOnRollback()`**, which purges both the in-memory marker and the durable Redis tasks (`purgeCommitDispatchTasks`) — the referenced rows were rolled back, so leaving the tasks would let the sweeper replay them against **phantom rows**, burning the worker retry budget and raising false final-failure DLQ alerts (audit-#M2). As a second line of defence, the mail and notification workers complete a job whose row is missing as **skipped** (warn log) rather than retrying it.

### When Redis refuses the enqueue

Producers fail fast while Redis is unreachable or full (`noeviction` rejects writes): the enqueue throws instead of buffering. What happens to the work then depends on whether a Postgres row already holds it — the row is the outbox, and a sweep re-enqueues rows whose job never arrived:

| Work | Held in Postgres | Recovered by |
| --- | --- | --- |
| Email | `auth.mail_outbox` row | `mail-outbox-sweeper` — re-enqueues `pending` rows older than `MAIL_OUTBOX_SWEEP_PENDING_MINUTES` (3), every 2 min |
| Stripe event | `billing.stripe_webhook_events` ledger row | `stripe-webhook-event-reclaim` (5 min) and `stripe-webhook-event-catchup`, which asks Stripe for events never received (15 min) |
| Outbound customer webhook | `notify.webhook_delivery_attempts` row, left `PENDING` | `webhook-delivery-reclaim` — re-enqueues attempts still `PENDING` after 5 min, every 5 min; the job id is the attempt's public id, so an attempt whose job exists is left alone |
| Seat sync | `subscriptions.seats` (the last quantity pushed to Stripe) | switched off since feat-instagram-dm-sending R52 (`BILLING_SEAT_SYNC_ENABLED` `false`, BL9, WC-65): members are unlimited, nothing is enqueued and the hourly `subscription-seat-reconcile` is not scheduled |
| Plan state (a grace that ended, the trial notices, a switched-off plan row) | `billing.subscriptions` | `subscription-plan-state-check` — every 15 min the sweep adds one check per due subscription (BL17, WC-59); the notices are once by their dedupe keys, the app's plan-change task once by its job id |
| The accounts' plan stops (the month wake, a `plan_ended` the event missed) | `app.channel_accounts.plan_stop_reason` | `instagram-sending-repair` — `repair-month-wake` every minute (WC-37) and `repair-plan-stops` every 15 min (WC-38) add one task per due organization on `instagram-database-tasks` |
| Instagram down for all, the app-limit count's reset, late lanes; Live replies whose Live ended; the "will go / may expire" estimate | `app.sending_states` (all-accounts stop), `app.instagram_outgoing_messages` + `app.instagram_media.live_ended_at`, the slow lane's `estimate_*` | `instagram-sending-repair` — `outage-check` every 10 s (an interval, `everyMilliseconds`), `live-check` every minute, `waiting-estimate` every 10 min (WC-22, WC-16, WC-24 — R48); the clock check (WC-23) and the "Redis lost" rebuild (WC-21) run in each worker process, not on the schedule |
| The synthetic DM canary (one message through claim → send → save, D36) | `app.instagram_outgoing_messages` + `app.instagram_send_attempts` of the canary organization (`INSTAGRAM_CANARY_ORGANIZATION_PUBLIC_ID`) | `instagram-sending-repair` — `canary-pass` every 10 min (WC-2, fix-dm-engine-hardening R8b; a no-op while `BACKLOG_ALERTS_ENABLED` is off or no canary organization is named): checks the previous pass's message landed `sent` with a `mid.canary.` id (the dry-run sender), sets `instagram_canary_last_pass_timestamp_seconds`, then records a synthetic DM and starts the next canary run; a missed pass is not retried — the gauge ages into the page alert ([observability runbook](../../deployment/runbooks/observability.md#synthetic-dm-canary)) |
| Bulk contact action (route 21, fix-dm-engine-hardening R11) | with `RESUME_SWEEPS_ENABLED`, `app.contact_bulk_actions` row, left `running` with its committed `cursor` | `repair-bulk-action-resume` — every minute, re-adds the next piece of every running action whose last piece is older than 2 min (a job id unique to the round, deduplicated per action); a piece locks the row and starts at its cursor, so nothing is done twice (a delete takes its next ids from the snapshot kept at the click, `selected_contact_ids`, and writes its row whatever the flag — feat-audience AU-D34; the snapshot is cleared when the row ends `done` or `failed`); an organization suspended, archived or being erased gets the action `failed` (K12); a delete that never started (no cursor, nothing done) more than `CONTACT_BULK_DELETE_START_DEADLINE_SECONDS` (15 min) after its click is `failed`, never re-added, erasing nobody (its owner got the error, or the queue was down that long — AU-D34) |
| Broadcast audience build (route 75 and the start duty, fix-dm-engine-hardening R12) | with `RESUME_SWEEPS_ENABLED`, `app.broadcasts` `sending` with no `audience_built_at`, its `audience_cursor` / `audience_piece_at` | `repair-broadcast-audience-resume` — every minute, re-adds the build of every such broadcast whose last piece (or start) is older than 2 min, from the committed cursor; an organization no longer active gets the broadcast `cancelled` · `organization_off` (K12, BC5); a piece whose conditions name an automation purged since the send gets it `cancelled` · `automation_gone` and tells the automation editors once (fix-broadcast-missing-automation). With the flag off it still re-adds the first piece of a broadcast whose audience was never started (no piece, no recipient), after the same 2 min (fix-instagram-automation-test-run SN5) |
| Notification | row written, then deleted when its dispatch fails | not recovered — dropped by design |
| Contact CSV export (feat-audience WC-5, WC-6, CE9) | `app.contact_exports` row, left `pending` (or `processing` past 15 min) | no repair duty — the requester's status read (`GET /api/v1/app/contact-exports/{contact_export_id}`) re-queues a `pending` export older than 2 min or a `processing` one older than 15 min (job id `contact-export-<cexp_…>-<attempt>`), at most 3 builds, then fails it `export_stuck`; an export nobody reads again is purged at `expires_at` |
| Data export | `auth.user_data_exports` row, left `pending` | `reclaim-pending-user-data-exports` — a repeatable job on the export queue itself, every 5 min, re-enqueues exports still `pending` after 5 min; the job id is the export's public id |
| Instagram reconnect notice | none — the break is on `app.channel_accounts` (`connection_status` `error`, keyed by its `updated_at` at the break), but no row records the notice | not recovered — logged (`app.instagram_account.reconnect_notice_enqueue_failed`); the Instagram page still shows the reconnect card |
| Channel connection token check; Instagram webhook subscription check | none — the sweeps list the due connections / the `connected` accounts | the next hourly sweep lists a due connection again; the next 10-minute window checks each account again (the launch daily account check is retired — R40 × R51 merge) |
| Instagram intake per kind (feat-instagram-dm-sending WH5, R38; per conversation with `FAIR_SENDING_ENABLED`, fix-dm-engine-hardening WH2, WC-22) | `app.instagram_webhook_events` rows, left `received` | `reclaim-instagram-webhook-events` — a repeatable job on the intake queue itself, every minute, re-adds the intake job of every (account, kind group) with an event still waiting 1 min after it arrived and not claimed in 5 min (up to 100 a run; with `FAIR_SENDING_ENABLED` also a message group whose head is leased while another conversation's head waits so), and sends each `failed` event whose `next_attempt_at` is due back to `received` while its trigger is under 7 days old (R39, WH17/WH21); the per-kind deduplication makes the add a no-op while that job is live. With `FAIR_SENDING_ENABLED` DM intake claims one head per conversation (account, contact): a stuck head holds back only its own conversation; a temporary failure holds that conversation back for the job's backoff retry while the job takes the account's others |
| Instagram missed comments (feat-instagram-dm-sending WH17, WC-26, R39; fix-dm-engine-hardening R14, WC-14) | comments Meta never delivered (webhook off, an outage); with `SCALED_SWEEPS_ENABLED`, `app.instagram_accounts.next_comment_check_at` | `sweep-instagram-missed-comments` — a repeatable job on the intake queue, every 30 min, adds one `missed-comment-check` task per connected account with a due watched post, the first 5,000 accounts (spread over the round; the full pass at the lowest priority, spread over 10 min, when its posts were last read over 60 min ago); with `SCALED_SWEEPS_ENABLED` it does nothing and `repair-missed-comment-sweep` takes over — every minute a due-date queue over every Instagram account of a live organization whose `next_comment_check_at` has passed (oldest first, no cap, claimed `FOR UPDATE SKIP LOCKED` and moved on 30 min, its look added at once — a not-connected account is moved on without a look, fix-automation-leftovers L-D9), after a gap pass that brings forward a normally busy account (a watched post saw a comment in the last 60 min) with no comment webhook for 10 min; a lost look add leaves the account due again at its next time. The look saves new comments through the webhook's store function, so a comment also delivered is saved once, and — with the flag — stops once it made 20 % of the connection's recent Meta calls (sends always win, IA3) |
| Instagram mention text reads (change-instagram-ux-polish MN4, WC-4, R3) | a mention stored without its text, `app.instagram_mentions.next_text_read_at` (+ `text_reread_count`, 0–3) | `repair-mention-text-reread` — every minute while `SENDING_ENABLED`, a due-date queue over every mention whose `next_text_read_at` has passed (oldest first, claimed `FOR UPDATE SKIP LOCKED` and held 15 min), each handed one `mention-text-reread` task on `instagram-tasks` at the lowest priority; a lost task add leaves the mention due again when the hold ends. The task reads Meta again at +15 min, +2 h and +24 h after the mention (Meta usage ≥ 80 % moves it on 15 min uncounted), then gives up; it fills, never creates a contact or starts a run |
| Instagram unconfirmed public replies (change-instagram-ux-polish CM3, WC-5, R4) | a team reply route 176 sent without Meta's answer, `app.instagram_comments.reply_check_at` (+ `unconfirmed_reply_*`, `reply_check_count`, 0–3) | `repair-comment-reply-settle` — every minute while `SENDING_ENABLED`, a due-date queue over every comment whose `reply_check_at` has passed (oldest first, claimed `FOR UPDATE SKIP LOCKED` and held 5 min; a reply sent an hour or more ago is cleared there as not found), each handed one `comment-reply-settle` task on `instagram-tasks` at the intake's low priority; a lost task add leaves the comment due again when the hold ends. The task reads the comment's replies at +2, +6 and +15 min after the reply (Meta down, busy or the pace at `wait` → 5 min on, uncounted, never past the hour): found → answered by the team; not found three times → its earlier state; it never re-sends |
| Instagram insight snapshot (feat-instagram-insights WC-1, R5; change-instagram-ux-polish WC-2, WC-3, R2) | none — the sweep lists every connected account that granted `instagram_manage_insights` (the account's own `scopes`, else its connection's) | `sweep-instagram-insight-snapshots` — a repeatable job on the intake queue, hourly at minute 17, adds one `instagram-insight-snapshot` task per such account on `instagram-tasks`, spread over the hour; an ended day already stored makes no Meta call, so a lost task or a refused day is tried again the next hour. Meta refusing the insights permission is recorded on the account (`instagram_manage_insights` removed from its `scopes`), so the sweep skips it until a reconnect clears the list; after the day's snapshot the task fills the account's missed days within the last `INSTAGRAM_INSIGHT_CATCH_UP_DAYS` (7) ended days, oldest first, stopping at 80 % Meta usage (a post's missed day stays a gap) |
| Past-comments read (feat-instagram-dm-sending AU32, WC-41, R41) | `app.automation_backfills` rows, `queued` or `reading` (the page mark is `updated_at`) | `watch-automation-backfill-reads` — a repeatable job on the intake queue, every 10 min, wakes the `automation-backfill-read` task of every account with a `reading` read and no new page for 30 min (started again from zero) or a `queued` read waiting over 10 min |
| "My next post" linking (feat-instagram-dm-sending AU6, WC-43, R41) | none — the waiting automations are the state (`next_post_status` `waiting`) | `sweep-next-post-linking` — a repeatable job on the intake queue, every 15 min, adds one `next-post-linking` task per connected account with a live waiting "my next post" automation; a lost task is the next round's |

An enqueue failure never marks an outbox row failed: it leaves the row for its sweep. Every producer and every job name not itself scheduled is listed with its recovery — a sweep the scheduler registers, or why it is not recovered — in `src/tests/global/enqueue-recovery.global.test.ts` (fix-dm-engine-hardening D39).

### Prometheus metrics (BullMQ)

When **`METRICS_ENABLED=true`**, workers export BullMQ telemetry to the shared Prometheus registry:

| Metric                                                | Source                                                                                                         |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `bullmq_queue_{waiting,active,delayed,failed}{queue}` | `refreshBullMQQueueGauges()` — called from `refreshMetricsBeforeScrape()` before `GET /metrics`                |
| `bullmq_job_duration_seconds{queue,job_name}`         | `attachBullMQJobMetrics()` on worker `completed` — attached to every worker by `bootstrap.ts`, with the dead-letter hook and the heartbeat |
| `bullmq_provider_outage_parked_jobs_total{queue,provider,reason}` | `createProviderPausableWorker` — each job parked by a provider outage or throttle ([Provider outage pause](#provider-outage-pause)) |

Queue depth gauges cover every worker queue — `WORKER_QUEUE_NAMES` in [`queue-catalog.ts`](../../../src/infrastructure/queue/queue-catalog.ts), the one list the gauges, the DLQ depth sampler and trim, the heartbeat read-out and Bull Board share, pinned to the registry by `queue-catalog.coverage.unit.test.ts`. See [observability runbook](../../deployment/runbooks/observability.md) for scrape setup and metric names.

---

## Naming conventions

- **Event types**: `"<domain>.<verb>"` (e.g. `organization.created`)
- **Queue names**: `"<domain>"` (e.g. `organization`)
- **Job names**: `"<domain>.<action>"` (e.g. `organization.created`)
- **Payload fields**: prefer **snake_case** in event payloads (e.g. `organization_id`, `created_by`)
- **Full names only**: `repository` not `repo`, `organization` not `org`, `database` not `db`

---

## Resilience settings

There is no project-wide default: every queue sets `attempts` and `backoff` in its enqueue
options, caps `removeOnComplete` / `removeOnFail`, and adds retry jitter
(`QUEUE_RETRY_JITTER_RATIO`, 20%). Current settings:

| Queue | Attempts | Backoff |
| ----- | -------- | ------- |
| `notification` (also the weekly summary and the grouped contact-details notes, R53), `user-data-export`, `instagram-reconnect-notice` | 3 | exponential from 5 s |
| `channel-connection-token-check` | 3 | exponential from 1 min |
| `subscription-seat-sync`, `instagram-webhook` | 5 | exponential from 5 s |
| `stripe-webhook` | 5 | custom, doubling from 10 s (`stripe-webhook-backoff.util.ts`) |
| `mail` | 8 | custom, doubling from 5 s (`mail-backoff.util.ts`) |
| `webhook-delivery` | 8 | custom schedule, 1 min → 10 h (`WEBHOOK_DELIVERY_RETRY_DELAYS_MS`) |

Attempts are spent only on failures that are the job's own. A provider outage spends none — see
[Provider outage pause](#provider-outage-pause).

### Provider outage pause

A queue whose every job calls one third-party provider is built with
`createProviderPausableWorker` ([`provider-outage-pause.util.ts`](../../../src/infrastructure/queue/worker-runtime/provider-outage-pause.util.ts)).
While that provider is down the whole queue pauses — on every replica — and retries every five
minutes until the provider is back; then everything that waited is processed.

| Queue | Provider (circuit) |
| ----- | ------------------ |
| `mail` | `resend` |
| `stripe-webhook`, `subscription-seat-sync` | `stripe` |
| `user-data-export` | `s3` |

Instagram intake (`instagram-webhook`) is **not** provider-pausable (feat-instagram-dm-sending WH25, P47 F3): it makes no Meta call but fail-open reads, so an Instagram outage never pauses it (`worker-registration.registry.unit.test.ts` pins it on the database limiter).

- **What counts as an outage** (`toProviderOutageError`): the provider's circuit is open (the call
  never left), or a failure leaves the circuit not CLOSED — it tripped it, or it was a half-open probe
  that failed. A failure while the circuit stays CLOSED, a refusal of this one request
  (`countsAsCircuitFailure: false`) and `UnrecoverableError` are the job's own and take the queue's
  attempts and backoff as before.
- **What happens:** the queue-wide pause is set in Redis for `PROVIDER_OUTAGE_PAUSE_MS` (5 minutes)
  and the job moves to `delayed` for the same time without spending an attempt (`job.moveToDelayed` +
  `DelayedError`). It re-enters at the back of the line, so a job that keeps failing as the probe
  cannot hold the queue — the job behind it probes next.
- **Why a limiter:** BullMQ enforces a queue-wide pause in its Lua only for a worker that declares a
  limiter. Every pausable worker declares `PROVIDER_OUTAGE_PAUSABLE_LIMITER` (a million jobs a
  second — never reached). Without it the pause held only the replica that set it, and only for
  BullMQ's 30-second `maximumRateLimitDelay`.
- **Throttle ≠ outage:** a provider saying "slow down" (Resend 429 `rate_limit_exceeded`) is not
  an outage. It does not count against the circuit; the processor reports it with the provider's
  `Retry-After` (`ProviderOutageError.retryAfterMs`) and the queue pauses only that long. A pause
  only ever extends — a one-second throttle never cuts a five-minute outage pause short. Resend's
  daily and monthly quota 429s are outages: they last until the quota resets.
- **Pacing:** the `mail` worker's limiter is `RESEND_MAX_REQUESTS_PER_SECOND` (default 10 — Resend's
  per-team limit), enforced across every replica, so a burst is spread out instead of throttled.
  The other pausable workers keep `PROVIDER_OUTAGE_PAUSABLE_LIMITER`.
- **The probe:** when the pause ends the next job runs. The circuit (its reset window is shorter than
  five minutes) is half-open by then, so that job is the probe: it succeeds and the queue drains, or
  it fails and the queue pauses again.
- **Mail:** the processor releases the outbox claim on an outage or throttle — even on the last
  attempt — so the row waits for Resend instead of being failed (and its body scrubbed). The row has
  one live job: `enqueueMailOutboxJob` deduplicates on the row's token, so the outbox sweeper's
  re-enqueue on every pass of a long outage adds nothing. Mail has two lanes: notification fan-out
  goes out `bulk` (BullMQ priority `MAIL_BULK_LANE_PRIORITY`), everything else `transactional`
  (no priority) — and BullMQ takes a job without a priority first, so a sign-in code never waits
  behind a broadcast.
- **Seen from outside:** a `queue.provider_outage.paused` warn log (`queue.provider_throttle.paused`
  at info for a throttle) and `bullmq_provider_outage_parked_jobs_total{queue,provider,reason}` per
  parked job, the queue's `delayed` and `waiting` counts growing, and the circuit-breaker transitions.
  `getProviderPauseLeftMs(queue)` (BullMQ `getRateLimitTtl(Number.MAX_SAFE_INTEGER)`, which never
  reports the limiter's ordinary per-second count) answers how long a queue's pause has left.
- **Stripe:** the `stripe-webhook` ingress and reclaim adds deduplicate on the event id, so the
  reclaim sweep — which re-enqueues ledger rows left `processing` — adds nothing while the event's
  job is parked for an outage (it used to add one job per event every five minutes).
- **Readiness:** a paused queue's waiting jobs do not count toward a "stalled" worker
  (`getQueuesWaitingJobCount` skips it) — its work waits by design, and a worker restarted for it
  would only pause again. `/readyz` reports `provider_pause_ms` per throughput queue.
- **Not paused:** scheduled sweeps (a failed run retries on the next tick) and `webhook-delivery` —
  one customer's endpoint being down is not an outage of every other customer's.

---

## Worker concurrency and exactly-once side effects

When the same BullMQ job can be processed concurrently (retries, stalls, or multiple worker processes), processors must not double-apply side effects (duplicate email, duplicate outbound webhook HTTP, duplicate subscription sync).

| Worker               | Claim mechanism                                                                              | Terminal skip                                                                                  |
| -------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| **Stripe webhook**   | `StripeWebhookEventRepository.tryClaimEvent()` in the worker — the ingress only records the row (`recordAtIngress`, `ON CONFLICT DO NOTHING`) and never claims it | `processed_duplicate` → no handler                                                             |
| **Webhook delivery** | `WebhookDeliveryAttemptRepository.tryMarkSending()` — any status but `SENT` → `SENDING` (`attempt_count + 1`) | `already_sent` → no HTTP; a `SENDING` row is re-claimed at once (BullMQ runs one execution per job id, so it belongs to a crashed one); receivers dedupe on `X-Webhook-Delivery-Id` |
| **Mail**             | `tryClaimPendingMailOutbox()` — `pending` → `sending` update                                 | `already_sent` → no Resend call                                                                |
| **Seat sync**        | None needed per run — it pushes an absolute quantity. Jobs for one organization never overlap: the enqueue deduplicates on `seat-sync-<organization>` with `keepLastIfActive` (`subscriptionSeatSyncDeduplication`), so a burst collapses into one job and a change that lands mid-run is synced once more after it | — (each run reads the live member count; before the key, two replicas could run one organization at once and the stale count could finish last) |

Stuck `sending` rows (worker crash after claim) are reclaimed to `pending` by the repeatable **mail-outbox-sweeper** job (`reclaimStaleSendingMailOutboxTokens`) before re-enqueue.

Regression tests: `src/tests/integration/worker-race/*.integration.test.ts` (`pnpm test:integration`).

---

## Worker Postgres context (RLS)

HTTP requests set `app.current_organization_public_id` per unit of work: the auth middleware derives the organization from the signed `org` claim, and the service opens `withAppDatabaseContext` with the request's scope. **Workers do not** have a request — each job must use an explicit context wrapper before querying FORCE RLS tables.

| Context wrapper                                                             | GUC / purpose                                                            |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `withAppDatabaseContext` (organization job scope) / `runOrganizationScopedWorkerJob` | `app.current_organization_public_id` — tenant mutations and reads; given the job's `userPublicId` also `app.current_user_public_id`, so a job about one person can read that person's own rows (the notification dispatch reads the recipient's `auth.users` row) |
| `MAINTENANCE_SCOPE.GLOBAL_RETENTION_CLEANUP` / `runGlobalRetentionWorkerJob` | `app.global_retention_cleanup` — cross-tenant tombstone retention       |
| `withAppDatabaseContext` (user job scope) / `runUserScopedWorkerJob`  | `app.current_user_public_id` — GDPR export                                      |
| `MAINTENANCE_SCOPE.SESSION_RETENTION_CLEANUP`                               | `app.session_retention_cleanup` — session cleanup worker                 |
| `withMaintenanceDatabaseContext(MAINTENANCE_SCOPE.SYSTEM_TABLE_WORKER)`     | No tenant RLS — `auth.mail_outbox`, `billing.stripe_webhook_events` only |
| `withMaintenanceDatabaseContext(MAINTENANCE_SCOPE.APP_PARTITION_UPKEEP)`    | EXECUTE on `app.fn_manage_time_partitions` only — the partition upkeep's processor (`src/domains/app/workers/app-partition-upkeep.*`, P410) |

`src/worker.ts` sets `MEEPZO_BE_RUNTIME=worker`. Calling `getRequestDatabase()` without a pinned ALS session throws `WorkerDatabaseContextError`. Pass `databaseHandle` into `createWorker*Repository(databaseHandle)` for tenant-scoped work.

FORCE RLS table list: `src/infrastructure/database/utils/force-rls-tables.constants.ts`. Security regression: `src/tests/security/rls/worker-rls-context.security.test.ts`.

---

## Worker registry and queue families

Every BullMQ worker is registered exactly once in [`worker-registration.registry.ts`](../../../src/infrastructure/queue/worker-runtime/worker-registration.registry.ts) — the **single source of truth** for **worker startup** (`bootstrap.ts`), **Postgres connection budgeting** (`worker-connection-budget.ts`), **scheduler filtering** (`scheduler.ts`), and **scheduler ↔ registry consistency** (`scheduler-registry-audit.ts`). A registration declares:

| Field                             | Purpose                                                                                                                                                                                                                                                                                 |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `queueName`                       | BullMQ queue (unique per worker)                                                                                                                                                                                                                                                        |
| `family`                          | One of `mail`, `notify`, `webhook`, `stripe`, `instagram` (the Instagram send queues too, P140), `retention`, `observability` — used by `WORKER_QUEUE_FAMILIES` to split processes                                                                                                                                            |
| `usesPostgres`                    | If `true`, the worker holds a Postgres pool checkout per concurrent job                                                                                                                                                                                                                 |
| `scheduled`                       | `true` for cron-driven workers (entry exists in `scheduler.ts`); `false` for event-driven or orphan workers. Cross-checked at startup — mismatches log `worker.registry.scheduler_mismatch`                                                                                             |
| `criticality`                     | `throughput` (drives user-visible latency), `maintenance` (cron / retention), or `observability` (metrics only)                                                                                                                                                                         |
| `holdsConnectionDuringExternalIo` | `true` when the Postgres checkout is held during an outbound HTTP/S3/Resend/Stripe call (e.g. S3-bound retention/export workers). Slow externals on these workers translate to pool starvation; surfaced in pool-pressure alerts as `workerPeakPostgresConcurrencyHoldingExternalIo`. Webhook delivery is **not** in this set: it claims and records in separate short transactions, so the outbound POST runs with no open checkout |
| `resolvePostgresConcurrency()`    | Concurrency contribution to the per-process pool budget                                                                                                                                                                                                                                 |
| `databaseSlotLimiterName`         | Optional: the in-process database limiter the worker's units of work take their slots from (the Instagram send, intake and task workers, `instagram-database`). Its `resolvePostgresConcurrency()` reports the limiter's size, and the budget counts each named limiter **once per process** — slots, not job places. A unit of work that waits 2 s for a slot puts its ticket back with no try used (`worker-database-slot-limiter.ts`) |
| `isEnabled()`                     | Optional skip (e.g. mail/Stripe disabled by env)                                                                                                                                                                                                                                        |
| `create()`                        | Factory invoked by bootstrap                                                                                                                                                                                                                                                            |

Currently **46 workers** are registered (**43** use Postgres, **3** are Redis-only — `idempotency-cardinality`, `dlq-depth`, `commit-dispatch-recovery`; **37** run a cron — among them `user-data-export`, `channel-connection-token-check` (its hourly sweep, the 10-minute webhook subscription sweep and, fix-dm-engine-hardening R20, the every-minute paced checks Meta's callbacks queue — `work-channel-connection-checks`, at most 60 `debug_token` calls a minute by Meta's app-wide usage, a connection revoked only when Meta says its token is invalid), `instagram-webhook` and `notification` (the weekly summary's hourly sweep, R53) also take jobs added by others, their sweep riding the same queue, and `instagram-sending-repair` carries twenty-five duties (R52's two, R48's three watches, R47's eleven repairs, feat-instagram-inbox R11's inbox upkeep, fix-dm-engine-hardening R5's tag-count fold, R8b's synthetic DM canary every 10 minutes, R11's bulk-action resume, R12's broadcast audience resume, R13's 7-day run expiry and R14's missed-comment sweep, and change-instagram-ux-polish's mention text repair and reply settle — one job place each) — and **9** are event-driven only, among them the Instagram send and task queues `instagram-send-slow`, `instagram-send-fast` and `instagram-tasks` (family `instagram`, run in the existing `worker` service — P140), which register only while `SENDING_ENABLED` is on, and the database-heavy `instagram-database-tasks` (bulk contact changes, segment counts, broadcast audiences, the failed-message retry — split from the Meta-calling `instagram-tasks` with a per-organization cap, scale review S19, P217), which runs with sending off too). Add a new worker by appending one entry — bootstrap, scheduler filtering, connection budgeting, and the scheduler-registry audit pick it up automatically — and add its queue constant to `WORKER_QUEUE_NAMES` in [`queue-catalog.ts`](../../../src/infrastructure/queue/queue-catalog.ts) (plus `WORKER_THROUGHPUT_QUEUE_NAMES` for a throughput worker), which gives it a depth gauge, a sampled and trimmed DLQ, a heartbeat read-out and a Bull Board entry. `queue-catalog.coverage.unit.test.ts` fails until you do.

Every worker the bootstrap starts carries three hooks: the dead-letter + Sentry `failed` listener, the job-duration histogram, and the queue heartbeat (`worker:queue:<name>:last_job_at`, written at most every 5 s per queue). `/readyz` answers `stalled` when every recorded throughput heartbeat is older than `WORKER_HEALTH_STALL_TIMEOUT_MS` while jobs wait in a throughput queue that is not paused for its provider.

The worker's `/readyz` reports `workersRegistered` as the handles its process started: the repeatable-job scheduler plus each worker of its `WORKER_QUEUE_FAMILIES` that is enabled. A process running every family with every secret set therefore shows one more than the registry; a worker skipped for a missing secret (`mail` without `RESEND_API_KEY`, `stripe-webhook` without `STRIPE_WEBHOOK_SECRET`) or a family not selected shows fewer ([health-checks.md](../reliability/health-checks.md#worker-get-livez-and-get-readyz)).

Operational sizing per family is documented in [resource-limits.md → Worker Postgres pool demand](../../deployment/runbooks/resource-limits.md#worker-postgres-pool-demand-per-process). Split-service deployment guidance is in [worker-scaling.md](../../deployment/runbooks/worker-scaling.md#splitting-worker-services-by-family).

---

## Files and locations

| Concern                                                                             | Path                                                                                                                                                  |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Event bus                                                                           | `src/core/events/event-bus.ts`                                                                                                                        |
| Queue connection, scheduler, DLQ, bootstrap                                         | `src/infrastructure/queue/connection.ts`, `scheduler.ts`, `dead-letter.ts`, `bootstrap.ts`                                                            |
| Worker registry (families, Postgres demand, scheduled flag, criticality, factories) | `src/infrastructure/queue/worker-runtime/worker-registration.registry.ts`                                                                             |
| Worker connection budget                                                            | `src/infrastructure/queue/worker-runtime/worker-connection-budget.ts`                                                                                 |
| Scheduler ↔ registry audit                                                          | `src/infrastructure/queue/worker-runtime/scheduler-registry-audit.ts`                                                                                 |
| Worker family parsing                                                               | `src/infrastructure/queue/worker-runtime/worker-queue-family.util.ts`                                                                                 |
| Worker options                                                                      | `src/infrastructure/queue/worker-runtime/worker-options.ts` — `getDefaultWorkerOptions()`, `getWebhookWorkerOptions()`, `getRetentionWorkerOptions()` |
| Redis                                                                               | `src/infrastructure/cache/redis.client.ts`                                                                                                            |
| Domain aggregator                                                                   | `src/domains/<domain>/events/index.ts` → `register*EventHandlers()`                                                                                   |
| Event types + handlers                                                              | `src/domains/<domain>/sub-domains/<sub-domain>/events/*`                                                                                              |
| Queues + enqueue                                                                    | `src/domains/<domain>/sub-domains/<sub-domain>/queues/*`                                                                                              |
| Workers                                                                             | `src/domains/<domain>/sub-domains/<sub-domain>/workers/*` (or domain root for flat domains)                                                           |
| Worker entrypoint                                                                   | `src/worker.ts`                                                                                                                                       |
| BullMQ Prometheus gauges/histogram                                                  | `src/infrastructure/observability/metrics/bullmq-metrics.ts`, `prometheus-metrics.ts`                                                                         |

**Queue ownership:** `src/infrastructure/queue/` wires Redis, repeatable retention registration (`scheduler.ts`), dead-letter (`dead-letter.ts`), and worker startup only. **Processors** and event-driven **queue definitions + enqueue helpers** live in domain sub-domains — never in `infrastructure/queue/processors/` (that path does not exist).

**Repeatable / cron jobs:** register every `upsertJobScheduler` entry in `scheduler.ts` only. Domain worker files define the `Worker` processor (same queue name as in `scheduler.ts`).

| Scheduler id          | Queue             | Default cron (UTC)                 | Doc                                                              |
| --------------------- | ----------------- | ---------------------------------- | ---------------------------------------------------------------- |
| `daily-audit-export`  | `audit-export`    | `15 2 * * *` (`AUDIT_EXPORT_CRON`) | [audit-export.md](../security/audit-export.md)                   |
| `daily-audit-cleanup` | `audit-retention` | `0 3 * * *`                        | [data-lifecycle-deletion.md](../data/data-lifecycle-deletion.md) |
| `daily-app-partition-make` | `app-partition-upkeep` (job `make-app-partitions`) | `23 2 * * *` (fixed, no setting — WC-55: parts 14 days ahead — 60, one part per commit, with `SCALED_SWEEPS_ENABLED` (fix-dm-engine-hardening AW1, AW2); also once at worker start) | [data-lifecycle-deletion.md](../data/data-lifecycle-deletion.md) |
| `hourly-app-partition-drop` | `app-partition-upkeep` (job `drop-expired-app-partitions`) | `37 * * * *` (fixed, no setting — WC-48–WC-52: expired parts of the fourteen time-split app tables dropped — the broadcast recipients' only with `SCALED_SWEEPS_ENABLED` (WC-18); one part per commit with the flag on) | [data-lifecycle-deletion.md](../data/data-lifecycle-deletion.md) |
| `hourly-app-table-clean-up` | `app-partition-upkeep` (job `clean-up-app-tables`) | `7 * * * *` (fixed, no setting — WC-53, WC-54, WC-62, P92: deleted broadcasts and segments, recipients (while `SCALED_SWEEPS_ENABLED` is off — WC-18), stop history, tag events and month counts, and — whatever the flags, so rows a flag wrote while on still expire once it is off — the masked webhook payloads 72 h after processing (fix-dm-engine-hardening WC-17), held echoes after 15 minutes, finished bulk actions and decided token checks after 90 days (WC-23), contact exports past `expires_at` with their file first (feat-audience WC-7), within a 10-minute budget; gauge `retention_cleanup_oldest_overdue_seconds`) | [data-lifecycle-deletion.md](../data/data-lifecycle-deletion.md) |
| `hourly-session-cleanup` | `session-cleanup` | `12 * * * *` (`AUTH_SESSION_CLEANUP_CRON` — WC-64, P92: sessions and trusted devices, within the budget) | [data-lifecycle-deletion.md](../data/data-lifecycle-deletion.md) |
| `automation-run-wait-expiry-hourly` | `automation-run-wait-expiry` | `0 * * * *` (fixed, no setting — launch D8: runs waiting more than 7 days cancelled, 500 an hour; does nothing with `SCALED_SWEEPS_ENABLED` — `repair-run-wait-expiry` owns the expiry, fix-dm-engine-hardening R13) | [data-lifecycle-deletion.md](../data/data-lifecycle-deletion.md) |
| `hourly-automation-tombstone-cleanup` | `automation-tombstone-retention` | `47 * * * *` (fixed, no setting — launch AQ7; WC-47, P92: within the budget, with the automations' unused file links) | [data-lifecycle-deletion.md](../data/data-lifecycle-deletion.md) |
| `channel-connection-callback-checks` | `channel-connection-token-check` (job `work-channel-connection-checks`) | `* * * * *` (fixed, no setting — fix-dm-engine-hardening CC4, WC-21: the token checks Meta's callbacks queued, at most 60 a minute by Meta's app-wide usage; nothing while `META_CALLBACK_VERIFY_ENABLED` is off) | [data-lifecycle-deletion.md](../data/data-lifecycle-deletion.md) |
| `instagram-webhook-reclaim` | `instagram-webhook` (job `reclaim-instagram-webhook-events`) | `* * * * *` (fixed, no setting — launch WH15; with `SCALED_SWEEPS_ENABLED` an indexed scan of each account group's oldest waiting event that also sets `instagram_webhook_intake_oldest_waiting_seconds`, fix-dm-engine-hardening WH10; with `FAIR_SENDING_ENABLED` it looks past a leased message head to the account's other conversations, WH2; then it raises every waiting `intake-comments` job at priority 5 (a flooded account's at 10 only after `INSTAGRAM_FLOODED_COMMENT_INTAKE_AGE_MINUTES` (10), to the tail of priority 1 — fix-webhook-intake-load, narrowing P-D12) added over `INSTAGRAM_COMMENT_INTAKE_AGE_MINUTES` (2) ago to priority 1 at the head of that priority, so a DM stream cannot starve comments — fix-instagram-pipeline-tuning T3, P-D7, WC-2; `intake-tag-events` jobs by the same bands and ages, always to the tail of priority 1 — fix-tag-intake-ageing) | [FLOWS.md › instagram-webhook-processing-flow](../../../src/FLOWS.md#instagram-webhook-processing-flow) |
| `instagram-repair-<duty>` (nineteen) | `instagram-sending-repair` (jobs `repair-lost-turns`, `repair-stuck-sends`, `repair-expiry`, `repair-closed-windows`, `repair-reply-trim`, `repair-paused-cancel`, `repair-counts`, `repair-broadcast-start`, `repair-broadcast-end`, `repair-tag-event-pickup`, `repair-tag-count-fold`, `repair-open-run-keys`, `repair-bulk-action-resume`, `repair-broadcast-audience-resume`, `repair-run-wait-expiry`, `repair-missed-comment-sweep`, `repair-mention-text-reread`, `repair-comment-reply-settle`, `repair-inbox-upkeep` — the team inbox's idle release, snooze wake-up, stuck team reply and late file copy, feat-instagram-inbox R11) | `<index × 3> * * * * *` (fixed, no setting — once a minute, each duty at its own second: its index in `INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES` × 3 s, a six-field cron with a leading seconds field, so the nineteen spread over seconds 0–54 instead of all asking for the `instagram-database` slots at second 0 — `instagramSendRepairDutyCron`, fix-instagram-pipeline-tuning T2, P-D6, WC-1; feat-instagram-dm-sending SN6, P94: one scheduler per duty, each working until its 40 s budget is spent, every database unit in an `instagram-database` limiter slot, `repair_duty_round_seconds` / `repair_duty_backlog` per duty; ROUTE row R47 on R52/R48's repair queue, one job place per duty — the R47 × R48 merge, P222; with `SEND_FENCE_ENABLED`, `repair-stuck-sends` settles a stuck send by its attempt's facts and matches the held echoes again, dropping them after 15 minutes — fix-dm-engine-hardening R8, WC-8, WC-9; with `RESUME_SWEEPS_ENABLED`, `repair-bulk-action-resume` and `repair-broadcast-audience-resume` re-add a bulk contact action or a broadcast audience build whose last piece is older than 2 minutes from the cursor its row committed, and fail / cancel the work of an organization no longer active — R11, R12, WC-11, WC-12 (a bulk delete never started within 15 minutes is failed instead of re-added — feat-audience AU-D34) (flag off, `repair-broadcast-audience-resume` still re-adds a never-started broadcast's lost first piece — fix-instagram-automation-test-run SN5); with `SCALED_SWEEPS_ENABLED`, `repair-run-wait-expiry` ends every run past its 7 days by the database's clock through `endRun('wait_expired')` — a due-date queue (`due-date-queue.util.ts`), her contact, the automation and the run `FOR UPDATE SKIP LOCKED`, an answer of hers from before the deadline still waiting in intake holding it — R13, WC-13; `repair-missed-comment-sweep` is the missed comments' due-date sweep — R14, WC-14; with `SENDING_ENABLED`, `repair-mention-text-reread` is the mention text repair's due-date queue — change-instagram-ux-polish R3, WC-4 — and `repair-comment-reply-settle` the unconfirmed public reply's — R4, WC-5; with `FAIR_SENDING_ENABLED`, `repair-lost-turns` wakes a held lane — stopped by a testable stop whose time is over, with work, on an account whose one test is free — instead of re-ticketing every stopped lane, `repair-stuck-sends` ends only an account test whose time ran out, and every wake skips an organization that is suspended, deleted or being erased — R17, WC-15, SN10, SN13) | [repair-duty.util.ts](../../../src/infrastructure/queue/worker-runtime/repair-duty.util.ts) |

---

## Dead-letter queue and alerting

- A failure is **final** when retries are exhausted (`job.attemptsMade >= (job.opts.attempts ?? 1)`) or the job threw BullMQ `UnrecoverableError` (a job that can never succeed — a missing row, an unreadable secret). `attachDeadLetterAndAlerting` then records it in `audit.dead_letter_jobs` (with its `replay_depth`) and mirrors it to **`<source-queue-name>-dlq`** with a snake_case snapshot (`original_queue`, `original_job_id`, `original_data_summary`, `failed_reason`, `replay_depth`, …). `failed_reason` / `error_stack` are redacted first: a database failure is stored as `Database query failed (SQLSTATE …, constraint …, table …)` — never Drizzle's `Failed query: … params: …` or the driver's row `detail` (C-1). BullMQ's own `failedReason` on the failed job hash is the thrown message as-is.
- Transient failures: `queue.job.retry` at **warn**. Final failures: `queue.job.final_failure`, one Sentry event per failure (fingerprint `worker_final_failure` + queue + job name). An error that declares `expectedFinalFailure: true` (a customer webhook endpoint that never accepted the delivery) is recorded the same way but logged `queue.job.final_failure_expected` at **warn** with no Sentry event. Do not call `captureException` from per-job `failed` handlers (duplicates across retries).
- The `dlq-auto-retry` sweeper replays each ledger row of a replayable queue (`webhook-delivery`, `notification`; mail and Stripe webhook rows carry their own retry) once, after the cooldown, through the source queue's own producer, one level deeper in its lineage (`dlqReplayAttempt`); a lineage stops at `DLQ_AUTO_RETRY_MAX_COUNT`. See [dlq-runbook.md](../../process/dlq-runbook.md).
- Workers return `{ worker, queueName, close }` (`WorkerHandle` in `bootstrap.ts`).
- Bull Board lists each `-dlq` next to its source queue when enabled.
- **Mirror bounds:** no worker consumes a `-dlq` mirror, so its snapshots stay `waiting` and BullMQ's `removeOnComplete` / `removeOnFail` never fire for them. A mirror holds at most `DEAD_LETTER_MIRROR_MAX_JOBS` (1,000) snapshots — past that a final failure is still recorded in `audit.dead_letter_jobs` and alerted, only not mirrored (`queue.dead_letter.mirror_full`) — and `trimDeadLetterQueueMirrors` removes snapshots older than 30 days on every DLQ-depth tick (`queue.dead_letter.trimmed`). A failure storm cannot fill the Redis every queue runs on.
- On shutdown: drain the workers (`drainWorkerHandles` — each worker stops taking jobs and waits for its active ones, while the started work of `startWorkUnlessDraining` is awaited, all within the one shutdown budget), then `closeDeadLetterQueues()` and the producer queues, then Redis and Postgres last (`src/worker.ts`). With `SEND_FENCE_ENABLED` the Instagram send core registers each Meta call and its save as started work; a send claimed but not yet calling when shutdown begins goes back to `waiting` (fix-dm-engine-hardening K6, SNM8).
- **Poison messages** (payload that fails `*.job.schema.ts` validation) never burn the retry budget: each worker entry point validates `job.data` via `parseJobDataOrDeadLetter` (`src/infrastructure/queue/dlq/poison-job.util.ts`), which records the dead-letter (Postgres + Redis mirror) and throws BullMQ `UnrecoverableError`, marked `markDeadLetterRecorded`, so remaining attempts are skipped. `attachDeadLetterAndAlerting` alerts on it without a second record. The producer-side `parseBullMQJobData` still throws a plain error — enqueue is not a retry path.

## Distributed tracing across the queue

Every `enqueue*` helper injects the active W3C trace context (`captureTraceContextForPropagation`) into the job payload (`traceparent` / `tracestate`, shared `traceContextJobFieldsSchema`); each worker re-enters that context with `runWithPropagatedTraceContext` (`src/infrastructure/observability/tracing/trace-context.util.ts`), so the worker span is a child of the originating API request. Jobs enqueued outside an active span (or with tracing off) simply omit the fields and run without a new span.

---

## Canonical examples

**Tenancy — membership invitation**

```text
membership-invitation.service.ts  →  eventBus.emit(tenancy.membership_invitation.created|resent)
tenancy/sub-domains/membership-invitation/events/*.ts  →  recordOutboxEmail() + onCommit(dispatchOutboxEmail)
tenancy/events/index.ts  →  registerTenancyEventHandlers()
```

**Auth — transactional email**

```text
email-login.service.ts / auth-method.service.ts  →  eventBus.emit(auth.*.requested)
auth/sub-domains/auth-method/events/*.ts  →  recordOutboxEmail() + onCommit(dispatchOutboxEmail)
auth/events/index.ts  →  registerAuthEventHandlers()
```

**Billing — Stripe webhooks (BullMQ, not event bus)**

```text
stripe-webhook.routes  →  stripe-webhook.service  →  enqueueStripeWebhookJob()
billing/sub-domains/stripe-webhook/workers/stripe-webhook.worker.ts  →  processor
```

**Notify — webhook delivery (event bus)**

```text
emitWebhookDeliveryRequested()  →  notify/sub-domains/webhook/events/
webhook-delivery.event-handlers.ts  →  enqueueWebhookDelivery()
```

**Outbound webhook SSRF:** `webhook-delivery.worker` uses `createPinnedWebhookFetch()` (`src/shared/utils/security/webhook-outbound-fetch.util.ts`). DNS is resolved once per delivery via `resolveAndPinWebhookUrl()`; the HTTP client connects to the pinned public IP while sending the original `Host` / TLS SNI. `validateWebhookUrl()` at create/update time uses `ipaddr.js` to normalize IPv4-mapped IPv6 literals (e.g. `[::ffff:127.0.0.1]`) before range checks, and rejects private, link-local, CGNAT, loopback, and other non-routable targets. Optional `WEBHOOK_URL_ALLOWLIST` (comma-separated host suffixes) further restricts hostnames in production.

`src/core/events/register-event-handlers.ts` calls each domain’s `register*EventHandlers()` from `buildApp()` before routes.

---

## Implementation checklist

The full rule set is [queue-and-worker-rules.md](queue-and-worker-rules.md); in order:

1. **Emit** — After DB write in service: `eventBus.emit({ type, payload, timestamp })` with snake_case payload.
2. **Handle** — Register once via `registerEventHandlers()`; validate payload, enqueue job, catch/log (do not throw to HTTP).
3. **Work** — Worker: switch on `job.name`, structured logs, idempotent when possible. A queue whose every job calls one third-party provider is created with `createProviderPausableWorker` ([Provider outage pause](#provider-outage-pause)).
4. **Bootstrap** — Retention schedules in `scheduler.ts`; domain workers in `bootstrap.ts` (from `src/worker.ts`).
5. **Shutdown** — SIGTERM/SIGINT: `drainWorkerHandles` (no new job, started work awaited, unstarted work put back by its owner), `closeDeadLetterQueues()` and the producer queues, close Redis and Postgres last, exit 0.

---

## Don'ts

- Don't call integrations directly from services (emit events instead).
- Don't push jobs from HTTP controllers; keep enqueue in services/events.
- Don't place **processors** in `src/infrastructure/queue/` — use `src/domains/.../workers/*`. Event-driven queue + enqueue helpers belong in `src/domains/.../queues/*`.
- Don't register repeatable processors outside `scheduler.ts` (schedulers only, no processors there).

---

## Related

- [documentation-system.md](../architecture/documentation-system.md) — ownership map
- [CLAUDE.md](../../../CLAUDE.md) §6 — short pointer
- `.cursor/skills/be-workers-events/SKILL.md` — orchestration checklist

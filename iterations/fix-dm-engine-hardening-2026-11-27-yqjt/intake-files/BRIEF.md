# Brief — Harden the Instagram DM engine: fenced sends, resumable jobs, sweeps that keep up, fair tenants, billing-period quota, verified Meta callbacks

<!-- Source: the design review of feat-instagram-dm-sending-2026-11-23-oxak (v1–v3, 2026-11-27), checked
against 132 lecture checks. Backend only (meepzo-fe follows from the frontend route map). -->

## What changes

No screen changes. The DM engine behaves differently in seven areas, built in this order:

0. **See it.** Each background duty reports its backlog age, with alerts. A canary account proves sends,
   expiry and sweeps stay on time.
1. **Counters.**
   - The month message quota follows the organization's **billing period**, rolling forward from the stored
     period end and never waiting for a Stripe webhook. Free plans get a period anchored at signup.
   - A give-back returns to the period and slot the claim used.
   - Tag counts move to delta rows that are folded every minute.
   - Caches are written through with a version check instead of being cleared on every write.
   - Meta usage is kept in memory per process and written immediately when it crosses 80 % or 95 %.
2. **Fence the send.**
   - The claim is the fence: compose reads before it, and compose's writes plus the last-moment checks
     (opt-out, erasure, automation or broadcast state) happen inside it.
   - Meta's message id is always recorded, never fenced, and is allowed to move `unknown` to `sent`.
   - Duplicates are caught by three nets: at save, at Meta's echo, and before a resend.
   - A separate connection-failure counter.
   - Deploys drain: stop taking tickets, finish the calls that started, put the rest back.
   - Ships as an incompatible settings release.
3. **Resume chained work.**
   - Broadcast audience builds and contact bulk actions keep a resume cursor on their own row.
   - One repair duty per kind re-enqueues stale rows, with unique job ids and deduplication.
4. **Sweeps that keep up.**
   - Due-date queues (`next_check_at`), `SKIP LOCKED` batches, one round per duty.
   - The 7-day wait expiry judged by Meta's event time and also checked on read, through one `endRun()`.
   - Sweeps get a capped share of Meta usage.
5. **Fairness.**
   - A ticket is admitted before it is queued: refused tickets park on the lane and are woken by the lane turn.
   - Strict priority classes for database slots, round-robin by organization inside each class.
   - Retry backoff with jitter, capped by Meta's 24 h window.
   - The app-limit stop is scoped to the organization that caused it.
   - Intake ordered per conversation, built **last**.
6. **Meta callbacks.**
   - Deauthorize and data-deletion trigger a paced token check, and only tokens Meta confirms invalid are revoked.
   - A person's data-deletion request erases that person's data. Business data is erased when the
     business disconnects.

## Why

The review found 37 issues, 7 of them high. The core is correct, but it breaks under deploys, outages, viral
posts, growth and month-end:

- double opening DMs
- broadcasts stuck in `sending`
- one tenant able to stop every tenant
- refunds landing in the wrong month
- deletion requests that never match
- expiry and sweeps that fall behind at scale

The plan itself was attacked; v3 holds the corrected version.

## Affected screens, entities and routes

- Screens: none (backend only; meepzo-fe sees a changed `resets_on` on the month meter)
- Entities: `instagram_messages` and their send attempts, `message_month_counts`, `instagram_send_lanes`,
  `sending_states`, `broadcasts`, `broadcast_recipients`, contact bulk actions, `contact_tag_counts`,
  `automation_runs`, the open-run keys, `channel_connections`, `channel_connection_usages`, `channel_accounts`
  (per-account `next_check_at`), subscriptions (period fields)
- Routes: the month meter read (its `resets_on` becomes the billing-period end); Meta's deauthorize and
  data-deletion callbacks (same contract, new behaviour). No route is added or removed.

## Rules

- **Layers first.** Each fix lives in the lowest correct layer:
  - L1 shared infrastructure (`src/infrastructure/**`, every domain)
  - L2 channel core (`src/domains/app` channel ports, every channel)
  - L3 the Instagram adapter (only Meta-specific detail)

  Adopt or improve the existing util in the same PR before creating one. In particular:
  - `repair-duty.util.ts` for the 7-day expiry and the missed-comment sweep
  - `retry-with-backoff.util.ts` for jitter
  - `redis-lock.util.ts` / `redis-semaphore.util.ts`
  - `worker-database-slot-limiter.ts`
  - `provider-pause.util.ts`
  - `circuit-breaker.ts`
  - `redis-tombstone-cache.util.ts`

  New L1 helpers only: the leased claim, the due-date queue, the delta counter. The full map is in the layer map
  delivered with this brief.
- Postgres stays the only source of truth, and Redis holds nothing Postgres lacks (P32).
- The owning row is the outbox, and a sweep re-enqueues it (`queue-and-worker-rules.md`). No new outbox table.
- A rare duplicate DM is **detected and alerted, not prevented**: `duplicate_delivery_total{net}`, flagged on
  the conversation, alert above 0.1 % of an hour's sends.
- Monthly quota = the billing period. A mid-period anchor change carries `used` over. A period
  never depends on webhook arrival.
- Revoke a Meta connection only after Meta confirms its token is invalid.
- Every duty resolves the organization first and drops work for a deleted, suspended or erased one.
- The fence ships as an incompatible settings release. A rollback across it pauses sending, and the runbook says so.
- Build order 0 → 6. Per-conversation intake comes only after the step 1 delta counters.

## Acceptance criteria

- [ ] A send whose lease expired never starts a Meta call, and a delivered DM's id is always recorded.
- [ ] Each step ships behind its own env flag (static safe default) and can be turned off without a redeploy of code.
- [ ] On release, every organization's current-month `used` appears in its current billing period (O3).
- [ ] A processed webhook event keeps its masked payload for 72 h and can be replayed in that window (O2).
- [ ] The three chaos tests (deploy mid-send, Postgres failover, Redis loss) pass.
- [ ] A duplicate delivery is counted and flagged by each of the three nets (tested per net).
- [ ] A deploy during sends leaves no `unknown` for calls that never started.
- [ ] A lost broadcast audience job or bulk-action piece resumes within 2 minutes from its cursor.
- [ ] The 7-day expiry and the missed-comment sweep keep up with 10k accounts in a k6 load test, with backlog-age gauges under the O9 thresholds.
- [ ] A give-back after the period boundary returns to the claim's period.
- [ ] Quota periods roll over on time with a delayed Stripe webhook.
- [ ] Two accounts of one organization hitting Meta's app limit stop only that organization.
- [ ] A refused fast ticket no longer polls (no 500 ms loop), and retries back off with jitter within the 24 h window.
- [ ] A Meta callback revokes only connections whose token Meta reports invalid; an ex-employee's removal revokes nothing that still works.
- [ ] Each of the 37 review findings is mapped to a ledger row or recorded as out of scope with a reason.
- [ ] Every fix sits in its layer: the L1 helpers carry no Instagram import (a global test), and L2 reaches
      Instagram only through the channel ports.
- [ ] The 7-day expiry, the missed-comment sweep, gate 1 and the rebuild lock use the existing shared utils; no duplicate helper is left side by side.

## Owner decisions (2026-11-27, before planning)

| # | Question | Decision |
|---|---|---|
| O1 | Owner of this iteration | Keep "Claude" (as git config wrote it) |
| O2 | #37 replay of webhook payloads | Keep the **masked** payload (the existing payload-masking util) for **72 h**, then drop it; add a note to the data-lifecycle doc |
| O3 | Quota cutover | On release, each organization's **current calendar-month `used` carries into its current billing period**; from the next period it counts purely by billing period |
| O4 | Rollout | **One env flag per step**: a static safe default (off), on in `.env.example` and tests; turned on in production after its gauges look right. The fence is an incompatible settings release with a written rollback runbook |
| O5 | "Sent twice" on a conversation | **Backend metric + alert only**: no route or frontend change |
| O6 | The frozen iteration's open owner questions #8, #15, #20 | **Absorbed here**: answered with findings 29, the fairness step and 23; marked "moved to fix-dm-engine-hardening"; the frozen iteration's files stay untouched |
| O7 | Unverified facts | **Verify what we can during planning** (EXPLAIN on the seeded local stack, Meta's docs); the rest become AMBER decisions with a safe default |
| O8 | Load and chaos proof | **k6 with 10k accounts** (still above the 5,000-account sweep cap) + **3 chaos tests**: a deploy mid-send, a Postgres failover, Redis loss |
| O9 | Step 0 alert thresholds | **Tiered per duty**: sends and intake warn at 2 min, page at 5 min · repairs and sweeps warn at 10 min, page at 30 min · expiry and clean-ups warn at 1 h, page at 6 h |
| O10 | Branch | Stay on `feat/instagram-automation` (not `fix/dm-engine-hardening`); nothing committed or pushed until the owner confirms |

## Planning must settle

1. **Quota cutover** (O3 decided the rule): the mechanics. A trial converting to paid resets Stripe's anchor
   (Stripe default). An upgrade doesn't: it uses `proration_behavior: 'create_prorations'` with no anchor change
   (`stripe.client.ts:591`).
2. **Rollout** (O4): the flag names, one per step.
3. **Data changes:** every new column and table (attempt facts, echo fingerprint store, `period_id`, resume
   cursors, `next_check_at`, delta counters), each with RLS, partitioning and retention.
4. **Tests** (O8):
   - Chaos: deploy drain, Postgres failover, Redis loss.
   - k6: 10k accounts.
   - Global tests: the layer imports, every enqueue site backed by a row and a sweep.
   - One test per duplicate net.
5. **Step 0 numbers:** the metric names; the thresholds are decided (O9).
6. **Overlap with the frozen iteration's open owner questions** (`pending-and-deferred.md` § 2). In particular:
   - #8, the lane wake, ↔ finding 29
   - #15, `idleTurnSeconds`
   - #20, the webhook store's 8 connections, ↔ finding 23

   Answer each once, not two ways (O6: absorbed here).
7. **Unverified facts** (O7: verify what we can, the rest AMBER):
   - Meta's deauthorize payload id
   - whether `X-App-Usage` arrives on system-user calls
   - the echo fields for buttons and templates
   - whether Meta offers a DM idempotency key
   - the host's kill grace period on deploy (no config for it in the repo)
   - query plans and autovacuum for the hot tables (EXPLAIN on the seeded local stack)
8. **Frontend contract:** `resets_on` becomes the billing-period end; feed it into `frontend-route-map.md`.
   The "sent twice" flag is not exposed (O5).

## Out of scope

- meepzo-fe screens (its own iteration later).
- Preventing every duplicate: Meta has no idempotency key for DMs (unverified).
- Global (cross-process) fair queueing in Redis.
- The deferred items of the frozen iteration (`plans/pending-and-deferred.md` § 1) unless a finding requires them.
- Referral program, malware scan, the later-features list.

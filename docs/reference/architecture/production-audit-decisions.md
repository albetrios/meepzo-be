# Production-readiness audit — decisions & policies

This document records the **decisions** taken during the multi-round production-readiness audit
(security → operations → business-logic/concurrency → performance/data-integrity), so the rationale
behind each "we did / deliberately did not do X" is discoverable rather than living only in PR
history. Its first section once specified the **seat-entitlement policy**; that policy is retired
(change-flowdm-no-limits — plans carry no seats) and the section now records why.

> Scope note: the security and concurrency fixes themselves are documented inline in the code
> (`sec-new-*`, `audit-*`, `reaudit-*` comment tags) and in the relevant domain docs. This file
> captures the **cross-cutting product/engineering decisions** and the entitlement model.

---

## 1. Seat-entitlement policy (billing × tenancy) — retired

**Retired by change-flowdm-no-limits (R4, decision D15).** A plan is a flat price and a team has any
number of members, so nothing reads a seat ceiling, refuses a member add for seats or bills per seat:

- **No seat ceiling.** `SubscriptionService.reserveSeatCeilingForMemberAdd`, the entitlement module's
  delegate of the same name, `requiresFreeSeatCeiling`, `PlanRepository.findFreePlanSeatCeiling`,
  `SubscriptionRepository.findActiveSeatStateByOrganizationForUpdate` and tenancy's
  `assertSeatAvailableForMemberAdd` (with its `MEMBERSHIP_SEAT` advisory lock) are gone; the
  `409 seat_limit_reached` refusal and its `limit` / `used` error fields left with them (EN6, MB1).
- **No downgrade suspension.** The over-cap downgrade auto-suspend (F2) had already been retired by
  feat-instagram-dm-sending BL9; a plan change suspends nobody.
- **No seat sync.** The Stripe quantity is the constant `STRIPE_SUBSCRIPTION_QUANTITY` (1) on create
  and on a scheduled move down's next phase; the seat-sync queue, its worker, the hourly reconcile and
  the `updateSubscriptionQuantity` port method are gone (SB2, SB3). The Stripe webhook no longer
  copies the item quantity into `subscriptions.seats` (SW2).
- **No seat counters.** Subscription answers carry no `seats_total` / `seats_used`, and
  `GET /billing/entitlements` has no `limits.seats` (SB4, EN7).

The stored columns `plans.included_seats` and `subscriptions.seats` (and their checks) stay until the
second release drops them (D12, expand / contract); no code reads or writes them. The F4 dunning
grace is unaffected: it still decides the plan state (`resolvePlanAccess`).

---

## 2. `updated_at` auto-update triggers — deliberately NOT added

The data-integrity sweep flagged that no table has a DB-level `BEFORE UPDATE` trigger to maintain
`updated_at` (the project's SQL skill mentions one). **Decision: do not add triggers.**

- Every mutable table's `updated_at` is **already maintained by the repository layer** on every write.
  The only uncovered case is *raw, non-ORM* writes (seeds, manual admin SQL) — rare and controlled.
- A `BEFORE UPDATE` trigger on ~17 tables adds a trigger firing on every `UPDATE` plus 17 DB objects to
  maintain — real overhead for a near-theoretical gap.
- **If belt-and-suspenders is ever wanted** at zero DB cost, use Drizzle's column-level
  `.$onUpdate(() => new Date())` (ORM-layer enforcement, no migration, no per-row trigger) rather than
  DB triggers.

---

## 3. Operational resilience polish

Shipped (see the `ops-polish` PR):

- **`forceCloseConnections: 'idle'`** on the Fastify server — idle keep-alive sockets close immediately
  on shutdown so a rolling deploy drains gracefully instead of hanging on idle connections.
- **Explicit S3 request/connection timeouts** — `S3_REQUEST_TIMEOUT_MS` (15s) and
  `S3_CONNECTION_TIMEOUT_MS` (5s) bound each S3 attempt; previously only `maxAttempts` was set, so a
  stalled endpoint could hang on Node's unbounded default.
- **Bounded transient-read retry** — `runReadWithTransientRetry`
  (`src/shared/utils/infrastructure/postgres-error.util.ts`) retries **only** SQLSTATE class-08 /
  admin-shutdown / socket-reset errors, never query-logic errors, and never inside a transaction. Applied
  to the two auth pre-handler cache-miss reads so a transient managed-Postgres connection drop does not
  spuriously `401` an authenticated request. Available for opt-in use on other standalone autocommit
  reads.

Deliberately **not** changed:

- **`REDIS_BULLMQ_URL` is not yet a hard production requirement.** Making it mandatory would fail boot on
  the current shared-Redis deployment; the shared-host warning already exists. Promote it to a hard
  requirement once a dedicated BullMQ Redis instance is provisioned.

---

## 4. Scale milestones (tracked, not yet built)

These are acceptable today and become worth doing at volume — they are **not** premature now because
retention is index-driven (`DELETE … WHERE created_at < cutoff` is supported by existing indexes).

- **Partition the high-volume append tables** — `audit.logs`, `notify.notifications`,
  `notify.webhook_delivery_attempts` — by `created_at` (RANGE) once a table approaches tens of millions
  of rows, so retention becomes `DROP PARTITION` instead of a bloat-and-vacuum `DELETE`. The `audit.logs`
  migration path is already documented in `src/domains/audit/audit.schema.ts` (needs a composite
  `(id, created_at)` PK). Suggested trigger: sustained > ~10M rows or retention `DELETE` latency/vacuum
  pressure showing up in DB metrics.
- **GIN indexes on `jsonb` columns** (`webhook_delivery_attempts.payload`, `notifications.data`,
  `audit.logs.metadata`, `uploads.metadata`) — add only **if** a query ever filters *inside* those blobs
  (`@>` / `?`). They are write-and-read-whole-row today, so no index is needed.

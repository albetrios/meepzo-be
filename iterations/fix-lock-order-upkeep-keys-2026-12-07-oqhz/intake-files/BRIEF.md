# Brief — the partition upkeep never waits while it holds a lock, and the event-key inserts take one order

## What changes

No screen changes. Two backend lock orders change:

1. **The partition upkeep (case 2, with case 3 folded in) — all locks up front, all-or-nothing (option 2D).** Each
   upkeep call first takes **every** lock its makes and drops will need — the parent, the parts it will drop, the
   DEFAULT part for a make, and the tables the parent's foreign keys point at (`tenancy.organizations`,
   `app.channel_accounts`, …) in the mode each step needs — in **one** statement, under a lock timeout **below the
   server's `deadlock_timeout`** (0.3 s with the default 1 s). On a timeout it holds nothing, counts a lock timeout
   (`lock_timeouts`; the part waits for the next round) and makes or drops nothing more in that call. Once it holds
   them, its makes and drops never wait again.
2. **The event-key inserts (case 4).** `insertNewKeys` inserts the keys sorted, so every caller (the webhook store,
   the missed-comment look, the past-comment read) inserts in one global order, with `SCALED_SWEEPS_ENABLED` on or
   off.

## Why

Measured on PostgreSQL 17.10: `DETACH PARTITION` takes the parent `ACCESS EXCLUSIVE` and the referenced table
`SHARE ROW EXCLUSIVE`; dropping the detached part (or its foreign key) takes the referenced table `ACCESS EXCLUSIVE`;
`CREATE TABLE … PARTITION OF` takes the parent `ACCESS EXCLUSIVE` and the referenced table `SHARE ROW EXCLUSIVE`. The
upkeep therefore locks parent → referenced and waits up to 2 s while holding the parent. Tenant units take the two
in **both** orders (an earlier RLS read of `tenancy.organizations`, then an insert: referenced → parent; a first
statement that inserts: parent → referenced, the FK check coming after) — measured with two sessions: today's order
deadlocks with the first shape, and the reversed order (option 2A) deadlocks with the second, killing the request. So
no fixed order fixes it; the upkeep must never wait while it holds something. Today: a deadlock (`40P01`), a killed
request (retry, then `503`) or a failed drop, and up to 2 s of app-wide queueing behind the upkeep's request. Separately, `insertNewKeys` is one multi-row
`INSERT … ON CONFLICT DO NOTHING` in delivery order; only `lockEventKeys` sorts, and only with
`SCALED_SWEEPS_ENABLED=true` (default `false`), so two units with the same keys in opposite order deadlock on the
unique index. Found by the lock-order audit after fix-store-lock-order-2026-12-07-kqxa (its P-D4 follow-up).

## Affected screens, entities and routes

- Screens: none
- Entities: every time-split table the upkeep manages (its function, not the tables' columns);
  `app.instagram_webhook_event_keys` (insert order only)
- Routes: none (route 61, the Instagram webhook, keeps its answers)

## Rules

- The upkeep never waits while it holds a lock: one up-front statement takes all its locks or none; it waits at most
  the lock timeout (below `deadlock_timeout`), then gives up and counts a lock timeout. It can never be part of a
  deadlock, so it can never kill a request.
- Event keys are inserted in one sorted order by every caller.
- No change to what is made or dropped, when, or the report's shape (`created_parts`, `dropped_parts`,
  `lock_timeouts`, `failed_drops`, `held_parts`, `remaining_parts`); `automation_runs`' open-run hold stays.
- Sorting changes no result: `insertNewKeys` returns the set of new keys as before.
- The retry + `503` of fix-webhook-deadlock-answer stay as the safety net.

## Acceptance criteria

- [ ] AC-1 — the upkeep's drop and make, run against a concurrent tenant unit in both lock orders (an earlier
      `tenancy.organizations` read then an insert; an insert first): no `40P01` in either session — red today (the
      first shape), green with the fix; the upkeep either finishes or reports a lock timeout.
- [ ] AC-1b — with no concurrent unit the upkeep makes and drops exactly as today, and behind a short unit it waits,
      then finishes.
- [ ] AC-2 — two store units with the same two keys in opposite order, `SCALED_SWEEPS_ENABLED` off: both `200`, each
      key stored once, no lock retry — red today, green with the fix.
- [ ] AC-3 — the upkeep's existing tests (make, drop, the open-run hold, the part limit, lock timeouts) and the
      webhook store's tests stay green.
- [ ] AC-4 — step 8: the bug tests on the frozen version, and an upkeep run against the running stack while webhook
      deliveries replay: no `40P01`, no `entry_store_lock_retry`.
- [ ] AC-5 — `pnpm lint`, `pnpm typecheck` and `pnpm test:global` pass; the migration passes the migration lint.

## Out of scope

- Removing foreign keys from time-split tables (option 2C).
- Go-live's `FOR UPDATE` (case 5 — blocking only, a separate task), the past-comment read's stamp and
  `saveReadComments`' TSDoc (separate tasks).
- Turning `SCALED_SWEEPS_ENABLED` on anywhere.
- The frontend.

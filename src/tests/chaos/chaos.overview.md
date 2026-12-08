`src/tests/chaos/`

# Chaos / fault-injection tests

## Purpose

Toxiproxy-driven fault-injection tests. Each test introduces a controlled failure (Postgres latency, Redis disconnect, packet loss) and asserts that the platform's resilience primitives — circuit breakers, retries, idempotency, transactional outbox — behave correctly under stress.

Vitest config: [tooling/vitest/chaos.config.ts](tooling/vitest/chaos.config.ts).

What this suite covers:

- Postgres latency injection → query timeouts, statement-timeout pathing, pool waiter alerts.
- Redis disconnect → BullMQ stall + recovery, permission cache fallback, idempotency middleware behavior.
- Outbound HTTP failures → per-subscriber webhook circuit-breaker isolation (`webhook-delivery`); the full open → half-open → close state machine is unit-tested in `src/tests/unit/infrastructure/resilience/`.
- Transactional-outbox lifecycle end to end: enqueue failure during a Redis outage (`redis-queue-enqueue`) AND recovery — the stranded `mail_outbox` row is re-enqueued by a sweeper pass once Redis heals (`mail-outbox-sweeper-recovery`).
- Retry-ladder exhaustion → the job dead-letters onto `<queue>-dlq` with original job accounting even while Postgres is still down (`webhook-delivery-dlq-exhaustion`).
- Combined-failure scenarios (Postgres slow + Redis down simultaneously) → every response stays a structured JSON envelope and the same process recovers to 200 once the faults lift (`combined-postgres-redis-degradation`).
- The DM send engine's three chaos tests (fix-dm-engine-hardening D13, AC-5), each with `SEND_FENCE_ENABLED`, `FAIR_SENDING_ENABLED` and `BILLING_PERIOD_COUNTERS_ENABLED` on and Meta faked by nock:
  - **Deploy mid-send** (`instagram-send-deploy-drain`) — the real `instagram-send-slow` BullMQ worker is shut down as `src/worker.ts` does on SIGTERM (`startShutdownBudget()` + `drainWorkerHandles()`) with a call in flight, a committed claim before its call, a compose before its claim, a ticket arriving at the closing worker and a call outliving the budget; then the pools close (the Postgres listener disabled). Asserts no `unknown` for a call that never began, the started calls recorded or repaired (the outlived one by the repair + Meta's echo), every DM sent exactly once and counted once.
  - **Postgres failover mid-send** (`instagram-send-postgres-failover`) — Postgres cut between Meta's answer and the saves: a short failover is waited out (Meta's id commit and the save share the 1, 2, 4, 8 s ladder), a long one ends `unknown` and Meta's held echo records the id; no second send, and no Meta circuit class (`meta`, `meta_send`, `meta_token`) opens on Postgres errors (D59).
  - **Redis loss mid-send** (`instagram-send-redis-loss`) — Redis cut after gate 1 took a DM's place: the send goes on, gate 1 fails open and Postgres's gate 2 holds the hour limit; Redis then comes back empty and the worker's "Redis lost" watch rebuilds gate 1's semaphore from Postgres (D58).

What it does **not** cover: HTTP behavior under happy path (integration suite), latency / SLO measurement (load suite).

## Test types

- **Per-resource chaos** — one Toxiproxy listener per resource, multiple toxic injections per test.
- **Cross-resource chaos** — combined faults that exercise the platform end-to-end.

## How to run

```bash
pnpm chaos:up && pnpm chaos:provision   # start Toxiproxy + register listeners
pnpm test:chaos                          # run the suite
pnpm chaos:down                          # tear down
```

## Fixtures and helpers

- `chaos.constants.ts` — toxic profile names + thresholds.
- `bootstrap-env.ts` — hard-forces `NODE_ENV=development` (so a developer's `.env.local` cannot leak through) and overrides DATABASE_URL / REDIS_URL to point at the Toxiproxy listeners.
- `provision-proxies.ts` — registers the listener configurations on every chaos run.
- `helpers/instagram-send-chaos.ts` — the sending chaos tests' fixtures (account, lanes, a waiting DM), the slow lane's test rules over the real Meta client, the counting Meta fake (a duplicate DM shows as a second call), the echo, the month count and the "wait until it answers" probes. The send core itself comes from the domain's `buildLaneHarness` (its `coreDependencies` swap in gate 1 on Redis, the BullMQ producers or a timed save wait).

## Dependencies

- **Toxiproxy sidecar** (`docker compose --profile chaos up`).
- **Postgres + Redis** behind Toxiproxy (the proxies mediate every connection).

## Failure modes

- **Toxic injected but the test never observes the expected behavior** → likely the platform connected to the real port instead of the listener; check `bootstrap-env.ts` overrides.
- **Stuck job after chaos run** → BullMQ retains the failed job; clean with `pnpm chaos:cleanup` (when present) or restart Redis.

## Related docs

- [docs/reference/reliability/chaos-testing.md](docs/reference/reliability/chaos-testing.md)

# Chaos testing (fault injection)

meepzo-be validates graceful degradation paths (permission-cache misses, mail enqueue swallowing,
Stripe circuit breaker local snapshots, readiness probes, BullMQ webhook retries, idempotency
replay) against **live Postgres + Redis**, with failures injected by
[Shopify Toxiproxy](https://github.com/Shopify/toxiproxy).

## When to run locally

1. Start infra and the proxy:
   - `docker compose up -d postgres redis`
   - `pnpm chaos:up` (or `docker compose --profile chaos up -d toxiproxy`)
2. Point the **API process** at proxied ports (**not** the defaults in `.env` unless you override):
   - `DATABASE_URL=postgresql://meepzo:meepzo@127.0.0.1:25432/meepzo`
   - `DATABASE_MAINTENANCE_URL` on the same `127.0.0.1:25432` listener (the suite reroutes it
     itself, keeping its login)
   - `REDIS_URL=redis://127.0.0.1:26379`
   - `TOXIPROXY_URL=http://127.0.0.1:8474` (administration API for scripts)
3. Register listeners (idempotent):
   - `pnpm chaos:provision`
4. Run the focused suite — it creates and migrates the harness's own `<project>_test` over the
   direct connection first, and takes the same database lock as `pnpm test`:
   - `pnpm test:chaos`

On profile `chaos`, `docker-compose.yml` **builds** the Toxiproxy image locally from the official
release binary ([`tooling/chaos/toxiproxy.Dockerfile`](../../../tooling/chaos/toxiproxy.Dockerfile),
version pinned to match CI) and publishes ports `8474` (admin API), `25432` (Postgres proxy),
`26379` (Redis proxy). We build rather than pull `ghcr.io/shopify/toxiproxy` because that image's
blob CDN (`pkg-containers.githubusercontent.com`) is unreachable from some restricted dev networks
(HTTP 403), while `github.com` release assets are reachable. CI uses the `ghcr.io` image directly
via a GitHub Actions service container (see below), so this local build affects `pnpm chaos:up` only.

> **First-run prerequisites.** The Docker daemon must be running (`docker info`) before `pnpm chaos:up`.
> `pnpm test:chaos` is self-contained: its `bootstrap-env.ts` hard-forces `NODE_ENV=development` and points
> `DATABASE_URL` / `REDIS_URL` at the proxied ports itself, so the manual overrides in step 2 are only
> needed when you run the **API process** by hand against the proxies (not for the test suite). The chaos
> bootstrap forces `NODE_ENV=development`, hard-disables captcha (`CAPTCHA_PROVIDER=disabled`, as the main
> suite's `src/tests/setup.ts` does), forces its own Redis key prefix (`<product>:test:`, so chaos jobs and
> `cleanupTestRedis` never touch a running `pnpm dev`'s keys), imports the shared
> `src/tests/helpers/harness-provider-env.ts` (fake provider keys, no telemetry, no network beyond
> loopback — the main suite loads the same module) and sets the test-affordance flags —
> `TEST_MODE=true`, the single gate for `cleanupDatabase`/`cleanupTestRedis` — so the suite behaves the same
> locally and in CI. nock never sees a loopback socket (the pinned `@mswjs/interceptors` patch in
> `pnpm-workspace.yaml`), so an outage Toxiproxy injects reaches the Postgres and Redis clients exactly as a
> real one would — `harness-network-isolation.unit.test.ts` fails if a nock bump brings the interception back.

## Continuous integration

The weekly [`scheduled-chaos.yml`](../../../.github/workflows/scheduled-chaos.yml) run (Sundays 03:00 UTC, and on demand) calls [`reusable-chaos-toxiproxy.yml`](../../../.github/workflows/reusable-chaos-toxiproxy.yml) against the current `main` — whichever ref dispatches it:

- Executes `pnpm chaos:provision`, then `pnpm db:migrate` and `pnpm db:seed` (the reference rows, as a deploy does) against the proxied `DATABASE_URL`, then `pnpm test:chaos`. Without the seed, a fresh database has no permission catalog, and every test that creates an organization gets a 500 on the `role_permissions` foreign key.
- The CI Postgres is plaintext while the schema default is TLS on, so the shared `test-env` action exports `DATABASE_SSL_ENABLED=false`. Without it every test dies in setup within milliseconds (`Client network socket disconnected before secure TLS connection was established`), which kept this suite red on every run from its first one.
- The harness always connects with the Compose credentials — user, password and database all the project's database name (`src/tests/chaos/bootstrap-env.ts` overrides `DATABASE_URL`) — so the job's Postgres service creates that role as well. With the image's usual `postgres:postgres` instead, every test failed in setup on `password authentication failed for user "<database name>"`: the next failure after TLS, which showed up on the first run that got past TLS.
- A red run opens (or comments on) a `ci-failure` issue titled *Weekly chaos suite failing*; the next green run closes it.

Upstream addresses inside the proxy container default to `postgres:5432` and `redis:6379`; override
through `CHAOS_TOXIPROXY_POSTGRES_UPSTREAM` / `CHAOS_TOXIPROXY_REDIS_UPSTREAM` only when your Docker
network differs.

## Adding a new chaos scenario

1. Create `src/tests/chaos/<scenario>.chaos.test.ts` so Vitest only picks chaos files from the
   dedicated config (`tooling/vitest/chaos.config.ts`).
2. Prefer **`withTemporaryListeningProxyToxinForChaosAssertion`** helpers in
   [`src/tests/chaos/helpers/toxiproxy.client.ts`](../../../src/tests/chaos/helpers/toxiproxy.client.ts)
   so toxics are cleared between scenarios.
3. Extend [`src/tests/chaos/setup.ts`](../../../src/tests/chaos/setup.ts) hooks only when every
   chaos test needs the behavior (global database cleanup + `/reset` already run there).
4. Avoid importing production modules before `bootstrap-env` finishes — Vitest runs
   `bootstrap-env.ts` ahead of every chaos file to pin proxy URLs.

```mermaid
flowchart LR
  Vitest[Vitest chaos_suite]
  Api[Fastify_via_buildApp]
  ToxicAdmin[Toxiproxy_admin_8474]
  PgListen[Listener_25432_to_postgres]
  RedisListen[Listener_26379_to_redis]
  Pg[(Postgres_container)]
  Redis[(Redis_container)]

  Vitest --> ToxicAdmin
  Vitest --> Api
  Api --> PgListen --> Pg
  Api --> RedisListen --> Redis
```

## DM send engine scenarios (fix-dm-engine-hardening D13, AC-5)

Three files prove the send engine's fence under faults. Each turns on `SEND_FENCE_ENABLED`,
`FAIR_SENDING_ENABLED` and `BILLING_PERIOD_COUNTERS_ENABLED` on the parsed `env` (the chaos
bootstrap leaves them to the env file) and restores them after; Meta is always nock, never a real
host. Shared fixtures live in
[`src/tests/chaos/helpers/instagram-send-chaos.ts`](../../../src/tests/chaos/helpers/instagram-send-chaos.ts);
the real send core comes from the domain's `buildLaneHarness`.

| File | Fault | What it proves |
| --- | --- | --- |
| `instagram-send-deploy-drain.chaos.test.ts` | The real slow-lane BullMQ worker shut down as `src/worker.ts` does (`startShutdownBudget()` + `drainWorkerHandles()`, a 4 s budget), then the Postgres listener disabled (the pools close) | A call in flight finishes and is saved; a committed claim whose call had not begun, a compose and a late ticket stay `waiting` (no `unknown`, AC-7); a call that outlives the budget is settled `unknown` by the repair and proved `sent` by Meta's echo; the next deploy sends the rest — each DM once, counted once |
| `instagram-send-postgres-failover.chaos.test.ts` | Postgres cut from inside the faked Meta call (after Meta got it, before its answer is saved) | A failover inside the 1, 2, 4, 8 s ladder: Meta's id is recorded on the attempt and the message, no second send, no Meta circuit class opens (D59). A longer one: `sending` → `unknown` at the lease's end, the held echo records the id (net 2), nothing resent |
| `instagram-send-redis-loss.chaos.test.ts` | Redis cut after gate 1 took a DM's place, then Redis back empty | The DM goes; with Redis away gate 1 fails open and Postgres's gate 2 holds the hour limit; the "Redis lost" watch (`runWorkerRedisWatchTick`) rebuilds gate 1's semaphore from Postgres's minute counts (D58) |

`instagram-send-deploy-drain` obliterates the `instagram-send-slow` queue under the harness's own
`<product>:test:` prefix before and after it runs; `instagram-send-redis-loss` empties the cache
client's test namespace with `cleanupTestRedis()` (BullMQ keys stay) to stand for a replaced Redis.

## Log signals to watch

| Area                    | Log message (Pino)                                   |
| ----------------------- | ---------------------------------------------------- |
| Permission cache        | `permission-cache.get.failed`                        |
| Mail enqueue            | `mail.enqueue.failed`                                |
| Idempotency cache       | `idempotency.cache.*.failed`                         |
| Idempotency cardinality | `idempotency.cache.cardinality.high` / `.critical`   |
| Circuit breaker Redis   | `circuit-breaker.redis.(get\|set).failed`            |
| Webhook delivery worker | `webhook.delivery.completed` / BullMQ retry counters |
| Send engine drain       | `worker.shutdown.started_work`, `app.instagram_send.drained_before_call`, `app.instagram_send.ticket_drained` |
| Send engine saves       | `app.instagram_send.step_failed` (`what: meta id`), `app.instagram_send.result_save_failed` |
| Gate 1 / Redis lost     | `app.instagram_send.gate_one_failed`, `worker.redis_watch.rebuilt`, `app.instagram_watch.gate_one_rebuilt` |

## Commands summary

| Command                | Purpose                                                            |
| ---------------------- | ------------------------------------------------------------------ |
| `pnpm chaos:up`        | Builds (first run) + starts the Toxiproxy container (profile `chaos`). |
| `pnpm chaos:down`      | Stops Toxiproxy (`docker compose --profile chaos stop toxiproxy`). |
| `pnpm chaos:provision` | Registers listener proxies via the administration API.             |
| `pnpm test:chaos`      | Executes `tooling/vitest/chaos.config.ts`.                         |

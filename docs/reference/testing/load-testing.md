# Load testing

Load tests use [k6](https://k6.io/) and Autocannon. Keep this doc in sync with [src/tests/load/k6/README.md](../../../src/tests/load/k6/README.md).

**Test layout:** Vitest suites (unit, integration, e2e, security, performance) and k6 load assets live under `src/tests/`; domain route tests live under `src/domains/*/__tests__/`. k6 scenarios are in `src/tests/load/k6/` (not Vitest — run via `pnpm load:*`).

---

## Flow overview

```mermaid
flowchart TB
  subgraph prereq [Prerequisites]
    Server[Server + Postgres + Redis]
    k6_install[k6 installed]
  end

  subgraph quick [Quick commands]
    Health[pnpm load:health]
    Bench[pnpm test:bench]
  end

  subgraph full [Scoped stress checks]
    Stress[pnpm load:stress]
    StressAPI[pnpm load:stress:api]
  end

  prereq --> quick
  prereq --> full
  full --> Scenarios[Scenarios: health, auth, daily-ops, billing, webhooks, admin]
```

Prerequisites → Quick (health, bench) vs Scoped stress checks (stress, stress:api) → Scenarios.

---

## Route coverage and test intent

Count distinct **method + route template** pairs actually requested, and compare API pairs with the current [route catalogue](../../routes.txt). Scenario files and optional branches are potential coverage; they are not executed coverage. `api-stress.js` exercises five reads, `rls-concurrency-beyond-pool.js` exercises one of those membership reads, and `session-refresh-journey.js` adds login, refresh, and logout. Increasing VUs does not increase route coverage or the number of identities.

`k6 run src/tests/load/k6/scenarios/instagram-reads.js` (fix-selection-and-debt R3) covers the four Instagram read routes feat-never-silent added or grew — the comment trace, the contact trace, the account diagnostics and the account health — with the same `TEST_TOKEN` / `TEST_ORG_ID`. Setup discovers an Instagram account, one of its comments and one contact through the list routes; a read without an id is skipped and logged, never passed. Defaults 5 clients and 20 journeys (`VUS` / `ITERATIONS`); every read must answer 200 within p95 800 ms / p99 1,500 ms. It needs demo data with a connected Instagram account (`pnpm db:seed:full`); it writes nothing and never calls Instagram.

`pnpm load:read-surface` adds 24 nondestructive GET routes across auth, user, tenancy, billing, and notify. Supply `TEST_TOKEN` scoped to `TEST_ORG_ID`; setup verifies a TEAM tenant and the required permissions. Defaults are 10 concurrent clients and 20 complete journeys (`VUS` / `ITERATIONS`). Every route must execute, return HTTP 200, and pass its basic response-shape checks. This is functional read load, not full business-invariant or production capacity certification. It excludes destructive writes, admin routes, resource details, and live Stripe/S3 calls.

Load scenarios must fail on missing prerequisites and gate semantic checks as well as HTTP/latency metrics. API/RLS stress now require credentials and request counts; membership denial cannot pass as an authorized success. The session journey preserves the current rotated cookies before logout, replays them with valid CSRF, and requires 401 for both refresh and bearer access. Clearing the client cookie or receiving 403/429 does not prove server revocation.

Report separately: executed route coverage, concurrency profile, fixture/identity/tenant counts, status distribution, semantic check results, latency percentiles, and exclusions. An all-green run means no failures in those checks; it does not imply an error-free backend.

## Lifecycle journeys

`auth-security-lifecycle.js` runs in the nightly strict step against the running API on the
seeded credential pool (`VUS=4`, `ITERATIONS=5`: 20 distinct users). Each journey signs in by
email code, revokes sessions under an email-code step-up (strong for a person without 2FA —
feat-instagram-dm-sending AT15), checks the email-code way cannot be removed and the removed
sign-in routes answer 404, enrolls real TOTP MFA, verifies and replays codes, consumes a recovery code with
"trust this device", signs in again without the code on that trusted browser, then removes MFA
under an email-code step-up (the factor is still provisional), so every pool user ends as it
started. Every sign-in and step-up sends a code: on a target with the 60 s send spacing on, each VU
waits it out (`AUTH_EMAIL_CODE_RESEND_COOLDOWN_ENABLED=false` on a local or development target). It requires 100% checks, zero unexpected HTTP failures, zero dropped
iterations and exactly 20 completed journeys.

The account, tenant, upload, passkey, billing-provider and webhook-delivery journeys are
covered by the Vitest lanes (the same assertions, in-process, with the existing factories and
mocks): `src/domains/auth/__tests__/` (email-code, MFA, trusted-device, step-up, CSRF and real P-256
passkey ceremonies via `src/tests/helpers/webauthn-authenticator.helper.ts`),
`membership.integration.test.ts`, `upload.integration.test.ts`, `user-admin.integration.test.ts`,
`notify.test.ts`, `billing-subscription-mutations.integration.test.ts`, and the Stripe contract
tests under `src/tests/contract/`.

## Sweep load proof

`pnpm load:sweeps` (`src/tests/load/k6/run-sweep-load.sh`) proves that the 7-day expiry and the
missed-comment sweep keep up with ten thousand Instagram accounts (fix-dm-engine-hardening D13,
acceptance AC-9), with their backlog age under the D14 thresholds. It is not a request-rate test:
the load is the seeded set and the worker's every-minute repair duties working it. Local only — it
seeds the local dev database and stops exactly the processes it starts.

0. **Refuse a remote stack** before any process starts (`sweep-load/sweep-load-local-guard.ts`):
   every `DATABASE_*_URL` and `REDIS_URL` the processes would use — the process environment over the
   machine-local env file, loaded as they load it — must name this machine, through `pnpm
   setup:local`'s own guard (`environmentConnectionUrlProblems`). With `SKIP_SEED=true` the bulk
   seed's local-only check never runs, so this is what keeps a full worker and API with every flag
   on away from a hosted database or Redis.
1. **Seed** through the bulk seed's contract: `BULK_SWEEP_LOAD_ACCOUNTS` (default 10,000) extra
   connected accounts over `SWEEP_LOAD_ORGANIZATIONS` (default 2,000) bulk organizations, each with
   a watched post, a live comment automation and three contacts whose runs wait for the 7-day
   expiry. Idempotent: a re-run adds nothing, it re-arms the due times — the accounts' checks spread
   over one 30-minute cadence from now, the runs' deadlines from 10 minutes before the seed to 210
   after it (about 136 expiries a minute at ten thousand accounts).
2. **Start** a worker with Meta faked in-process (`sweep-load/meta-graph-fake.preload.ts` answers
   every request to a Meta host — comments as an empty page, the webhook subscription with every
   field, never an auth error — so no request leaves for Meta), an API on `:3002` and the database
   probe (`sweep-load/sweep-load-probe.ts`, `:4992`), all with the seven hardening flags on and in
   their own Redis key namespace (`meepzo:sweep-load:`), so a running `pnpm dev:worker` neither takes
   their jobs nor hands them its own. The scrape token and the fake Meta secret are generated per run.
3. **Run** `scenarios/sweep-load.js` (`DURATION`, default `45m`): one VU polls the worker's
   `repair_duty_seconds_behind` and `repair_duty_backlog` for `repair-missed-comment-sweep` and
   `repair-run-wait-expiry`, the probe (how late the most overdue account, watched post and expired
   run are by the database's clock) and the API's `/livez`.

| Threshold | Tier (D14 warn) |
| --- | --- |
| `sweep_seconds_behind`, `account_check_overdue_seconds`, `post_check_overdue_seconds` max < 600 s | repairs and sweeps, 10 min |
| `accounts_overdue_beyond_cadence` max == 0 — no account a whole cadence late | — |
| The two account checks are judged after a warm-up (`WARM_UP_SECONDS`, default 300, the `phase:steady` samples): accounts outside the sweep load set — the demo rows a re-seed does not re-arm — may start overdue, and clearing that start backlog is not the steady pace | — |
| `sweep_posts_not_checked_in_last_cadence` == 0 at the end — every sweep post read in the last cadence plus 10 min (`GRACE_SECONDS`) | repairs and sweeps, 10 min |
| `expiry_seconds_behind`, `expiry_overdue_seconds` max < 3600 s | expiry and clean-ups, 1 h |

**Time.** The 30-minute cadence is the product's and is not compressed, so a run covers one full
cadence plus its 10-minute grace and the start (45 minutes); the 7-day wait is compressed by the seed, which back-dates the
waits so their deadlines fall inside the run. A watched post's due time moves on only after its
comments were read from the fake, so `post_check_overdue_seconds` measures the sweep end to end
(claim, look task, Meta call, save). The k6 summary lands in `src/tests/load/k6/data/` (gitignored)
with the worker, API and probe logs.

**Result (fix-dm-engine-hardening R21, 2026-11-28, 12,000 connected accounts, 45 min).** The duty
gauges stay far under their tiers (sweep 0 s behind, expiry ≤ 87 s behind) and the expiry ends runs
at about 2.5 times their arrival rate. The watched-post look is the thin margin: its most overdue
post peaked at 592 s against the 600 s warn tier, and at the end 1 of 10,000 posts was 7 s past it —
the 10-minute subscription check (about 49,000 Meta calls in 40 minutes) shares the
`instagram-tasks` queue and its 3 database slots with the looks. Recorded as passed with that
margin and a follow-up to give the subscription check its own queue and slots (D62).

## Nightly CI gate (GitHub Actions)

Workflow: [.github/workflows/scheduled-k6-load-slo.yml](../../../.github/workflows/scheduled-k6-load-slo.yml) (`Scheduled k6 API load & SLO`)

Runs **daily at 02:00 UTC** (`cron`) and **on demand** (`workflow_dispatch`, which tests the ref it is started on). The job starts Postgres and Redis service containers, migrates, runs `pnpm db:seed:full` (the demo user, signed in by email code — the API runs with `TEST_MODE`, which echoes the code; there are no passwords, P84) and `pnpm db:seed:demo-admin` for `ops@example.com` (the super_admin on `GLOBAL_ADMIN_EMAILS` that the admin scenarios sign in as), boots the API with `RATE_LIMIT_MAX=10000`, then runs k6.

The service containers are plaintext and the connection is the superuser, while the schema defaults are production-safe (TLS on, boot-time safety checks enforced). So the shared `test-env` action exports `DATABASE_SSL_ENABLED=false`, and `start-api-server` relaxes the boot-time checks for its ephemeral boot, as the Docker smoke boot does. Without them the run dies before k6 — the seed fails in the TLS handshake — which kept this nightly red on every run from its first one.

| Role                 | Scenarios                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Job outcome                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| **Gate (must pass)** | `health-stress.js`, `api-stress.js`, `login-smoke.js`, `permission-cached.js`, `stripe-webhook-ingest.js`, `idempotency-storm.js`                                                                                                                                                                                                                                                                                                                                                                                        | Workflow **fails** if any k6 threshold fails                         |
| **Informational**    | `auth-onboarding.js`, `passwordless-signup.js`, `daily-ops.js`, `webhooks.js`, `admin.js`; the organization-scoped set (`audit-list.js`, `organization-membership-list.js`, `notification-policy-crud.js`, `billing-subscriptions-rls.js`, `user-data-export.js`, `rls-concurrency-beyond-pool.js`); and the organization writes (`member-role-permission-list.js`, `permission-write.js`, `tenancy-role-write.js`, `organization-settings-write.js`, `organization-api-key-lifecycle.js`); and `fe-full-surface.js`, every call meepzo-fe makes, walked once by each of 20 pool users (the job seeds the pool with `pnpm db:seed:loadtest` and starts the API with `TEST_MODE=true`, so each login presents the code `send-code` echoes; with `SUBSCRIBE=true` each user's new organization subscribes to the cheapest plan with a second seat, so the member steps run — see [Seats for the member steps](#seats-for-the-member-steps)) | `continue-on-error`; failures do not fail the workflow by themselves |
| **Strict (must pass)** | On the seeded pool: `multi-tenant-membership-read.js`, `notification-write.js`, `auth-security-lifecycle.js`; then `tenancy-role-write.js`, `organization-api-key-lifecycle.js`, `notification-policy-crud.js`, `organization-settings-write.js`, `webhooks.js` and `billing.js` as completed-journey gates | Workflow **fails** if any check, completion count or threshold fails |

**SLO-style thresholds (k6):** Scenarios define `http_req_duration` percentiles on tagged requests and `http_req_failed` (see each file under `src/tests/load/k6/scenarios/`). A `{name:<tag>}` threshold only measures requests sent with exactly that `name` tag; on a tag no request carries it has no samples, reports p(95)=0s and always passes, so `k6-coverage.policy.unit.test.ts` fails on any threshold its scenario never tags. The gate enforces:

- **Health stress**: `health/live` p(95)&lt;200ms, p(99)&lt;500ms; `health/ready` p(95)&lt;500ms, p(99)&lt;1000ms; global failure rate &lt;1%.
- **API stress**: Per-route p(95)&lt;500ms for users/me, organizations, notifications, unread-count, and the active-organization memberships (`/tenancy/organization/memberships`); global p(95)&lt;500ms and failure rate &lt;1%.

Artifacts (`k6-*.json` summaries and `server.log`) are uploaded for 14 days. A red scheduled run opens (or comments on) a `ci-failure` issue titled *Nightly k6 load SLO failing*; the next green nightly closes it.

**Writes, paced.** Every organization write route carries a 100-per-minute cap per (organization, actor) that `RATE_LIMIT_RELAXED_CAPS` does not lift, and a k6 run is one actor (the demo user). The write scenarios therefore use the `pacedWrites` profile in `helpers/config.js` (one iteration per second) rather than 10 closed-loop VUs, which measured the rate limiter (429) instead of the route. Writes take their `X-Idempotency-Key` from `idempotencyKey()` in `helpers/idempotency.js`: the API requires 16–255 characters, and a timestamp keeps a key from replaying an earlier run.

**Route coverage.** `pnpm load:coverage` matches every request the scenario files make — method and path — against `docs/routes.txt`; `pnpm load:coverage --nightly` counts only the files this workflow runs. It skips ROLE and TOKEN routes and public infrastructure routes (OAuth, email sign-in, WebAuthn, the Stripe webhook, health). The nightly count is a ratchet: `tooling/ci/load-coverage-budget.json` records it, and `k6-coverage.policy.unit.test.ts` fails when the nightly load-tests fewer routes — raise the budget when a change adds coverage. The nightly workflow references 79 eligible catalog routes; this static inventory does not prove every route passed at runtime. Stripe-backed writes (the nightly subscribes only with no payment provider configured), signed outbound webhook delivery, account deletion, organization leave/ownership transfer and S3 transport writes are covered by the Vitest lanes (see [Lifecycle journeys](#lifecycle-journeys)), not by load.

**Reproduce locally:** `pnpm compose:up`, `pnpm db:seed:full` (create, migrate, the database logins, the full seed), `pnpm dev:loadtest`, then `pnpm tool:load-test-credentials`, export `TEST_TOKEN` / `TEST_ORG_ID`, and run `pnpm load:stress` and `pnpm load:stress:api` (same thresholds as CI).

### Seats for the member steps

A new organization has no subscription, so it gets the Free plan's single seat, and its owner fills it: `fe-full-surface.js` cannot invite anyone (`409 seat_limit_reached`). The Free plan stays at one seat (see `production-audit-decisions.md`), so the scenario takes the seat the way a customer organization does — it subscribes. `SUBSCRIBE=true` (set by the nightly workflow) adds step 42, `POST /billing/subscriptions` to the cheapest plan with a second seat. The job sets no `STRIPE_SECRET_KEY`, and with no payment provider configured the API records the subscription itself (`TRIALING`, no Stripe call), so the plan's seats apply at once and steps 44-46 (invite, change the member's role, remove the member) are required. Deleting the organization at teardown cancels the subscription. Against an API with Stripe configured the same call creates a sandbox subscription that waits for payment (`INCOMPLETE`) and keeps the Free ceiling, so the flag is off by default; without it the summary says why steps 44-46 did not run.

---

## Scoped load coverage

To gain confidence in the **whole system** (not just health endpoints), run both infrastructure stress and API stress:

1. **Health + infra stress** (no auth): `pnpm load:stress`
   - Hits `GET /livez` and `GET /readyz` with up to 100 VUs.

2. **API stress** (authenticated): set credentials, then run `pnpm load:stress:api`
   - Get credentials: `pnpm tool:load-test-credentials` (server up, `pnpm db:seed:full` done).
   - Export and run:

     ```bash
     export TEST_TOKEN="<paste from script>"
     export TEST_ORG_ID="<paste from script>"
     pnpm load:stress:api
     ```

   - Hits: `GET /api/v1/users/me`, `GET /api/v1/users/me/organizations`, `GET /api/v1/notify/notifications`, `GET /api/v1/notify/notifications/unread-count`, `GET /api/v1/tenancy/organization/memberships` with up to 100 VUs. The active organization rides the token's `org` claim, so `TEST_ORG_ID` scopes the token (via `switchToOrganization`) rather than appearing in the path.

3. **Optional — auth flow**: `pnpm load:auth`
   - Stresses login + profile + list organizations (ramping load profile; see thresholds in `src/tests/load/k6/scenarios/auth-onboarding.js`).

Passing these scenarios establishes their named health and API checks, not capacity or correctness across every API route.

### Failure rate and how to handle it

- **Health stress:** Failure rate is typically **0%** (no auth, no rate limit on health).
- **API stress:** You may see a **high failure rate (~95%+)** if the global **rate limit** is hit. The app uses `RATE_LIMIT_MAX` requests per `RATE_LIMIT_WINDOW_MS` (default **100 per 60 seconds per IP**). k6 runs from one IP with 100 VUs, so you can send thousands of requests per minute; after the first 100 in a window, the server returns **429 Too Many Requests**, which k6 counts as failed.

**How to handle:**

1. **For load-test runs only:** Start the server with a higher limit so API stress can complete without 429s:

   ```bash
   pnpm dev:loadtest
   ```

   (Or `RATE_LIMIT_MAX=10000 pnpm dev`.) Then run `pnpm load:stress:api` (with `TEST_TOKEN` and `TEST_ORG_ID`). Do not use a sky-high limit in production.

2. **In production:** Keep `RATE_LIMIT_MAX` at a level that protects the API (e.g. 100–500 per minute per IP, or use Redis-backed per-user limits). The 429 response is correct behavior when the limit is exceeded; clients should back off or use exponential backoff.

   **Per-route limits:** High-risk routes use tighter caps than the global limit (e.g. login, invitations, data export, webhook test delivery). Values live in [`src/shared/middlewares/rate-limit/rate-limit-presets.constants.ts`](../../../src/shared/middlewares/rate-limit/rate-limit-presets.constants.ts). k6 or scripts that hammer those paths may see 429 sooner than the global budget implies.

3. **Optional — longer-lived token for long runs:** JWT from login expires in 15 minutes. For runs under 15 minutes you don't need to change anything. For longer runs, mint a fresh token between blocks, as the nightly does (`pnpm tool:load-test-credentials` before each block). `pnpm tool:admin-token` is no way around it: a super_admin token lives only `GLOBAL_ADMIN_ACCESS_TOKEN_EXPIRY_SECONDS` (default 5 minutes).

## Interpreting results: co-located load generation

When k6 runs on the **same host** as the API (the common local setup), the load generator and the server compete for the same CPU cores. This caps measured throughput and inflates latency in a way that is **not** an application bottleneck:

- **Symptom:** authenticated-route throughput plateaus (e.g. a few hundred req/s) and server-side compute time (`Server-Timing: app;dur`, mirrored by k6's `http_req_duration`) climbs under high VUs — **even though** Postgres, Redis, the DB connection pool, the libuv threadpool, and the Node event loop all still show headroom.
- **Why:** with the cores saturated by k6 + the server + kernel networking (localhost / Docker-bridge softirq), the OS de-schedules the server mid-request, so its own wall-clock per request grows without any internal resource being saturated. Cached endpoints (`/livez`, `/readyz`) barely notice because their handlers are trivial; authenticated routes do more per-connection work and so reveal a lower co-located ceiling first.
- **Confirm it's the environment, not the app:** raise `DATABASE_POOL_MAX` and `UV_THREADPOOL_SIZE` — if throughput does not move, the pool and crypto/threadpool are not the limit. Compare `app;dur` at low vs high concurrency: if it is small at low load and balloons only under high VUs while infra stays idle, the cap is CPU contention from co-location.

**For true capacity numbers**, run k6 from a **separate host** (so the generator never steals the server's CPU), size the API box to **cores ≥ replicas (+~2 for OS/IO)**, scale processes with `cluster-run.mjs` / `DEPLOYMENT_API_REPLICA_COUNT`, and keep Postgres/Redis on low-latency links (not a localhost port-forward). Treat single-box numbers as **lower bounds and regression signals**, not absolute capacity.

## Load Testing Monitoring (local)

`pnpm load:monitor` starts a recording reverse proxy on **:4985** that forwards to the API on
:3000 and serves a live dashboard of everything passing through it. Point a load run at :4985
instead of :3000 and each call appears as it happens, grouped per route.

```bash
pnpm load:monitor                 # proxy + dashboard on 127.0.0.1:4985 — open the URL it prints
BASE_URL=http://127.0.0.1:4985 VUS=50 k6 run src/tests/load/k6/scenarios/fe-login-to-organization.js
```

**Port 4985 is fixed and not configurable.** It sits beside the DB viewer's 4984 so the loopback
dev tools occupy one obvious band, and it is deliberately not read from the environment: a bare
`PORT` is the API server's own variable (env schema, default 3000), so a shell exporting it for
the API would silently move this proxy too. `LOAD_MONITOR_UPSTREAM` (default
`http://localhost:3000`) still points it at a different API when you need to.

Loopback development tool, and it enforces that:

- it listens on `127.0.0.1` only — never on a LAN interface;
- the dashboard URL it prints carries a **per-boot session token**, which every `/__monitor/*`
  endpoint requires (as `?token=` or the `x-session-token` header), together with a loopback
  `Host` and, from a browser, a loopback `Origin` — the same guard as the DB Viewer
  (`tooling/dev/loopback-guard.mjs`). The proxy path needs no token, and neither does the run
  announcement a k6 scenario `POST`s to `/__monitor/run` (k6 sends no `Origin`; a cross-origin page
  does and is refused);
- recorded bodies, query strings and sensitive headers go through the application's own redactor
  (`redactSensitive`, as for logs and Sentry) before they are stored, so a proxied login keeps
  `"password": "[REDACTED]"`, never the password; a body that cannot be parsed for redaction is
  withheld.

It runs under `tsx` (for that redactor) and keeps everything in memory; never point it at anything
but a local API.

| Endpoint | Purpose |
| -------- | ------- |
| `/` | Dashboard — per-route calls, ok/error/429 counts, avg, p95, max, total time (open it with the printed `?token=` URL) |
| `/__monitor/stream` | Server-sent events feed of calls as they land (token) |
| `/__monitor/stats` | Per-route aggregates as JSON (token) |
| `/__monitor/calls` | Recorded calls (`?limit=`) with redacted headers and bodies (token) |
| `/__monitor/clear` | `POST` — reset counters between runs (token) |
| `/__monitor/run` | `POST` — a scenario announces its shape (no token); `GET` reads it (token) |

Because it sits in the request path it adds a small amount of latency and a second event loop to the
same box; treat its timings as directionally accurate and compare monitor-to-monitor, not
monitor-to-direct.

## Trusting a result

A load-test number is only worth reporting once you know it reproduces. On a co-located single-box
setup this repo has measured a **2.07x spread between two runs of an identical configuration**
(2,697 ms vs 5,590 ms per journey). Any single-run comparison smaller than that is indistinguishable
from noise.

**Before reporting a before/after, satisfy all four:**

1. **Replicate each side at least twice.** A one-shot A/B has produced a confident 3.7x "improvement"
   here that disappeared entirely when the faster side was re-run — the first number was an outlier,
   not a result.
2. **Control for ordering.** Journeys that create rows (organizations, memberships, audit entries)
   leave the database bigger than they found it, so a later run is working against more data than an
   earlier one. Run the pair in both orders; if the effect survives the reversal it is real, and if it
   only appears in one order it was the data growth.
3. **Check the journey against what the client actually calls.** A step the real client never issues
   inflates the route it targets and adds load that does not exist in production. `POST
   /auth/switch-to-organization` returns the active-organization context inline and meepzo-fe writes it straight
   into its cache, so a `GET /auth/me/context` after a switch measures a request the app never makes.
4. **Hold the auth method constant, and know what it costs.** Every sign-in is an email code
   (passwords are off, P84): `send-code` pays the 300 ms anti-enumeration floor, and `AUTH=otp`
   also creates an account per VU. A journey that signs up and one that signs in pool users are not
   comparable, and the difference between them is not an application change.

**Diagnosing a failing journey**

| Symptom | Usual cause |
| ------- | ----------- |
| Login returns `401` for every pool user | Seed data is missing, not a broken feature — the anti-enumeration path returns an **identical** 401 for an unknown email as for a wrong code. Check `auth.users` before debugging the auth code. |
| Login returns `200` but the VU stops right after | The body is an `mfa_required` envelope with `mfa_session_token`, not an `access_token`. See the MFA note under [Obtaining credentials](#obtaining-credentials). |
| Every route inflates by a similar factor | Queueing on the single Node event loop, not a slow endpoint. Uniform inflation is the signature. |
| Only `/auth/refresh` fails, with 429 | `REFRESH_RATE_LIMIT` is 30/min **per IP** unless the server runs with `RATE_LIMIT_RELAXED_CAPS=true` (then 5000), so every VU on one host shares one budget. The limiter working, not the endpoint failing — run the target with relaxed caps, or keep the refresh count under the cap. |

**Report the whole picture.** A journey-level "success rate" counts only VUs that completed *every*
step, so one rate-limited step at the end can read as a 6% success rate while all business routes were
100% healthy. Quote per-route results alongside it.

## Measuring a performance change that is already merged

The section above tells you how to trust a before/after. This one is about the case where there is
no "before" left to run: the change shipped, `main` contains it, and someone asks whether it helped.

**You need two checkouts, not one.** Pick the last commit before the first change in the campaign
and treat it as the baseline; `main` is the other side. Each side needs its own `db:migrate` and
`db:seed:full`, because the database state has to match the code that reads it. Then apply the four
rules above in full — replicate each side twice, run the pair in both orders. That is four runs
minimum, and on a co-located box the 2.07x identical-configuration spread means anything less is
not a measurement.

**Budget the wall clock honestly.** Four journey runs plus two seeds is not a thing to slot between
other work, and a box that is also running a browser or an editor is not a box that can produce the
number. Check `vm.loadavg` and `vm.swapusage` with the cluster down first; uniform inflation across
every route is the signature that you measured the machine instead of the code.

### What to read, for a caching or transaction-count change

| Metric | What it tells you |
| --- | --- |
| Per-route p95 | The user-visible effect. Read this **before** the aggregate — a change to three routes barely moves a mix of sixteen. |
| `postgres_pool_waiting{pool="primary"}` | Units of work queued for a pooled connection. This is the ceiling a transaction-count change is aimed at. |
| `postgres_pool_connections{state="in_use"}` | Connections the process holds now, against `postgres_pool_max_connections`. |
| `database_rls_active_checkouts` | Should fall if contexts were folded. |
| `database_rls_checkout_hold_seconds` | How long each checkout pins its connection. |
| `read_cache_requests_total{cache,result}` | The hit ratio, per cache. |

**A cache's hit ratio is its falsification test, and it must come from a realistic journey.** A
synthetic loop against one endpoint will show a ratio near 100% and prove nothing — the number only
means something when writes are invalidating at the rate they really do. A ratio near zero under a
real journey means that cache is paying a Redis round trip to still ask Postgres, and the correct
response is to remove it. Measuring it exists to make that outcome possible, not to confirm a
decision already made.

**Counts are not throughput.** A transaction-per-request budget (see
[`request-transaction-budget.integration.test.ts`](../../../src/tests/integration/database/request-transaction-budget.integration.test.ts))
proves a route stopped taking two pool checkouts. It does not prove the service got faster, and the
two claims should not be reported as if they were the same one.

## Post-run settle check (drain + assert clean)

The k6 journeys exercise the API; the worker runtime's volume behaviour is covered by `src/tests/performance/queue-throughput.performance.test.ts` (real Redis, two replicas): 10,000 jobs drained exactly once, and a 2,000-job backlog held through a provider outage and drained exactly once afterwards.

After a load (or e2e) batch, `pnpm load:settle-check` proves the async fabric finished every job the run started — nothing stuck in a queue, the event-bus / outbox side effects flushed, and nothing dead-lettered. Run it against the **same** API + worker the load test hit (workers must be running so the backlog can drain):

```bash
pnpm load:settle-check
```

It polls the throughput queues (`mail`, `webhook-delivery`, `notification`, `stripe-webhook`) until `waiting + active + delayed = 0` and the mail outbox has no pending rows, then asserts — once — that **no** queue and **no** `<queue>-dlq` is holding a failed job. Exit code `0` = clean, `1` = did not settle within the timeout or a failure remains (CI-gateable). Scheduled retention/tombstone queues are intentionally excluded: their next repeatable run always sits in `delayed`, so they never reach zero — their health is covered instead by the cluster-wide dead-letter assertion.

| Env | Default | Purpose |
| --- | ------- | ------- |
| `SETTLE_CHECK_TIMEOUT_MS` | `120000` | Max wait for the backlog to drain before reporting a timeout |
| `SETTLE_CHECK_POLL_INTERVAL_MS` | `2000` | Poll cadence while waiting |
| `SETTLE_CHECK_QUEUES` | throughput queues | Comma-separated queue-name override |

The same signals are observable live via `GET /readyz` (verbose), `GET /metrics` (`bullmq_queue_*`, `mail_outbox_pending`, `dlq_depth`), and Bull Board — see the [observability runbook](../../deployment/runbooks/observability.md). The settle check turns those gauges into a single pass/fail gate.

## Prerequisites

- **Server**: Run the API with `pnpm dev` (and optionally `pnpm dev:worker` for background jobs).
- **Postgres + Redis**: Required for auth and organization-dependent scenarios. Start with `docker compose up -d` or your own instances.
- **Database**: Migrations applied (`pnpm db:migrate`). For auth and organization scenarios, run full seed: `pnpm db:seed:full` (creates demo user `demo@example.com` — signed in by email code — and a demo organization).
- **k6**: Install [k6](https://k6.io/docs/get-started/installation/) for scenario runs.

## Quick commands (no auth)

- **Autocannon** (single endpoint): `pnpm test:bench` — hits `http://localhost:3000/readyz`.
- **k6 health**: `pnpm load:health` — runs `src/tests/load/k6/scenarios/health.js` (`/livez` and `/readyz`). No env vars needed.

## Scenarios (all eight)

### 1. Health

- **File**: `src/tests/load/k6/scenarios/health.js`
- **Auth**: None
- **Env**: Optional `BASE_URL` (default `http://localhost:3000`)
- **Run**: `pnpm load:health` or `k6 run src/tests/load/k6/scenarios/health.js`

### 2. API stress (five-route coverage)

- **File**: `src/tests/load/k6/scenarios/api-stress.js`
- **Auth**: Bearer token (TEST_TOKEN) + TEST_ORG_ID for memberships
- **Env**: `TEST_TOKEN` (required), `TEST_ORG_ID` (required for memberships). Get via `pnpm tool:load-test-credentials`.
- **Run**: `pnpm load:stress:api` after exporting TEST_TOKEN and TEST_ORG_ID.
- **Routes**: users/me, users/me/organizations, notify/notifications, notify/notifications/unread-count, tenancy/organization/memberships (active organization from the token claim; `TEST_ORG_ID` scopes the token, not the path). Stress profile: 20→50→100 VUs.

### 3. Auth onboarding

- **File**: `src/tests/load/k6/scenarios/auth-onboarding.js`
- **Auth**: Sign in by email code (send-code, then the echoed code — the API needs `TEST_MODE=true`), then profile and list organizations
- **Env**: `DEMO_EMAIL` (default `demo@example.com`, the `pnpm db:seed:full` demo user)
- **Run**: `pnpm load:auth` (uses demo credentials by default) or `k6 run src/tests/load/k6/scenarios/auth-onboarding.js`

### 4. Daily ops

- **File**: `src/tests/load/k6/scenarios/daily-ops.js`
- **Auth**: Bearer token scoped to the active organization (the `org` claim; scope via `TEST_ORG_ID`)
- **Env**: `TEST_TOKEN` (required), `TEST_ORG_ID` (default `test-organization-id`). Use the helper script to get token and organization id: `pnpm tool:load-test-credentials` (see below).
- **Run**: `pnpm load:daily-ops` with `TEST_TOKEN` and `TEST_ORG_ID`, or `TEST_TOKEN=<token> TEST_ORG_ID=<org_public_id> k6 run src/tests/load/k6/scenarios/daily-ops.js`

### 5. Billing

- **File**: `src/tests/load/k6/scenarios/billing.js`
- **Auth**: First request (list plans) is public; rest require `TEST_TOKEN` and `TEST_ORG_ID`
- **Env**: `TEST_TOKEN`, `TEST_ORG_ID` (optional; if missing, only list-plans is exercised)
- **Run**: `pnpm load:billing` with `TEST_TOKEN` and `TEST_ORG_ID`, or `TEST_TOKEN=<token> TEST_ORG_ID=<org_public_id> k6 run src/tests/load/k6/scenarios/billing.js`

### 6. Webhooks

- **File**: `src/tests/load/k6/scenarios/webhooks.js`
- **Auth**: Bearer token scoped to the active organization (the `org` claim; scope via `TEST_ORG_ID`)
- **Env**: `TEST_TOKEN` (required), `TEST_ORG_ID` (default `test-organization-id`)
- **Run**: `pnpm load:webhooks` with `TEST_TOKEN` and `TEST_ORG_ID`, or `TEST_TOKEN=<token> TEST_ORG_ID=<org_public_id> k6 run src/tests/load/k6/scenarios/webhooks.js`

### 7. Admin

- **File**: `src/tests/load/k6/scenarios/admin.js`
- **Auth**: A `super_admin` session. Sign-in grants that role only to an email on `GLOBAL_ADMIN_EMAILS` whose account has an enrolled MFA factor, and only a session that proved the second factor may use it (A-2); `pnpm tool:admin-token` signs in as one and completes the MFA step with a TOTP code (see below).
- **Env**: `ADMIN_TOKEN` (required)
- **Run**: `pnpm load:admin` with `ADMIN_TOKEN`, or `ADMIN_TOKEN=<token> k6 run src/tests/load/k6/scenarios/admin.js`. Obtain token via: `pnpm tool:admin-token` (see below).

### 8. meepzo-fe full journey

Walks the complete front-end user journey once per virtual user, so **VUs are users** — 50 VUs means
50 people each performing the journey a single time, not 50 people looping.

- **File**: `src/tests/load/k6/scenarios/fe-login-to-organization.js`
- **Auth**: `AUTH=code` (default) signs a pool user in the way the app does: `send-code` → read
  `debug_verification_code` → login (needs `TEST_MODE=true`, and no more VUs than pool users, because an
  address gets one code per resend cooldown); `AUTH=otp` does
  the same round trip for a brand-new account, so each VU signs up (needs `TEST_MODE=true`).
- **Credentials**: the pool at `src/tests/load/k6/data/credential-pool.json` — build it with
  `pnpm db:seed:loadtest`.
- **Routes** (16): guest refresh → send-code → login → me/context → profile patch → create organization →
  onboarding complete → switch organization → me/context again → workspace and dashboard reads →
  authed refresh → logout.

| Env | Default | Purpose |
| --- | ------- | ------- |
| `VUS` | `50` | Virtual users; each performs the journey once |
| `POOL` | — | `DATABASE_POOL_MAX` the API was started with; printed in the header for the record |
| `AUTH` | `code` | `code` \| `otp` (passwords are off, P84) |
| `STAGGER` | `5` | Milliseconds between VU starts, to avoid a synthetic thundering herd |
| `RESULT_TAG` | — | Label recorded with the run |

**`send-code` is part of every `code` login.** The journey asks for a code because the real client
always does and its cost belongs in the numbers; login then presents the code `send-code` echoed, so a
non-200 on `send-code`, or no code in its answer, ends that user's journey.

**The second `me/context` after the organization switch is a benchmark, not a fidelity claim.** meepzo-fe does
**not** make that call — `switch-to-organization` already returns the active-organization context inline and
the client writes it into its cache with `setQueryData` (verified against live responses: the switch
payload's `active_organization` and `my_permissions` are byte-identical to what the re-read returns).
The step exists because that route is
the largest single consumer of API time in the run — 100 calls / ~16% of total — which makes it the
benchmark any caching work has to beat. Of its four reads only `my_permissions` is Redis-cached
today. When reading the report, treat step 09 as a **caching target**, not as production traffic, and
subtract it before quoting a per-user total as what a real session costs — see point 3 under
[Trusting a result](#trusting-a-result).

Requires the API started with `TEST_MODE=true` (`pnpm setup:local` turns it on in `.env.local`; the
explicit form below also works without it):

```bash
TEST_MODE=true DATABASE_POOL_MAX=50 pnpm dev
# then
BASE_URL=http://localhost:3000 VUS=50 POOL=50 k6 run src/tests/load/k6/scenarios/fe-login-to-organization.js
```

### Org-scoped / RLS-heavy (informational, CI nightly)

Org-scoped scenarios resolve the tenant from the token's `org` claim — no organization path segment and no
any organization header. `TEST_ORG_ID` is used to **scope the token** to that organization (the helpers
call `switchToOrganization` / `loginScopedToOrganization`), not to build the path.

| File | Env | Routes |
| ---- | --- | ------ |
| `audit-list.js` | `ADMIN_TOKEN` | `GET /api/v1/audit/logs` |
| `organization-membership-list.js` | `TEST_TOKEN`, `TEST_ORG_ID` | `GET /api/v1/tenancy/organization/memberships` |
| `member-role-permission-list.js` | `TEST_TOKEN`, `TEST_ORG_ID`, `TEST_ROLE_ID` | `GET /api/v1/tenancy/organization/roles/:role_id/permissions` |
| `notification-policy-crud.js` | `TEST_TOKEN`, `TEST_ORG_ID` | `GET /api/v1/tenancy/organization/notification-policies` |
| `billing-subscriptions-rls.js` | `TEST_TOKEN`, `TEST_ORG_ID`, optional `TEST_SUBSCRIPTION_ID` | `GET /api/v1/billing/subscriptions` |
| `upload-list.js` | `TEST_TOKEN`, `TEST_UPLOAD_PUBLIC_ID` (without it the scenario sends nothing) | `GET /api/v1/uploads/:id` |
| `user-data-export.js` | `TEST_TOKEN`, `DEMO_EMAIL` (the token user's — the step-up is an email code the `TEST_MODE` API echoes) | once: `POST /api/v1/auth/step-up`, `POST /api/v1/users/me/data-export`; under load: `GET /api/v1/users/me/data-export/:data_export_id` |

CI runs a subset in the **organization-scoped routes** job step (see `scheduled-k6-load-slo.yml`).

### RLS concurrency beyond pool size

- **File**: `src/tests/load/k6/scenarios/rls-concurrency-beyond-pool.js`
- **Auth**: Bearer token scoped to the active organization (the `org` claim; scope via `TEST_ORG_ID`)
- **Env**: `TEST_TOKEN`, `TEST_ORG_ID` (required); optional `DATABASE_POOL_MAX` (default `10`), `BEYOND_POOL_FACTOR` (default `4`), `BEYOND_POOL_VUS` (explicit VU override)
- **Run**: `RATE_LIMIT_MAX=10000 pnpm dev` (or `pnpm dev:loadtest`), then `pnpm load:rls-concurrency` with `TEST_TOKEN` and `TEST_ORG_ID`
- **Rate limit**: This scenario drives `DATABASE_POOL_MAX × BEYOND_POOL_FACTOR` VUs (default 40) with a short `sleep`, so it sends far more than the default global limit of `RATE_LIMIT_MAX` (100) requests per `RATE_LIMIT_WINDOW_MS` (60s) per IP. Without raising `RATE_LIMIT_MAX`, k6 will count `429 Too Many Requests` as failures and breach the `http_req_failed < 1%` threshold even when the pool is healthy. Match the server's `DATABASE_POOL_MAX` when overriding it on the k6 side.
- **Purpose**: Validates production-readiness audit item #5 (per-request RLS transaction pinning). It ramps concurrent VUs to `DATABASE_POOL_MAX × BEYOND_POOL_FACTOR` against an organization-scoped (RLS) endpoint (`GET .../memberships`) and asserts `http_req_failed` stays below 1%. The connection checkout is held only for the unit of work, so the pool absorbs several multiples of concurrent requests.
- **CI**: Runs nightly as part of the **organization-scoped routes** informational step in `scheduled-k6-load-slo.yml` (seeded full demo data guarantees `TEST_ORG_ID`; the workflow already boots the API with `RATE_LIMIT_MAX=10000`). Pair a manual run with the `database_rls_active_checkouts` / `database_rls_checkout_hold_seconds` metrics from the [resource-limits runbook](../../deployment/runbooks/resource-limits.md) to confirm checkout hold time stays short.

## Obtaining credentials

- **TEST_TOKEN and TEST_ORG_ID**: Run `pnpm tool:load-test-credentials` (with server up and full seed). It logs in as the demo user, lists organizations, and prints `TEST_TOKEN` and `TEST_ORG_ID` for copy-paste.
- **Credential pool**: Run `pnpm db:seed:loadtest` (bulk seed + pool export). The generator **excludes MFA accounts** — both `users.is_mfa_enabled` and membership of an organization whose `security_policy.mfa_required` is true, mirroring the login gate in `completeFirstFactorAuth`. Such an account returns HTTP 200 with an `mfa_required` envelope instead of an `access_token`, so a VU drawing one would read no token and quietly abandon its journey. The bulk seeder sets `mfa_required` on a share of its organizations, so without the filter roughly a third of the pool is unusable.
- **ADMIN_TOKEN**: Put the email on `GLOBAL_ADMIN_EMAILS`, then create the account once with `DEMO_EMAIL=<admin email> pnpm db:seed:demo-admin` (for a platform-admin address it enrolls a TOTP factor with `DEMO_TOTP_SECRET`, default the local demo secret in `tooling/dev/demo-admin-totp.ts`). Then, with the server up, run `pnpm tool:admin-token`. It signs in as `ADMIN_EMAIL` (default: the first `GLOBAL_ADMIN_EMAILS` entry) by email code — there are no passwords (P84), so the API must run with `TEST_MODE=true` (send-code echoes the code) — completes `POST /auth/mfa/login` with a TOTP code from `ADMIN_TOTP_SECRET` (default: `DEMO_TOTP_SECRET`, else the local secret) — a super_admin needs an MFA-verified session (A-2) — and prints the access token, refusing unless the role is `super_admin`. The nightly job sets `DEMO_TOTP_SECRET` in its env. The token belongs to a real session: the auth middleware refuses a token whose session does not exist, which is why the self-signed token this tool used to print failed every admin request. It lives `GLOBAL_ADMIN_ACCESS_TOKEN_EXPIRY_SECONDS` (default 5 minutes).

## Optional env (all scenarios)

- `BASE_URL`: API base URL (default `http://localhost:3000`). k6 reads this as `__ENV.BASE_URL`.

### Strict lifecycle and distinct-user validation

`tenancy-role-write.js` requires scoped `TEST_TOKEN` and `TEST_ORG_ID`. Each
journey sends concurrent duplicate creates, requires one persisted role and the
same replay id, reads back updates and exact permissions, then deletes (with the
`reason` every role and membership delete states — `DELETE_REASON_QUERY` in
`helpers/config.js`; without it the API answers 400) and checks absence.
`organization-api-key-lifecycle.js` checks persisted renaming, secret omission
from detail responses, fresh rotation secrets, new-key authentication,
old/deleted-key rejection, read-only scope enforcement, and deletion. Creating and
rotating a key needs a strong re-sign-in, so its setup first opens one on `TEST_TOKEN`'s session
with an email code for `DEMO_EMAIL` (the `TEST_MODE` send-code echo).
Both enforce 100% checks, a completed-journey minimum (`MIN_COMPLETED`, default 1),
and zero dropped iterations. `DURATION` overrides the default two-minute run.
These scenarios share one actor; their VUs are concurrent clients, not distinct users.

`multi-tenant-membership-read.js` uses the generated credential pool and runs two
journeys per distinct user (`VUS`, default 20). It verifies user/tenant binding,
two nonempty disjoint cursor pages belonging to that tenant, and member detail and resolved permissions, and a foreign
membership returning 404. Setup requires at least two tenants and fails on an
undersized pool. The pool generator chooses one deterministic membership per
user; the reader rejects duplicate identities and incomplete credentials.
Use a separate seeded database and Redis namespace. Generated credentials and
raw response secrets must never be committed. Successful assertions do not
establish production capacity; dataset size, API pool size, user count, tenant
count, and latency threshold results must accompany every report.

Example (from the repository root, with the API using the same isolated database):

```sh
VUS=20 BASE_URL=http://localhost:3002 k6 run src/tests/load/k6/scenarios/multi-tenant-membership-read.js
DURATION=20s MIN_COMPLETED=20 k6 run src/tests/load/k6/scenarios/tenancy-role-write.js
```

For 240-user capacity investigations, record the admission ceiling as
`ceil(DATABASE_POOL_MAX × OVERLOAD_DB_POOL_SHED_RATIO)`: this counts running and
waiting database work, rather than database connections alone. A run that sheds
with `database_pool_wait_overload` had a connection waiter older than
`OVERLOAD_DB_ACQUIRE_WAIT_SHED_MS` (2 s) — the pool was not draining, which is
the database's latency, not the burst's size.
The defaults (pool 70, ratio 10) admit 700 units, and the API opens its pool before
listening, so a freshly started process takes a synchronized 240-user burst
without shedding or paying connection handshakes under load. The bulk seed gives every
seeded user the personal organization signup provisions, so a user's first
`GET /users/me` measures a read, not the on-demand self-heal that would otherwise write
one under the burst.

On macOS the kernel caps a listener's accept queue at `kern.ipc.somaxconn` (128 by
default), so a burst of more than 128 simultaneous TCP connects to one fresh process
can be refused with `connection reset by peer` before the API sees it. Linux defaults
to 4096. For a local 240-user burst, raise it until reboot first:
`sudo sysctl -w kern.ipc.somaxconn=1024`.

A 240-user burst needs at least 240 distinct pool users: seed them with
`BULK_ORGS=200 BULK_USERS_PER_ORG=10 pnpm db:seed:bulk` followed by
`pnpm tool:load-test-credential-pool` (the pool excludes members of organizations
that require MFA). Fresh-process runs used to fail the 500 ms cold p95 gate because
the first request of each journey, `GET /users/me`, self-healed a missing personal
organization for every bulk-seeded user (p95 1,157 ms on that request alone). With the
seed provisioning it and the pool primed, three consecutive fresh-process bursts of
240 users on the defaults passed every gate locally on an idle host: cold p95
226 / 379 / 268 ms, p99 488 / 668 / 452 ms; warm p95 161 / 156 / 158 ms; zero errors,
resets or sheds. The
cold gate is sensitive to the host: on a busy laptop (load average 4–7 from other
applications) the same build swung between 279 and 976 ms cold p95 across back-to-back
runs, still with zero errors — run it on an otherwise idle machine, and compare builds
by alternating them. Keep cold-process and warm-process results separate; do not
prewarm a benchmark, dilute cold samples, or relax thresholds to claim a fix.
Keep the monolithic worker's independently budgeted pool (60 in `.env.example`);
do not apply the API's smaller pool to that worker.

Queue recovery and future product workflows require additional controlled fixtures.

The nightly workflow runs the strict notification and tenant journeys after
bulk seeding and before front-end scenarios consume those fixtures. Notification
writes require seeded unread rows for every selected user, assert a one-item
unread-count decrement, mark all read, verify zero, and delete an owned item.
Policy and webhook CRUD require completed lifecycles and persisted updates;
policy conflicts fail instead of skipping work. Settings/profile toggles use one writer,
check independent readback, and restore settings, profile fields, organization
name, and the complete notification-preference set. Billing reads
require nonempty plan/subscription fixtures and matching tenant-scoped details.
Billing uses two ordinary bulk-seeded tenants and proves foreign subscription
access returns 404. It does not send fake seed customer IDs to live payment
providers; invoice and payment-method mapping is pinned by the Stripe contract tests.
These strict steps fail the job; earlier informational scenarios retain their
separate purpose. The idempotency storm reuses the strict role journey instead
of treating billing validation rejections as successful idempotency coverage.

Webhook CRUD never invokes test delivery. `WEBHOOK_TEST_BASE_URL` can select a
public numeric HTTPS fixture to isolate backend latency from external hostname
DNS latency; the default remains `https://example.com`. SSRF checks still apply.
Hostname DNS behavior and public-network delivery still need separate measurements.
Signed test delivery and its persisted attempts are covered by `notify.test.ts`.

Timestamp keysets select `cursor_created_at` using
`cursorTimestampSelection(created_at)` and pass it through cursor creation.
It preserves PostgreSQL microseconds in the encrypted cursor; API serializers
omit this internal field. Ordering and predicates still use the original indexed
timestamp column and id tie-breaker. Cursor comparison does not look up the
boundary row, so deletion between pages does not change its sort position.

## Sustained distinct-user validation

Set `VUS` to the number of distinct credential-pool users. Set `DURATION=10m` for `multi-tenant-membership-read.js` to run sustained journeys instead of two iterations per user. The scenario requires every check to pass, zero unexpected HTTP failures, zero dropped iterations, and p95 below 500 ms / p99 below 1000 ms. It verifies tenant scope, pagination, permissions and foreign-tenant denial. The sustained run requires every configured distinct user to finish their first complete journey (`tenant_read_distinct_users_completed == VUS`), as well as the total completion gate. Setup rejects duplicate user identities. Short bursts and sustained runs are separate results; a passing soak does not waive a failed burst or certify different pool/admission settings.

Measure RSS and file descriptors for the actual API process, after warm-up. The existing memory-soak helper measures its orchestration process and is insufficient evidence of API memory stability. Raising overload admission can remove 503 responses while increasing latency; retain the latency thresholds and report both outcomes.

For managed HTTP proxies on Node 24, start the API with `NODE_USE_ENV_PROXY=1` and retain loopback addresses in `NO_PROXY`. The Stripe production SDK uses the platform HTTPS agent so these proxy settings apply; retain platform CA trust.

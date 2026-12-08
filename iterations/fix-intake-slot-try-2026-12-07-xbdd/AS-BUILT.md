# fix-intake-slot-try-2026-12-07-xbdd — as built

Baseline: none · KICKOFF.md go (lite) 2026-12-07 · built on `feat/instagram-automation` at `6959628`; changes left in
the working tree — no commit, no push without the user's OK ([P-D3](plans/decisions.md)); no database change
([P-D5](plans/decisions.md)); every test run picked by the user from a numbered table ([P-D4](plans/decisions.md)).

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests first (db unit, real database): a slot shortage at 2 tries → `received`, `attempt_count` 2, lease ended, rethrown; at 4 tries (the 5th claim) → not `failed`, `attempt_count` 4 | `instagram-webhook-intake.processor.db.unit.test.ts` › "no database slot within the wait (fix-intake-slot-try)" — 2 cases; the run engine's account read (`runAccountRead`, inside the event's transaction) throws `WorkerDatabaseSlotUnavailableError(INSTAGRAM_DATABASE_SLOT_LIMITER_NAME, WORKER_DATABASE_SLOT_WAIT_MILLISECONDS)` once — the same seam as the existing "Postgres unreachable" case. The harness runs without a limiter, so the error comes from inside the event's transaction unit rather than from the limiter's acquire before it; `settleFailedEvent` reads only the error's type and the unit rolls back, so the outcome is the same (pre-merge review nit) | none | — | P-D1, P-D8 | not committed (P-D3) | user, 2026-12-07 ("go" for R2) |
| R2 | The fix in `settleFailedEvent`: a `WorkerDatabaseSlotUnavailableError` → `releaseEventClaim` with its try, outside the limiter, best effort; warn log `event_released_for_slot`; rethrow — before the permanent / last-try branch; TSDoc | `instagram-webhook-intake.processor.ts`: new private `releaseClaimWithItsTry(context)` (the outage path's release, now shared by both branches); `settleFailedEvent` gets a second branch after `isDatabaseUnavailableError` — `error instanceof WorkerDatabaseSlotUnavailableError` → `releaseClaimWithItsTry`, `logger.warn({ ...eventLogFields, limiterName }, 'app.instagram_webhook.event_released_for_slot')`, rethrow; TSDoc of `settleFailedEvent` and the Failure modes of `processInstagramWebhookIntakeJob` | the outage branch's inline release moved into the shared helper | reuse before create — one release call for both branches | P-D1, P-D6–P-D8 | not committed (P-D3) | user, 2026-12-07 ("continue" to R3) |
| R3 | Docs: `instagram-webhook.overview.md` — the Failures line and the lifecycle name the slot shortage | the Failures bullet: Postgres unreachable **or no worker database slot within the limiter's 2 s** gives the claim back without a try, the 5th try included (`event_released_for_database` / `event_released_for_slot`); the lifecycle's `stored --> stored` edge adds "Postgres down or no database slot — the claim goes back with its try" | plus, after the pre-merge review: the overview's "Intake:" failure bullet, `src/FLOWS.md` › the intake flow's Failure modes, and the TSDoc of `releaseEventClaim` (service) / `releaseClaim` (repository) name the slot shortage as an outage that gives the try back | the review found 2 stale docs (minor) and 1 stale TSDoc (nit) | be-change-completeness-guard — every mirror of the fact moves with it | — | not committed (P-D3) | user, 2026-12-07 ("go" with the Close picks) |

## Test picks

| Row | Offered | Picked | Skipped — risk |
| --- | --- | --- | --- |
| R1 | 1 the new block only (`-t`) · 2 the whole intake db unit file · 3 the 11 iteration / tooling unit tests the selector named (they read the new iteration folder) · 4 `git-hook-environment.policy.unit.test.ts` · 5 `pnpm test:global` | 1, 2, 3 (1 run inside 2 — the same file) | 4 — a test file that breaks the hook-environment policy would go unnoticed until it runs (low: plain Vitest imports only); 5 — a global rule broken by the test file would be caught only at the pre-commit hook (low: no domain code changed yet) |
| R2 | 1 intake db unit file · 2 intake processor unit file · 3 the other 9 `instagram-webhook` db unit files · 4 the other 19 `instagram-webhook` unit files · 5 the 3 `instagram-webhook` integration files · 6 five global rules (`object-params`, `no-direct-db-in-services`, `layer-boundary`, `import-paths`, `test-hygiene`) · 7 `pnpm test:global` · 8 the rest of `test:select` (22 e2e, 67 integration, 101 security, 8 chaos, 6 performance, 9 smoke, ~120 unit — selected only as "boots the app, area app") | 1–6 | 7 — a global rule outside the five could fail at the pre-commit hook (low: one private helper, no import, export, env, route or table change; runs anyway at any commit); 8 — a flow that relied on a slot shortage spending a try would go unnoticed (low: none of them forces a slot shortage — the test harness runs without a limiter) |
| R4 Close | 1 `pnpm validate` · 2 the `ci:quality` validators (about 30 steps) · 3 `pnpm test:contract` · 4 `pnpm build` + `build:check` · 5 `pnpm test:select --run` (404 files) · 6 `pnpm test:global` · 7 the application-role tests · 8 `pnpm sonar:scan` · 9 `/be-pre-merge-review` | 1, 2, 4, 6, 7, 9 | 3 — an outbound Stripe / Resend / S3 contract break would go unseen (none: the change makes no outbound call); 5 — a flow elsewhere in `app` that relied on a slot shortage spending a try (low: the harness runs without a limiter, so none forces one; the domain's 33 files are green); 8 — a SonarQube issue on the two changed source lines would surface only at the pre-push gate (low: one private helper and one branch; it runs at any push) |

## Verification

| # | Test | Command | Result |
| --- | --- | --- | --- |
| 1 | Red proof — picks 1 + 2 on today's code (before R2) | `npx vitest run --project unit-db src/domains/app/sub-domains/instagram-webhook/__tests__/unit/instagram-webhook-intake.processor.db.unit.test.ts` | **red as expected: 2 failed, 33 passed** (49.9 s). AC-1: **`attempt_count` 3, expected 2** — the try spent; AC-2: **the job resolved `drained`** instead of rethrowing — the event marked `failed` on its 5th try. Every existing case green |
| 2 | Pick 3 — the iteration / tooling unit tests | `npx vitest run --project unit` on the 11 files | **11 files, 160 passed** (12.6 s) |
| 3 | Static | `npx biome check` on the test file, `npx tsc --noEmit` | clean |
| 4 | Green — picks 1 + 3: the 10 `instagram-webhook` db unit files | `npx vitest run --project unit-db` on the 10 files | **10 files, 111 passed** (115.8 s); AC-1 and AC-2 green — their log lines `app.instagram_webhook.event_released_for_slot` (`eventKey` `message:m_no_slot`, claimed at `attemptCount` 3; `message:m_no_slot_last`, claimed at 5; `limiterName` `instagram-database`) and the rows back at 2 and 4 tries, `received`, no `error_message` |
| 5 | Picks 2 + 4: the 20 `instagram-webhook` unit files | `npx vitest run --project unit` on the 20 files | **20 files, 370 passed, 2 skipped** (23.0 s; the skips already in the suite) |
| 6 | Pick 5: the 3 `instagram-webhook` integration files | `npx vitest run --project integration` on the 3 files | **3 files, 89 passed** (62.5 s) |
| 7 | Pick 6: five global rules | `npx vitest run --project global` on the 5 files | **5 files, 17 passed** (10.7 s) |
| 8 | Static after R2 | `npx biome check` on the processor, `npx tsc --noEmit`, `pnpm tsdoc:check` | clean; TSDoc 0 / 0 |
| 9 | R3 docs — markdown lint (no test picked: docs only) | `npx markdownlint-cli2` (the repository's 415 files) | 0 issues |
| 10 | Close gate 1 | `pnpm validate` | pass (22 s) |
| 11 | Close gate 2 — the `ci:quality` validators, each on its own (`tooling/validate/gates.ts` order, minus `validate`, `test:property`, `test:contract`, the build and the test steps) | `deps:audit:prod` … `knip` (32 steps) | **30 pass. 2 fail, neither from this change:** `deps:audit:prod` — 3 advisories already in the lockfile (1 high, 1 moderate, 1 low; a transitive `minimatch` under `@sentry/*` and `@bull-board/fastify`, GHSA-3924-r96c-gp9w), the diff changes no dependency; `validate:route-success-coverage` — run by mistake: it reads the coverage of the **full** suite and `ci:local --selected` drops it (`gates.ts:124`), so it saw only 2 observed files |
| 12 | Close gate 4 | `pnpm build`, `pnpm build:check` | pass (25 s) |
| 13 | Close gate 6 | `pnpm test:global` | **40 files, 177 passed** (29.8 s) |
| 14 | Close gate 7 — the application role (`meepzo_be_app`, subject to RLS) on the 3 `instagram-webhook` integration files | `pnpm test:rls-role <the 3 files>` | **3 files, 89 passed** (69.1 s) |

## Pre-merge review (Close gate 9)

Read-only reviewers run on `git diff HEAD` (no tests run by them, P-D4): `be-rls-reviewer` (a processor changed) and
`be-verifier` (always); the SQL-design, idempotency and production-hardening reviewers not needed (no schema,
migration, route, controller, billing, infrastructure, middleware or config file changed).

- **minor** · `instagram-webhook.overview.md:307` · change completeness — the "Intake:" failure bullet still made a slot
  shortage "any other failure" → **fixed** (R3).
- **minor** · `src/FLOWS.md:793` · change completeness — the intake flow's Failure modes named only Postgres unreachable →
  **fixed** (R3).
- **nit** · `instagram-webhook-intake.processor.db.unit.test.ts:1037` · test seam — the slot error is thrown inside the
  transaction unit, not by the limiter's acquire; same outcome → AS-BUILT R1 reworded; no extra test (P-D9).
- **nit** · `instagram-webhook-event.service.ts:683`, `instagram-webhook-event.repository.ts:836` · TSDoc named only an
  Instagram outage for the default → **fixed** (R3).

Verdict: **pass** — no critical or major finding. `be-rls-reviewer`: no findings (the release keeps the organization
GUC through `withAppDatabaseContext` with the job's `PRINCIPAL_SCOPE.JOB`; no `getRequestDatabase`; the guarded update
filters by organization; job data unchanged). Noted, out of scope: the intake job's own BullMQ attempts on a slot
shortage (option A+, P-D1) — the event keeps its try, and the minute pick-up re-adds a dead-lettered job.

After the fixes: `npx biome check` on the two event files, `npx tsc --noEmit`, `pnpm tsdoc:check` (0 / 0) and
markdownlint on `src/FLOWS.md` and the overview — clean.

## Step 8 — automated re-test (bug fix process v4), on the frozen version

Offered: 1 the 2 bug tests · 2 a webhook replay through the running API + worker · 3 the tests around the fix (the
intake db unit file + the intake processor unit file) · 4 `pnpm test:global`. **Picked: 1, 2, 3** (4 skipped — low: the
turn-end hook's own unit + global run passed on this tree, and Close gate 6 passed).

| # | Test | Command | Result |
| --- | --- | --- | --- |
| 1 | The bug tests | `npx vitest run --project unit-db <intake db unit file> -t "fix-intake-slot-try"` | **2 passed** (33 skipped by the filter); both log `event_released_for_slot` |
| 2 | Around the fix | `npx vitest run --project unit-db --project unit` on the intake db unit and unit files | **81 passed, 2 skipped** (the skips already in the suite) |
| 3 | The environment's turn-end hook (`be-turn-end-tests.mjs`, unit + global — not our pick, reported only) | — | passed (`/tmp/meepzo-be-hooks/be-turn-end-tests.passed`); it held the database lock, so picks 1 and 3 waited for it |
| 4 | Webhook replay (pick 2, options A then A2 — the user's picks) | a scratch script (never committed, `tsx` in its own process, the app's env loaded in-process, no secret printed). The route's signature cannot be made: the repository guardrail blocks the agent from reading the local env file (option A: store through the receiver's own service). The dev database had no Instagram account (option A2: one test account through the repository factory `insertInstagramAccount` — a channel connection, `cha_6ha7aikhjcho8hqlat1gx` and its Instagram account on `org_m5fn7aqvzoa6chhzhuspp`); then `receiveDelivery` with one DM | **partial**: stored (`iwe_0gcl80yoxeyswk5axulwn`, `received`, 0 tries) and its intake job added (`intake-messages-cha_6ha7…`, `prioritized`, queue not paused) — but the running dev worker never took it in (5+ minutes; no `app.instagram_webhook.intake` line; the `instagram-webhook` queue shows 0 completed jobs, while its other Instagram duties run). The job never reached the fixed code. Stopped after 2 attempts (the user's retry limit) |

| 5 | Replay, attempt 3 (the user's option 1): the dev worker restarted once (`tsx watch`, by touching `src/worker.ts` — timestamp only, no content change), then the waiting job checked | the scratch check script | **still not taken in**: the worker restarted (`Worker started`, 47 workers, 11:18 UTC), the job stays `prioritized`, 0 attempts, the event `received`, 0 tries, no `app.instagram_webhook.*` line. Stopped — the dev worker does not consume `instagram-webhook` intake jobs; the cause is not found (unverified) and is outside this fix |

Left in the dev database by pick 2 (kept, the user's choice): the test channel connection, channel account and Instagram account, the one event
and its waiting job — not removed (no delete without the user's OK).

**Step 8 verdict — passed, AC-3 partial (accepted by the user, [P-D10](plans/decisions.md)):** the bug test and the
tests around the fix pass on the frozen version; the live replay reached the store and the queue, and the dev worker's
missing intake consumption is followed up as a separate task. No commit, no push ([P-D3](plans/decisions.md)).

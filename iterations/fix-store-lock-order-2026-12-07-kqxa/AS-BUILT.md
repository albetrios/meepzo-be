# fix-store-lock-order-2026-12-07-kqxa — as built

Baseline: none · KICKOFF.md go (lite) 2026-12-07

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests first: unit order cases; HTTP integration race | **Unit** (`instagram-webhook.service.unit.test.ts` › "one lock order — the event keys, then the account row (fix-store-lock-order)", 3 cases, `invocationCallOrder`; harness gains a `recordRoutingOwnedElsewhere` mock). **Integration** (`instagram-webhook.integration.test.ts` › "two deliveries of one account take one lock order …", 1 case): A (message `m_lock_order` + shared comment `…777`, seen mark and last-event stamp due) waits at the store function's entry until B (the shared comment) reaches its last-event stamp holding its key locks; asserts both `200`, the store called 2 times (counted in the test, since `mockRestore()` clears the spy's record), one event per key, both account marks written | The race's call counter is a local variable, not the spy's record | The first run failed for the wrong reason ("called 0 times"): `mockRestore()` in `finally` clears the calls. Fixed in the test, then red for the right reason | P-D8 | uncommitted (P-D2) | 2026-12-07 · user · working tree after R2 green |
| R2 | Move the seen mark and the hand-off fact after `recordReceivedEvents`, same unit, same order; TSDoc | `InstagramWebhookService.storeEntryEvents`: `recordMessagesWebhookSeen` + `recordHandoffNotices` now run right after `recordReceivedEvents` returns, before the result (a comment names the order). TSDoc of `storeEntryEvents` and the class `@remarks` (step 7) state the one lock order | none | — | P-D1, P-D6 | uncommitted (P-D2) | 2026-12-07 · user · working tree after R2 green |
| R3 | Docs | `instagram-webhook.overview.md`: a new bullet "One lock order: the event keys, then the account row". A grep of `src/FLOWS.md`, `src/PATTERNS.md`, `docs/` and `instagram-account.overview.md` found no other mirror of the order | Done in the same step as R2 | Small and inside the change | — | uncommitted (P-D2) | 2026-12-07 · user · working tree after R2 green |

## Verification

| # | Step | Tests (picked by the user · P-D3) | Result |
| --- | --- | --- | --- |
| 1 | Turn-end hook (started by the environment, not a pick) on R1's tests, old code | the unit file | **red as expected**: the 3 order cases, `expected false to be true` (the account writes ran before the store) |
| 2 | R1 red proof, old code | **#2** `instagram-webhook.integration.test.ts -t "fix-store-lock-order"` (skipped: #1 already shown red by the hook; #3–#6 deferred to the green run and Close) | **red as expected**: `expected 3 to be 2`, and the log `instagram.webhook.entry_store_lock_retry` `code: 40P01`, so the deadlock is reproduced, hidden by the retry, both `200`. (Two earlier runs of the same pick failed on the test's own counting bug, "called 0 times", fixed in R1; both still logged the `40P01`) |
| 3 | R2 green, new code | **#1** `instagram-webhook.service.unit.test.ts` (whole) · **#2 + #3** `instagram-webhook.integration.test.ts` (whole, which includes the race) · **#4** `src/domains/app/__tests__/e2e/never-silent-flow.e2e.test.ts`, as one `pnpm test:lane -- pnpm vitest run --project unit --project integration --project e2e …`. Skipped: #5, the 13 tooling unit tests, picked only because the iteration folder changed (risk: an iteration-record format problem shows up only at Close); #6 `pnpm test:global` (risk: a repository-wide policy, e.g. naming or TSDoc, shows up only at Close or pre-commit) | **green**: 3 files, 112 / 112 passed, exit 0. The race passed (store called 2 times, both `200`, `comment:18000000000000777` + `message:m_lock_order` stored once, both account marks written), and its deliveries logged no `entry_store_lock_retry`. The log's two `40P01` retry lines are fix-webhook-deadlock-answer's own injected cases ("once" → stored, `200`; "twice" → `503`), as designed. The 3 order cases and every existing seen-mark and hand-off case passed |

| 4 | Close: static gate (#1, picked) | the 35 non-test steps of `ci:local`, run one by one (`validate`, domain / route / docs / TSDoc / agent-os gates, env and identity checks, migration lint, knip, build, build check) | **33 pass, 2 fail, neither from this change**. (a) `deps:audit:prod`: 3 advisories already in the lockfile: `dompurify` high and moderate (SAFE_FOR_TEMPLATES bypass), `minimatch` low (via `@sentry/*` and `@fastify/static`). This change touches no dependency. Queued as its own task. (b) `validate:route-success-coverage`: 12 of 251 routes observed. It reads the routes the test runs observed, and only 5 files ran. `ci:local --selected` drops this step unless the selection is everything (`tooling/validate/gates.ts`), so including it in the loop was my mistake and it is not part of this Close |
| 5 | Close: selected tooling tests (#5, picked) | the 13 tooling unit tests `test:select` chose for the iteration folder | **green**: 13 files, 172 / 172 |
| 6 | Close: application-role tests (#6, picked) | `pnpm test:rls-role:changed` answered "none selected": it reads committed changes only, and this change is uncommitted (P-D2). So the intent was run directly: `pnpm test:rls-role` on `instagram-webhook.integration.test.ts` + `never-silent-flow.e2e.test.ts`, as `meepzo_be_app` (row-level security enforced) | **green**: 2 files, 57 / 57. The two `40P01` retry lines are fix-webhook-deadlock-answer's injected cases ("once" → stored, "twice" → `503`) |
| 7 | Close: `pnpm test:global` (#7, picked) | the global regression suite | **green**: 40 files, 177 / 177 |
| 8 | Close: pre-merge review | `/be-pre-merge-review`: per `pipelines.json`, the diff needs only the verifier (no schema, RLS, idempotency or hardening file). Scope: this iteration's uncommitted change, not `main...HEAD` (the whole feature branch). Told to run no tests (P-D3) | **PASS, 0 critical, 0 major, 2 nits, both fixed**: `isCalledAfter` takes an options object (be-object-params), and the overview names the key-insert wait without `SCALED_SWEEPS_ENABLED` and the stamp "when it stored a row". Unverified follow-up from the verifier: without `SCALED_SWEEPS_ENABLED`, `insertNewKeys` inserts in event order, not sorted, so two deliveries with the same two keys in opposite order could deadlock on keys. This is older than this change and out of scope |
| 9 | Close: `pnpm sonar:scan` (#8, picked) | the local SonarQube gate (it provisioned its own token into the gitignored local env file) | **clean**: 0 issues / 0 hotspots |
| 10 | Step 8.1 bug test (S8-1) | **#1** `instagram-webhook.integration.test.ts -t "fix-store-lock-order"`, on the frozen tree | **green**: 1 passed, no `entry_store_lock_retry` |
| 11 | Step 8.2 webhook replay (S8-2, AC-4) | **#2** a `tsx` script (scratchpad, not in the repository) inserts one test Instagram account into the local dev database `meepzo` (first TEAM organization), then sends 20 concurrent signed A/B pairs to the running API `:3000`. The API had no Meta app secret (it answered `503 instagram_webhook_not_configured`), so with the user's OK it was restarted with a random throwaway `META_APP_SECRET` in its process environment only — no file touched, never printed — and restarted as it was afterwards (back to `503`) | **green (store)**: run `s8258687`, 40 × `200`, 0 `entry_store_lock_retry` / 0 `entry_store_failed`; 40 rows, 40 distinct keys, max 1 per key, status `received`; `messages_webhook_seen_at` = `last_event_received_at` = 2026-12-07T13:05:06.887Z. Worker (user's follow-up pick "2"): the local worker runs the `instagram-webhook` queue only with the Meta app settings (`isMetaConfigured()`, `worker-registration.registry.ts:540`), so it was restarted once the way `pnpm load:sweeps` starts it — placeholder Meta values and the in-process Graph fake (`src/tests/load/k6/sweep-load/meta-graph-fake.preload.ts`; 1 Meta call answered in-process, 0 requests to any other host) — then restarted as it was. It processed both intake jobs: the 20 messages `processed`; the 20 comments `failed` on their first attempt with `event_payload_invalid:comment_id_missing`, because the replay script's comment ids were not numeric and carried no `media.id` (a test-data mistake; the intake's rejection is correct). No worker error lines. **Rerun with valid comments (user's "rerun")**: run `369310`, 5 pairs on the same test account (id 2, no new account), numeric comment ids + `media.id`, API with the throwaway secret and the worker with Meta faked in-process, both restored afterwards: 10 × `200`, 0 `entry_store_lock_retry`, 0 `entry_store_failed`, 0 error lines in either log; 10 rows, one per key, **all `processed`** (5 comments, 5 messages); both account marks written; 5 Meta calls answered by the fake, 0 requests to any other host. **Left in the dev database (as agreed):** test Instagram accounts id 1 (a first attempt, before the restart) and id 2, and the 40 events. The API log of the replay was replaced when the API was restarted; the counts above were read from it before |
| 12 | Step 8.3 around the fix (S8-3) | **#5** `instagram-webhook.service.unit.test.ts` + `never-silent-flow.e2e.test.ts`. Skipped: #3 `instagram-webhook-events.integration.test.ts` (risk: a store key-rule regression; the store function is untouched); #4 the intake processor tests (risk: a worker regression; the worker is untouched) | **green**: 2 files, 56 / 56 |
| — | Skipped at Close (user's pick) | #2 `pnpm test:contract` (risk: none from this change, since no outbound client changed); #3 / #4 the instagram-webhook integration and unit files (risk: none, green at R2 on the same code; #4 got a helper-signature nit fix afterwards, which the turn-end hook reruns) | — |

## Revisions to upcoming rows

None yet.

## Summary

- **What changed:** `InstagramWebhookService.storeEntryEvents` writes the account's seen mark and hand-off routing fact
  after the store function, not before. Every webhook store unit (and the two worker callers) now locks an account's
  event keys before its account row, so two deliveries of one account can no longer deadlock (`40P01`). Proven red on
  the old code and green with the fix. Answers, schema, routes and workers are unchanged.
- Planned, not built: nothing. Step 8 ran on the frozen version (KICKOFF S8): the bug test, the replay and the
  neighbouring tests passed (Verification 10–12); the worker processed the replay's messages and, on the rerun with valid
  comment ids, its comments too.
- Built, not planned: the two verifier nits (the test helper's options object, the overview wording).
- Follow-ups for the next iteration:
  - **The partition upkeep's lock inversion with the store** (P-D4): DETACH + DROP locks the events table, then
    `tenancy.organizations` / `app.channel_accounts`. Measured and reproduced. Its own fix iteration.
  - **The dependency audit**: `dompurify` high + moderate, `minimatch` low, already in the lockfile. Queued as a task.
  - **Unverified:** without `SCALED_SWEEPS_ENABLED`, `insertNewKeys` inserts keys in event order, not sorted, so a
    key ↔ key deadlock between two deliveries is possible. Older than this change; check before relying on the flag
    being off anywhere.
  - fix-webhook-deadlock-answer's in-request retry and `503` stay as the safety net (P-D7).

## Standing deviations

None: Baseline `none`, and this fix changes no behaviour the drop describes (only the lock order inside the store
unit).

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |

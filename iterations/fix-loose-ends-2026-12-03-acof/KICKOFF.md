# KICKOFF — fix-loose-ends-2026-12-03-acof

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | fix-loose-ends-2026-12-03-acof |
| Process | lite (one plan step, one go) |
| Mode | initial (Baseline none) |
| Intake | brief · 1 received (BRIEF.md) · from scratch · placed 2026-12-03 · Intake hash `59fdd4814cda` · Schema-routes — |
| Sources | the deferred-items sweep and capability check of 2026-12-03 (the session backlog), feat-never-silent D-1 / D-2, feat-instagram-dm-sending P120 / P202 / P264 / P414, fix-instagram-access-wake N1, fix-selection-and-debt's Biome note |
| Branch | feat/instagram-automation |
| Date | 2026-12-03 |

## 2. Goal and scope

**Goal:** six confirmed problems fixed and the small debt cleared, with no route, table or answer-shape change.

**Today:**

| Item | What happens | Where |
| --- | --- | --- |
| P414 | `app.instagram_send_day_counts` is never deleted; the repository's TSDoc says it is "deleted by age with the month counts". Only `readToday` reads it. The RLS policy already carries the `app.global_retention_cleanup` arm, and `idx_instagram_send_day_counts_day` exists | `app-table-clean-up.processor.ts` (lists `app.message_month_counts` only), `instagram-send-day-count.repository.ts:34`, `migrations/20261124143012_app_instagram_sending.sql:153,170,334` |
| D-1 | Route 165's `readFailure` maps `login_expired`, `account_not_shared`, `access_off` and the unavailable groups; `conversation_owned_elsewhere` (100 / 2534037) falls through, so the routing fact is not recorded | `instagram-conversation-message.service.ts:1690` (the send core records it at `instagram-send-core.service.ts:2291`) |
| D-2 | `reconcileOptionalAndExtraWebhookFields` re-asks every missing optional field on each 10-minute check, even one Meta refused — up to 144 calls per account per day | `instagram-account-tasks.processor.ts:887` |
| P120 | The profile read asks Meta for `id,username,name,profile_picture_url,followers_count,follows_count,media_count,biography,website`; `account_type` and `is_private` are never filled, yet the account answer returns them (`null` / `false`) | `meta-graph.client.ts:101`, `instagram-account.serializer.ts:45` |
| P264 | A hello tap that overtakes its send result is kept (`hello_tapped`, applied once by the result); a follow or "any" tap that overtakes its result is `ignored` — she gets no next step | `automation-run.service.ts:1773–1805`; oxak decision P264 |
| Debt | 5 Biome warnings (`automation-outcome.repository.ts:89,90` `useTemplate`; `automation.schema.ts:242` length; `instagram-webhook-intake.processor.ts:1239` and `rls-matrix.helper.ts:363` complexity); N1 null `not_before` ordered last in `listWaitingFastMessages`; P202 the `lav` → `lavender` expand triggers and `tenancy.fn_chip_tone_lavender` still installed | as named; `migrations/20261124062834_tenancy_chip_tone_lavender.sql` |

**In scope:** the six items ([L-D1](plans/decisions.md)). **Out of scope:** everything else in the 2026-12-03 backlog — recorded
in [plans/pending-and-deferred.md](plans/pending-and-deferred.md); meepzo-fe (L-D2); any route, table or answer-shape change.

## 3. Locked decisions

- L-D1 scope; L-D2 fix, lite, backend only; L-D3 same branch, one push after the freeze, affected tests only — RED.
- L-D4 keep day counts 7 days; L-D5 a refused optional field waits 24 hours (Redis marker); L-D6 `account_type` / `is_private`
  read from Meta where served, else documented as not served; L-D7 the early follow / any tap follows the hello's pattern;
  L-D8 drop the `lav` triggers now (this branch was never released); L-D9 the Biome fixes change no behaviour — AMBER (safe
  defaults; say if you want otherwise).

All in [plans/decisions.md](plans/decisions.md).

## 4. Features and order

Six independent rows, each in its own folder; only R7 depends on the rest. Order by risk, smallest first: R1 → R2 → R3 → R4 →
R6 → R5 (the tap is the one run-engine change, built last so its e2e runs on top of the rest) → R7 (Close).

## 5. ROUTE

| Row | What | Kind | Depends on | Build with | Proves | Status |
| --- | --- | --- | --- | --- | --- | --- |
| R1 | P414: a retention repository deletes `app.instagram_send_day_counts` rows with `day_date` older than `INSTAGRAM_SEND_DAY_COUNT_KEEP_DAYS` (7, L-D4) in batches, under the global-retention scope; the hourly clean-up lists it with its `maxRowsPerRun` and overdue read; the repository TSDoc made true; a unit-db test (old row gone, today kept) | worker | — | `be-workers-events`, `be-rls-tenant-isolation-guard`, `be-test-generator` | AC-1 | done |
| R2 | D-1: route 165's `readFailure` records the routing fact on `conversation_owned_elsewhere` through the same `recordRoutingOwnedElsewhere` port the send core uses (wired in `app.container.ts`), best effort — the answer is unchanged; an integration test with Meta refusing 100 / 2534037 | service | — | `be-change-completeness-guard`, `be-test-generator` | AC-2 | done |
| R3 | D-2: when Meta refuses an optional webhook field, a per-account, per-field Redis marker (24 h, L-D5) stops it being re-asked until the marker ends; without Redis the check asks as today (fail-open); unit tests for refused → skipped → asked again after expiry | worker | — | `be-workers-events`, `be-production-hardening-guard`, `be-test-generator` | AC-3 | done |
| R4 | P120: check Meta's IG User fields (Graph v27.0) for `account_type` / `is_private` under our login (L-D6). Served → add them to the profile read and store them. Not served → keep the answer shape; the serializer's TSDoc and the OpenAPI field descriptions say "not served by Meta for this login" (`account_type` `null`; `is_private` `false`, since a professional account is public) | service + docs | — | `be-api-contract-guard`, `be-openapi-multilingual`, `be-tsdoc-export-guard` | AC-4 | done |
| R5 | P264: a follow or "any" tap on a run whose message's send result is still pending is kept as the run's tap event and applied once when the result is saved (the hello's `hello_tapped` / `takeHelloAnswer` pattern, L-D7); a retried event stays `already_handled`; an e2e test drives the tap before the result for both buttons | run engine | — | `be-change-completeness-guard`, `be-test-generator` | AC-5 | done |
| R6 | Debt: the 5 Biome warnings fixed with no behaviour change (L-D9); N1 orders null `not_before` first in `listWaitingFastMessages` with a test; P202 a migration drops the two `lav` triggers and `tenancy.fn_chip_tone_lavender` (L-D8), migration lint clean | refactor + migration | — | `be-db-migration-maintainer`, `be-code-quality-guard`, `be-test-generator` | AC-6 | done |
| R7 | Close: the affected tests, `pnpm validate`, `pnpm tsdoc:check`, migration lint, SonarQube, `plans/acceptance.md`, `AS-BUILT.md`, the test report; done → frozen → one push | verify | R1–R6 | the Close gates | all | open |

## 6. Done when

Every AC in [plans/acceptance.md](plans/acceptance.md) passes, the iteration is frozen and pushed once.

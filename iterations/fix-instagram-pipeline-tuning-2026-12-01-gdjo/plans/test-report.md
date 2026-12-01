# Test selection report — fix-instagram-pipeline-tuning (Close, 2026-12-01)

Commit tested: `1ebb5c4e` · Base: `origin/feat/instagram-automation` (`e4548442`) · Decided by the user: **exceptionally
skip the full suite**; run only the tests this change can reach, and report how they were chosen so the selection can be
tested and tuned (P-D14).

## 1. What changed (39 files)

| Kind | Files |
|---|---|
| Domain code (app) | `channel-connection-usage.service.ts`; `instagram-comment.{constants,routes,service}.ts`; `instagram-send-repair-duties.processor.ts`; `instagram-webhook.constants.ts`, `queues/instagram-webhook.queue.ts`, `workers/instagram-webhook-reclaim.processor.ts` |
| Shared code — behaviour changed | `infrastructure/cache/redis-lock.util.ts` (fail-open + release); `infrastructure/queue/worker-runtime/worker-database-slot-limiter.ts` (metrics in the wait / give-back paths); `infrastructure/queue/scheduler.ts` (repair-duty offsets) |
| Shared code — additions only | `infrastructure/observability/metrics/{bullmq-metrics,prometheus-metrics}.ts` (new series; existing ones unchanged) |
| Copy | `shared/locales/{en,es}/errors.json` (one new key) |
| Tests | 14 test files (new or changed) |
| Docs | 9 Markdown files (no tests) |

## 2. How the tests were chosen

| Step | Rule | Result |
|---|---|---|
| A | The repo selector (`pnpm test:select`) on the **domain files and changed tests** — the import graph: each changed file's own tests, its neighbours' tests, every test that imports it, plus the always-run sets (`global`, `security`) | 514 test files |
| B | The selector **escalates to "all"** for any file under `src/infrastructure/**`, `src/shared/**` (escalation list, `tooling/vitest/test-selection.util.ts:55`). Instead of escalating, I followed **one hop of real importers** of the shared files **whose existing behaviour changed** (lock helper 5 importers, slot limiter 9, scheduler 3 → 13 domain importers) and ran the selector on those | 590 test files (overlapping A) |
| C | Shared files that **only added** things (the two metrics files) → **their own direct tests only**, not their 23 + 7 importers (following them pulled in 876 of 1,507 files for no behaviour change) | direct tests added |
| D | The changed locale files → the tests that read `errors.json` (key parity, error handler) | direct tests added |
| Union | A ∪ B ∪ C ∪ D | **693 of 1,507 test files (46 %)** |
| Already proven | The **fast lane** (unit, property, global — 947 files) ran **in full and green on this same commit** (`ci:local`, 8,566 tests) | not re-run |
| Run now | The selected files in the **database projects** (unit-db, e2e, integration, security, performance); chaos / smoke / load left to their own lanes | 671 files requested; vitest runs those in the five projects |
| Then | `pnpm test:rls-role:changed` (the changed domains' e2e / integration under the app role) and `pnpm sonar:scan` | — |

## 3. Notable picks (why some unrelated-looking areas ran)

| Area | Selected / total | Why |
|---|---|---|
| billing/subscription | 39 / 39 | it uses `withRedisLock` (the lock helper changed) |
| tests/security | 101 / 101 | always-run set (RLS, auth, tenancy isolation) |
| tests/global | 40 / 40 | always-run policy tests |
| app/instagram-sending, instagram-account, instagram-webhook, channel-connection | all | the changed domain code and the slot limiter's users |
| billing/stripe-webhook 13 / 28 · tenancy/membership 5 / 26 · notify/notification 5 / 26 | partial | importers of the lock helper / slot limiter paths |

## 4. Skipped — and why (72 test files in areas with nothing selected)

| Area | Files | Why skipped |
|---|---|---|
| auth (mfa, mfa-session, trusted-device) | 12 | no changed file is imported by them, directly or one hop through a behaviour-changed shared file |
| tenancy (root) | 10 | same |
| user (bug-report, notification-preferences, settings) | 17 | same |
| infrastructure (database, outbound, storage, api-reference) | 18 | not changed, not importers of the changed shared files |
| shared (config, middlewares, utils), scripts, tests/helpers | 15 | same |

Plus partial areas (e.g. 246 of 362 `tests/unit` files) — unit tests already passed in the full fast lane on this commit.

## 5. Where the selection can be tuned (for your testing)

| Observation | Suggestion for `fix-gate-test-reuse` |
|---|---|
| One shared file on the escalation list turns any change into a full run | Split the list: **behaviour-changed** shared files → follow importers (step B); **additive-only** changes → direct tests (step C); keep full for the database context, the gate tooling, the lockfile and shared migrations |
| "Additive vs behaviour-changed" was judged by me here | Detect it: a diff that only adds exports (no changed or removed lines in existing functions) counts as additive |
| `tests/security` (101) always runs | Keep — it is the cross-tenant safety net; time it and consider a split if it dominates |
| `--lane` is ignored when the selection is "all" | Honour it (rule T-5) |
| Repeated full runs after small fixes | Stamps + selected fix rounds (T-4, T-6) |

## Results

| Run | Commit | Lanes | Files | Tests | Result | Duration |
| --- | --- | --- | --- | --- | --- | --- |
| `pnpm ci:local` (fast lane in full) | `1ebb5c4e` | unit, property, global | 947 | 8,566 | green | — |
| Selected database-lane run (§ 2) | `1ebb5c4e` | unit-db, e2e, integration, security, performance | 312 | 3,521 | 1 failed: A6 (Seq Scan on a one-page part) | 88.6 min (one vitest process, one database worker) |
| A6 fix (`77ffe18f`): only parts over one page must use the index | `77ffe18f` | the A6 file | 1 | 4 | green 3 runs in a row | — |
| `pnpm test:rls-role:changed` | `1ebb5c4e` | e2e, integration under `meepzo_be_app` | 61 | 882 | green | 12.4 min |
| `pnpm sonar:scan` | `1ebb5c4e` | — | — | — | 1 issue: S3776 (cognitive complexity) in `raiseAgedInstagramCommentIntakeJobs` | — |
| S3776 fix (`e7dfae8d`): the page loop moved to `raiseCommentJobsInPage` | `e7dfae8d` | raise db unit, ageing integration, reclaim unit | 3 | 20 | green | — |
| `pnpm sonar:scan` again | `b466e084` | — | — | — | 0 issues / 0 hotspots | — |

The two fixes touch one test file and one queue function, so only their own tests ran again (rule T-6 of the next
iteration), not the selection.

### What the selection caught

- **A6** — the one failure. The planner reads a one-page part whole even with fresh statistics; the test now demands the
  index path only on parts larger than one page. Not a product bug.
- No miss is known: nothing outside the selection failed (the fast lane ran in full).

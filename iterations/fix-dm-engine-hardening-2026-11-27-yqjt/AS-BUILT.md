# fix-dm-engine-hardening-2026-11-27-yqjt — as built

Baseline: none · KICKOFF.md approved 2026-11-27 (D35) · implementation started 2026-11-27 · branch `feat/instagram-automation`,
nothing committed or pushed until the owner says so (D4, kickoff choice 2026-11-27).

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | See it: backlog-age gauges per duty, D14 alerts, duplicate metric, canary (K3, WC-1, WC-2) | `repair_duty_seconds_behind{duty}` gauge (seconds since the duty last caught up, per process) fed by `recordRepairDutyRound` through `trackRepairDutySecondsBehind`; `duplicate_delivery_total{net}` counter + `recordDuplicateDelivery` (incremented from R8); the tiered PromQL alerts in `docs/deployment/runbooks/observability.md` › Tiered backlog alerts | (1) K3 was partly built: `repair_duty_backlog` / `repair_duty_round_seconds` already existed, so R1 adds only the age gauge. (2) The canary moved to R8b. (3) No new env flag: metrics are read-only telemetry, and `BACKLOG_ALERTS_ENABLED` lands with R2 | the plan misread K3; the canary needs the final send core | [D36](plans/decisions.md), [D37](plans/decisions.md) | 96e1602 (local, D43) | 2026-11-27 · owner · reviewed before 96e1602 |
| R2 | The 7 env flags + the layer global test + the enqueue-backed global test (K1, K2) | `DIRECT_MESSAGE_ENGINE_STEP_VARS` in `env-schema.ts` (7 `booleanString('false')` flags, in `ENV_VAR_REGISTRY` and the schema shape); `.env.example` sets all 7 `true`; `src/tests/setup.ts` sets them `true`; `docs/reference/env-catalog.md` regenerated. `layer-boundary.global.test.ts` + 2 tests: shared infrastructure never runtime-imports a domain outside 9 listed composition roots, and every listed root still does (the list stays honest) | (1) The layer rule is a **ratchet with an allow-list**: 9 infrastructure files already import domains at runtime (queue registration, scheduler, catalog, health, DLQ replay and auto-retry, commit dispatch, connection budget), so "L1 never imports app" can't hold absolutely today. (2) The enqueue-backed test moved to R12 | plan K1 assumed a clean L1; the enqueue test would fail until R11–R12 | [D39](plans/decisions.md) | 96e1602 (local, D43) | 2026-11-27 · owner · reviewed before 96e1602 |
| R3 | Billing period read: `readQuotaPeriod`, roll-forward, Free period, trial → paid carry; RC-2 (§ 1 BPC1–BPC3) | `subscription-period.util.ts`: `QUOTA_PERIOD_ANCHOR_STATUSES`, `monthlyQuotaWindow` (reuses `addMonths`), `resolveQuotaPeriod`. `SubscriptionRepository.findQuotaPeriodSubject` (creation time, the DB clock, the latest cycle-billing subscription). `SubscriptionService.readQuotaPeriod` (verified scope, `NotFoundError('Organization')`). 9 unit tests + a 4-case DB test | (1) BP1 rev 2: a monthly window from the period start, not the Stripe period (yearly plans). (2) RC-2's `resets_on` reads the app's month count (`entitlement.service.ts` ← `instagram-sending.service.ts:214`), so it changes in **R4**, when the count switches to this period. (3) BP3 carry-over is the counter's rule, so it's also R4 | a yearly plan would get one 12-month quota; RC-2 has no billing-side date | [D40](plans/decisions.md) | 96e1602 (local, D43) | 2026-11-27 · owner · reviewed before 96e1602 |

## Verification — R1

- `pnpm exec vitest run --project unit src/infrastructure/observability/__tests__/unit/repair-duty-seconds-behind.unit.test.ts`: 4 / 4 passed
- `pnpm exec vitest run --project unit src/infrastructure/queue/worker-runtime src/infrastructure/observability`: 19 files, 108 tests passed
- `pnpm validate`: passed (Biome, typecheck, markdownlint) · `pnpm tsdoc:check`: 0 / 0

## Verification — R2

- `pnpm exec vitest run --project unit src/tests/unit/ci src/shared/config`: 659 passed, 1 skipped
- `pnpm exec vitest run --project global src/tests/global/layer-boundary.global.test.ts`: 6 / 6 passed
- `pnpm env:catalog:check`: in sync · `pnpm validate`: exit 0 · `pnpm tsdoc:check`: 0 / 0

## Verification — R3

- `vitest run src/domains/billing/sub-domains/subscription/__tests__/unit/subscription-period.util.unit.test.ts`: 15 / 15 (the 9 new + 6 existing `addMonths`)
- `vitest run …/subscription-quota-period.db.unit.test.ts`: 4 / 4 (Postgres)
- `vitest run --project unit src/domains/billing`: 493 / 493 · `pnpm typecheck` · `pnpm validate`: exit 0 · `pnpm tsdoc:check`: 0 / 0 · `pnpm tool:sync-env-example`: in sync

## R4 — build plan (in progress; delete when the row is recorded)

**Done so far (green checkpoint, 2026-11-27):** step 1. Migration `20261127100000_app_message_month_counts_period.sql` (rename with an allow-annotation, the day-1 check dropped, the index renamed); the Drizzle schema; every query and test fixture renamed `period_start` (output aliases kept, so calendar behaviour is unchanged). Verified: the 5 month-count suites 22 / 22 (month-edge, hard-cap, clean-up, month-limit e2e, RLS); `pnpm validate` exit 0; `pnpm tsdoc:check` 0 / 0; `pnpm db:migrate:lint` 0 violations.

**Next (design decided while building):** read the period **before** the claim (billing's read opens its own database context, which must never nest inside the claim's transaction, the F3 pool lesson) and cache it per organization in process until `min(period end, now + 5 min)`; pass it into the repository methods; with the flag off, pass nothing (the calendar path).

1. Migration `migrations/<next>_app_message_month_counts_period.sql`: rename `month_start` → `period_start`, drop `chk_message_month_counts_month_start`, rename `idx_message_month_counts_month` → `idx_message_month_counts_period`. The Drizzle schema follows.
2. `MessageMonthCountRepository`: every method takes the period start (a date). With `BILLING_PERIOD_COUNTERS_ENABLED` off, callers pass today's calendar-month start (the old expression); on, billing's `readQuotaPeriod` start. `readMonth` returns `resetsOn` = the period end.
3. Cutover (D8), lazy and idempotent: in period mode, when a period has no rows, `INSERT … SELECT` the rows of the calendar month (organization time zone) containing the period start, `ON CONFLICT DO NOTHING`. It runs only for a period that doesn't begin on the 1st and only when calendar rows exist.
4. The give-back (`instagram-message.service.ts` ~975) subtracts in the period containing `giveBack.claimedAt` (D42).
5. Wire billing's `readQuotaPeriod` through the app's plan-access port (`app-plan-access.ts` / the container). Callers: the send gate (claim), the message give-back, the sending status (RC-1), the month notice, the repair's month wake, the cache key.
6. Notices: dedupe key per (organization, period_start, line) (SN4). Meter cache: a versioned write-through (SN5) — or record as a follow-up if `redis-tombstone-cache.util.ts` needs its own row.
7. Tests: the period read in the gate; a give-back across the boundary; the lazy carry; RC-1 / RC-2 `resets_on`; the flag-off path unchanged; the slot constant pinned.

## Revisions to upcoming rows

- #1 (R1): R1 builds the backlog gauges, the duplicate counter and the tiered alert rules; the canary (WC-2, D36) moves to a new row **R8b — the synthetic canary (dry-run sender, one message every 10 min through claim → send → save, one run through expiry, a last-pass gauge)**, after R8, depending on R8 ([D37](plans/decisions.md))

## Summary

- Planned, not built (deferred — user OK): —
- Built, not planned: —
- Follow-ups for the next iteration: —

## Standing deviations

Baseline none, so the list starts empty.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |

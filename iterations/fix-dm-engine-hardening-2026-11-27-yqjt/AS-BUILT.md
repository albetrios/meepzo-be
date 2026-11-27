# fix-dm-engine-hardening-2026-11-27-yqjt — as built

Baseline: none · KICKOFF.md approved 2026-11-27 (D35) · implementation started 2026-11-27 · branch `feat/instagram-automation`,
nothing committed or pushed until the owner says so (D4, kickoff choice 2026-11-27).

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | See it: backlog-age gauges per duty, D14 alerts, duplicate metric, canary (K3, WC-1, WC-2) | `repair_duty_seconds_behind{duty}` gauge (seconds since the duty last caught up, per process) fed by `recordRepairDutyRound` through `trackRepairDutySecondsBehind`; `duplicate_delivery_total{net}` counter + `recordDuplicateDelivery` (incremented from R8); the tiered PromQL alerts in `docs/deployment/runbooks/observability.md` › Tiered backlog alerts | (1) K3 was partly built: `repair_duty_backlog` / `repair_duty_round_seconds` already existed, so R1 adds only the age gauge. (2) The canary moved to R8b. (3) No new env flag: metrics are read-only telemetry, and `BACKLOG_ALERTS_ENABLED` lands with R2 | the plan misread K3; the canary needs the final send core | [D36](plans/decisions.md), [D37](plans/decisions.md) | 96e1602 (local, D43) | 2026-11-27 · owner · reviewed before 96e1602 |
| R2 | The 7 env flags + the layer global test + the enqueue-backed global test (K1, K2) | `DIRECT_MESSAGE_ENGINE_STEP_VARS` in `env-schema.ts` (7 `booleanString('false')` flags, in `ENV_VAR_REGISTRY` and the schema shape); `.env.example` sets all 7 `true`; `src/tests/setup.ts` sets them `true`; `docs/reference/env-catalog.md` regenerated. `layer-boundary.global.test.ts` + 2 tests: shared infrastructure never runtime-imports a domain outside 9 listed composition roots, and every listed root still does (the list stays honest) | (1) The layer rule is a **ratchet with an allow-list**: 9 infrastructure files already import domains at runtime (queue registration, scheduler, catalog, health, DLQ replay and auto-retry, commit dispatch, connection budget), so "L1 never imports app" can't hold absolutely today. (2) The enqueue-backed test moved to R12 | plan K1 assumed a clean L1; the enqueue test would fail until R11–R12 | [D39](plans/decisions.md) | 96e1602 (local, D43) | 2026-11-27 · owner · reviewed before 96e1602 |
| R3 | Billing period read: `readQuotaPeriod`, roll-forward, Free period, trial → paid carry; RC-2 (§ 1 BPC1–BPC3) | `subscription-period.util.ts`: `QUOTA_PERIOD_ANCHOR_STATUSES`, `monthlyQuotaWindow` (reuses `addMonths`), `resolveQuotaPeriod`. `SubscriptionRepository.findQuotaPeriodSubject` (creation time, the DB clock, the latest cycle-billing subscription). `SubscriptionService.readQuotaPeriod` (verified scope, `NotFoundError('Organization')`). 9 unit tests + a 4-case DB test | (1) BP1 rev 2: a monthly window from the period start, not the Stripe period (yearly plans). (2) RC-2's `resets_on` reads the app's month count (`entitlement.service.ts` ← `instagram-sending.service.ts:214`), so it changes in **R4**, when the count switches to this period. (3) BP3 carry-over is the counter's rule, so it's also R4 | a yearly plan would get one 12-month quota; RC-2 has no billing-side date | [D40](plans/decisions.md) | 96e1602 (local, D43) | 2026-11-27 · owner · reviewed before 96e1602 |
| R4 | Month counts by period + cutover + give-back to the stored bucket + notice dedupe + meter cache; RC-1 (§ 6 SN1–SN5, SNC1–SNC2, WC-3, WC-4) | Migration `20261127100000_app_message_month_counts_period.sql` (`month_start` → `period_start`, the day-1 check dropped, the index renamed; D41). `MessageQuotaPeriodKey`; the repository's read / add / give-back take an optional period (absent = the calendar path), and `carryCalendarMonthInto` is the lazy, idempotent cutover (D8). `MessageMonthCountService.readMonthPeriod` (billing's `readQuotaPeriod`, flag-gated, cached in process until the period ends or 5 min). The send core reads the period before the claim and passes it to the gate and to its give-back (D42). The notice and the weekly summary read it before their units. The month-wake duty hands every `plan_limit` holder to the wake task in period mode. Wired through `AppContainerDependencies.quotaPeriodReader` | (1) **WC-3 is lazy, not a one-time job**: the first period-mode read or add of a period carries its calendar month's slots, once. (2) **SN4 needed no code**: the notice's dedupe key already uses the count's start, now the period start. (3) **SN5 moves to R6**, where the versioned write-through (K10) is built; until then the meter keeps its tombstone (correct, only colder). (4) RC-1 / RC-2 `resets_on` = the period end as a **UTC date** (BP4 said the organization's time zone for display; AMBER, D45). (5) The month wake lists every holder in period mode; the task decides | a one-time job would need a per-organization billing read across tenants; K10 is R6's helper; one period key per UTC date | [D41](plans/decisions.md), [D42](plans/decisions.md), [D45](plans/decisions.md) | local commit below (D43) | — (/goal: reviewed at Close) |
| R5 | Delta counters: the L1 helper, `app.contact_tag_count_deltas`, the fold duty with the drift recount (§ 4 CT3–CT5, WC-5; revised → AS-BUILT #4) | Migration `20261127110000_app_contact_tag_count_deltas.sql` (FORCE RLS, organization policy + the retention read arm, two indexes) + `contact-tag-count-delta.schema.ts`. `ContactRepository.applyTagCountDeltas` appends behind `BILLING_PERIOD_COUNTERS_ENABLED`; `foldTagCountDeltas` (one `DELETE … RETURNING` statement: sum, update never below zero, insert positives, then drop zeros); `recountOneTagCount` (live contacts minus pending deltas); `listOrganizationsWithTagCountDeltas` + `createRetentionContactRepository`. Duty `repair-tag-count-fold` (`contact/workers/contact-tag-count-fold.processor.ts`) on `runRepairDutyPieces`, registered with the repair duties (ungated). Tests: the fold DB test (append and fold once, zero clean-up, two opposite swaps commit at once, drift recount); the 5 tag-count tests fold before reading (counts lag ≤ 1 min by design, CT4) | (1) **No separate L1 "delta counter" helper**: the fold is one SQL statement specific to the counts table, so a generic helper would only wrap it (K11 partly unneeded). (2) **`app.automation_count_deltas` dropped** (D46). (3) The segment count's "add unfolded deltas" (CT4) isn't needed: segment counts read contacts' tags, not `contact_tag_counts` | the shards already solve automation counts; a single-use helper is premature | [D46](plans/decisions.md) | local commit below (D43) | — (/goal: reviewed at Close) |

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

## R6 — build plan (in progress; delete when the row is recorded)

Done so far: `writeThroughVersionedCacheEntry` (K10, Lua compare-and-set with a `:version` key) + its Redis
integration test; `ChannelConnectionUsageMeter` (edge flush at 80 / 95 % or every 10 s, per-organization call
shares, the top-caller brake) + its unit test. Next:
1. `meta-graph.client.ts` `finally`: report usage without awaiting it (`void …catch`), so Meta's id is never
   held behind a usage write (F3).
2. `channel-connection-usage.service.ts`: one meter per process; the recorder writes Postgres + the versioned
   cache only when `shouldFlush` (version = the reading's time), never tombstones; app-wide usage the same way
   (`appUsageStore` on flush, `meter.recordAppUsage` always); every call `meter.recordCall`;
   `readConnectionUsage` merges the process's latest local reading and applies `meter.isBraked` (at least
   `slow`). Behind `BILLING_PERIOD_COUNTERS_ENABLED` (step 1).
3. Month meter (SN5, D45): stop tombstoning on every claim and give-back; TTL-only (≤ 60 s) behind the same
   flag — the cap stays exact in Postgres.
4. Segment count (BC4, D47): cache the inline result; a `SET NX PX` lease so one viewer recounts at a time;
   others get the existing `is_counting: true`. No route change.
5. Tests per piece; then validate, TSDoc, the fast lane, and the R6 AS-BUILT row; commit locally with R4 + R5.

## Verification — R4, R5

- Period mode: `message-month-count.period.db.unit.test.ts` 5 / 5 · `message-month-count.service.period.unit.test.ts` 4 / 4 · `instagram-sending-repair.month-wake-period.unit.test.ts` 2 / 2 · `contact-tag-count-fold.db.unit.test.ts` 4 / 4.
- Calendar-pinned suites (flag off on purpose — their factories write calendar-month rows): the month-limit e2e, the sending notices and routes integration. The entitlements integration asserts the period-mode `resets_on` (RC-2).
- `vitest run src/domains/app/sub-domains/instagram-sending src/domains/billing …`: 1,078 → all green after the test updates (74 / 74 on the rerun of the affected suites); `vitest run src/domains/app/sub-domains/contact …`: 236 / 236.
- Fast lane (`--project unit --project property --project global`): 8,047 passed; the 5 pinned-count failures fixed (`EXPECTED_FORCE_RLS_TABLES` + the scheduler's duty list, 61 schedules, `INSTAGRAM_SENDING_REPAIR_CONCURRENCY` 17); `src/tests/unit/infrastructure/queue` + `database` 302 / 302.
- `pnpm validate` exit 0 · `pnpm tsdoc:check` 0 / 0 · `pnpm db:migrate:lint` 0 violations.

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

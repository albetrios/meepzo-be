# change-instagram-ux-polish-2026-11-30-omdr — as built

Baseline: none · KICKOFF.md approved 2026-11-30 ([U-D20](plans/decisions.md)) · built under the user's go (2026-11-30):
every row runs on, each reviewed at Close; commits stay local until the freeze ([U-D1](plans/decisions.md)).

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | § 1 Month-limit copy, MLC1–MLC3: route 75's month refusal and route 32's `month_limit_reached` item name `resets_on`; route 32's `409 automation_not_ready` gains a top-level `resets_on`; the field notes corrected | As planned. MLC1: `buildPlanRefusal` (`billing/sub-domains/entitlement/entitlement-refusal.util.ts`) passes `{ resets_on }` to `errors:messageMonthLimitReached`. MLC2: `AutomationMonthLimitPort` (`automation.types.ts`) is now `readMonthLimitReached` (the month count's existing read); go-live's item carries `messageParams: { resets_on }` and the refusal `withFields(monthLimitRefusalFields(problems))` (`automation.service.ts`) — `resets_on` only when that item is listed. Copy `en` then `es`, both keys, exactly as ML2/ML3. MLC3: the two field notes (`entitlement-refusal.util.ts`, `app.error.ts` `APP_ERROR_FIELD_KINDS`), the mirror row in `docs/reference/api/response-codes.md`, and routes 75 and 32's OpenAPI descriptions | none from routes-final. Left open there and decided here: (1) the top-level `resets_on` is taken from the listed item's own params, so the two never differ; (2) the container wiring needs no edit — `createAppContainer` already passes `messageMonthCountService`, which has `readMonthLimitReached`; only the port type changed | (1) one source for the date; (2) reuse before create | [U-D11](plans/decisions.md), [U-D14](plans/decisions.md) | `3a3e0dde` (local) | — |
| R2 | § 2 Instagram insight, ISC1–ISC5: Meta's insights refusal recorded on the account (WC-1), route 153 then says reconnect (shape unchanged), both reconnect writes clear the account's list, the hourly sweep skips a refused account (WC-2), the account's missed days filled inside its daily task (WC-3) | As planned. ISC1: `ChannelAccountService.recordFeaturePermissionRefused` (feature → `CHANNEL_FEATURES[feature].permission`, one unit) over `ChannelAccountRepository.recordPermissionRefused` — one guarded `UPDATE` of the live account: `scopes = array_remove(coalesce(scopes, <its connection's scopes>), permission)`, `scopes_read_at = now()`, only `WHERE scopes IS NULL OR permission = ANY(scopes)`; the snapshot's post-read and account-read refusals call it in the task's database slot (`InstagramInsightSnapshotServices` picks it), outcome still `skipped · permission_not_granted`; code 190 still `markAccountBroken`. IS2: no change to the read; route 153's OpenAPI description names the refusal and the reconnect (K1). ISC2: `upsertConnected` and `attachToConnection` set `scopes`, `scopes_read_at` to null; both schema notes rewritten (`channel-account.schema.ts`). ISC3: `listConnectedForInsightSnapshotSweep` joins the account's connection and requires `'instagram_manage_insights' = ANY(coalesce(account.scopes, connection.scopes))`. ISC4: after `storeSnapshots`, `catchUpMissedDays` — `InstagramInsightService.listAccountMissedDays` (repository `listOrganizationDayBounds`, `listAccountSnapshotDates`, `findOldestAccountSnapshotDate`) gives the window's holes later than the oldest account snapshot; each day: `readUsagePercent` ≥ `INSTAGRAM_INSIGHT_CATCH_UP_USAGE_STOP_PERCENT` (80) → stop, then `readAccountInsights` with the day's `since`/`until`, empty answer → nothing stored, else `recordSnapshot` (account, `demographics` null) in its own unit; `INSTAGRAM_INSIGHT_CATCH_UP_DAYS = 7`; the handler's and the result's notes rewritten ("a day still missing is a gap" gone). Overviews `instagram-insight.overview.md`, `channel-account.overview.md` | none from routes-final. Left open there and decided here: (1) a refusal on the catch-up's own account read is recorded too, a 190 there breaks the account, Meta down / busy / a refused metric stops the catch-up — the day's rows stay stored; (2) the missed days are read oldest first; (3) the window and each day's bounds come from SQL in the organization's time zone (days 1–7 back, a clock-change day keeps its length); the oldest-day read is an index-ordered `LIMIT 1` with no `snapshot_date` bound (it is the account's oldest), the window's stored-day read names `snapshot_date` (pruned); (4) the 80 % line is the missed-comment look's constant (`INSTAGRAM_MISSED_COMMENT_ROUND_USAGE_STOP_PERCENT`, K5) read through `readUsagePercent`, before every catch-up day; (5) the `taken` result gains `filledDayCount`; logs `app.instagram_insight.permission_refused` (`isRecorded`) and `…catch_up_stopped` (reason, day, count) — ids only; (6) the refusal write is generic by feature (a feature without a permission writes nothing) and skips a revoked account; (7) the `scopes_read_at` note reads "when the account's permissions were last learned (…)" — § 2.3's "when Meepzo last learned" without the product name, which the project-identity gate refuses in source | (1) WC-1 says "on the account read or a post read", and the catch-up is an account read; (2) the day leaving the window soonest gets its try first; (3) K4, one source of the organization's day; (4) reuse before create; (5) the outcome log shows the fill; (6) one guarded write per refusal; (7) `tool:generate-project-identity --check` | [U-D7](plans/decisions.md), [U-D8](plans/decisions.md), [U-D15](plans/decisions.md) | `feat(app): ux-polish R2` (local — its sha filled at Close) | — |
| R5 | § 5 Instagram media — paced live reads, MDC1–MDC2: routes 13, 14 and 181 record Meta usage and wait on the pace (`503 instagram_unavailable` + `Retry-After`, no Meta call); a failing usage read fails open | As planned. MDC1: `InstagramMediaUsagePort` (`instagram-media.types.ts`, a `Pick` of `ChannelConnectionUsageService` — `readConnectionUsage`, `buildUsageRecorder`) is the media service's fourth constructor port, wired in `createInstagramMediaAndErasureServices` with `sending.channelConnectionUsageService` (MD4). `readLivePage` now runs `assertPaceAllowsRead` — the one usage read over the account's Instagram user id and its business id, `wait` → `instagramUnavailableError(seconds to waitUntil)` — then passes the connection's recorder to the three readers (MD2, MD3). OpenAPI descriptions of routes 13, 14 (`instagram-media.routes.ts`) and 181 (`instagram-mention.routes.ts`, description text only) name the pace wait and the usage record. Overview `instagram-media.overview.md` updated | none from routes-final. Left open there and decided here: (1) the pace check runs after the reconnect and configuration checks, right before the call — a connection with no public id (gone) reads no pace and gets no recorder, as `readSendPace` reads `normal`; (2) `Retry-After` = `ceil` seconds to Meta's time, at least 1, else the outage window — the comment writes' arithmetic; (3) the fail-open log is `warn` with the connection's public id and the error's name only (K6); (4) the test stub for suites that never read live, `createIdleInstagramMediaUsagePort`, lives in the existing `instagram-account/__tests__/factories/instagram-account.factory.ts` | (1) the senders' semantics; (2) one wait answer for one wait; (3) no text in logs; (4) reuse before create | [U-D13](plans/decisions.md), [U-D18](plans/decisions.md) | `feat(app): ux-polish R5` (local — its sha filled at Close) | — |

### R1 verification

- `pnpm exec vitest run` broadcast integration + automation integration + `entitlement-refusal.util.unit` + `broadcast.service.unit` → 4 files, 68 tests passed. New: route 75 in calendar counting (`resets_on` the next 1st, `en` and `es` detail naming it) and billing-period counting (a period anchored on the 15th — `resets_on` the period's end, the detail naming it); route 32 the same pair (item message and top-level `resets_on`, `en` and `es`); the existing route 75 limit test asserts the new detail.
- Existing tests of everything touched: `src/tests/global` + automation, broadcast and entitlement unit dirs → 62 files, 357 tests passed; `instagram-month-limit.e2e` + `entitlements.integration` → 2 files, 10 passed; `error-handler.middleware.unit` + `app.error.unit` → passed.
- `pnpm validate` green (Biome, typecheck, markdown lint); `pnpm tsdoc:check` 0/0; `pnpm docs:all` regenerated; `pnpm routes:catalog:check` in sync (no route added — K1).
- Acceptance: BRIEF-1, AC-1.1 (route 75, both modes), AC-1.2 (route 32 item + field), AC-1.3 (`es` rendered on both).
- Follow-up (outside R1's routes, not changed): other notes still say `resets_on` is "the 1st of next month" — route 64's description (`instagram-sending.routes.ts`), `GET /billing/entitlements`' description and `entitlement.types.ts`, `message-month-count.repository.ts`'s `resetsOn` note.

### R2 verification

- New: `instagram-insight-snapshot.integration.test.ts` (6 tests, the app container's services, fake Meta reads, nock
  login) — AC-2.1 the refusal recorded once (the list = the connection's minus the permission, `scopes_read_at` set; a
  repeat returns `false` and leaves `scopes_read_at`; the next task makes no Meta call) and route 153's `insights`
  `{ is_allowed: false, permission_not_granted, instagram_manage_insights, fix: reconnect }`, `scopes_source: account`;
  AC-2.2 the real sweep (`runInstagramInsightSnapshotSweepJob`) lists and tasks only the granted account; AC-2.3 a
  reconnect (routes 40, 2) without the permission → `scopes` null, still reconnect; with it → allowed; AC-2.4 a 190
  breaks the account (`error`, no refusal written) and another organization's account keeps `scopes` null; AC-3.1–3.3
  the holes 7, 6, 5, 3 and 2 days back read after yesterday, oldest first, day 3's empty answer stores nothing, days
  before the window and before the first snapshot never read, a second task the same day `already_taken`, route 185's
  series shows the filled day and not the empty one; no first snapshot → no past read.
- Unit `instagram-insight-snapshot.processor.unit.test.ts` (17): the refusal recorded on a post read and on the account
  read, 190 → broken without a refusal, the catch-up's order, bounds, no posts / audience, the empty day, the 80 % stop,
  no read without a hole, a refusal / 190 / outage ending the catch-up with the day's rows kept. DB unit
  `instagram-insight.schema.db.unit.test.ts` (7): the sweep's permission filter (the account's list over the
  connection's), the window's bounds, stored days and oldest day. `channel-account.integration.test.ts`: a pick bringing
  the row back clears `scopes` / `scopes_read_at`.
- Existing tests of everything touched: `instagram-account` (insight, media, comment, mention, settings …),
  `channel-account`, `channel-connection`, `src/tests/global`, the reconnect-flow e2e and the webhook worker unit → 122
  files, 1228 of 1229 passed; the one failure is R5's route 181 usage-record assertion
  (`instagram-media.integration.test.ts:692`), which passes alone and in a 10-file run (93 tests) — a load-timing flake
  of the usage write, outside R2's code (open for Close).
- App role (`pnpm test:rls-role` with the insight and channel-account integration dirs and the reconnect-flow e2e) →
  5 files, 51 tests passed.
- `pnpm validate` green (the two Biome notes are `createAppContainer`'s length and an analytics `useTemplate` info, both
  there before); `pnpm tsdoc:check` 0/0; `pnpm docs:all` regenerated (route 153's description); `pnpm
  routes:catalog:check` in sync (no route added — K1). No migration (§ 2.3).
- Acceptance: BRIEF-2 (AC-2.1–AC-2.4), BRIEF-3 (AC-3.1–AC-3.3). ISQ1 (owner test NO1, a past day's read) stays open —
  built as "yes"; `INSTAGRAM_INSIGHT_CATCH_UP_DAYS = 1` turns the catch-up off.
- For Close: after a refusal routes 185–187 answer empty data with `insights_status: permission_not_granted` (their
  existing feature check, unchanged by § 2) — the stored numbers are hidden until a reconnect grants the permission.

### R5 verification

- `pnpm exec vitest run` the `instagram-media` sub-domain (unit + integration) + the `instagram-mention` sub-domain → 8 files, 115 tests passed. New integration (routes 13, 14, 181 each): Meta's `x-business-use-case-usage` header at 96 % is stored on the connection's usage row, the next page answers `503 instagram_unavailable` with `Retry-After` ≤ 300 s (Meta's 5 minutes) and nock sees no call; a `slow` 85 % still reads; another organization's account `404 channel_account_not_found` without a Meta call. New unit: the pace read's asset ids, the recorder passed and fed, a `wait` with and without Meta's time, the fail-open read (AC-7.3), a gone connection.
- Existing tests of everything touched: the media, mention, webhook hygiene / intake and sending-watch database suites, `src/domains/app/__tests__/unit`, the channel-connection suites and `src/tests/global` → 81 files, 659 tests passed (final code state).
- `pnpm validate` green (the one Biome warning is `createAppContainer`'s length, there before this row); `pnpm tsdoc:check` 0/0; `pnpm docs:all` regenerated; `pnpm routes:catalog:check` in sync (no route added — K1).
- Acceptance: BRIEF-7, AC-7.1 (usage recorded on all three), AC-7.2 (wait → 503 + Retry-After, no call), AC-7.3 (fail open).

## Revisions to upcoming rows

- none yet

## Summary

- Planned, not built (deferred — user OK): …
- Built, not planned: …
- Follow-ups for the next iteration: …

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty: Baseline `none`), minus what
this iteration resolved, plus its new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |

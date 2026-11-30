# change-instagram-ux-polish-2026-11-30-omdr — as built

Baseline: none · KICKOFF.md approved 2026-11-30 ([U-D20](plans/decisions.md)) · built under the user's go (2026-11-30):
every row runs on, each reviewed at Close; commits stay local until the freeze ([U-D1](plans/decisions.md)).

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | § 1 Month-limit copy, MLC1–MLC3: route 75's month refusal and route 32's `month_limit_reached` item name `resets_on`; route 32's `409 automation_not_ready` gains a top-level `resets_on`; the field notes corrected | As planned. MLC1: `buildPlanRefusal` (`billing/sub-domains/entitlement/entitlement-refusal.util.ts`) passes `{ resets_on }` to `errors:messageMonthLimitReached`. MLC2: `AutomationMonthLimitPort` (`automation.types.ts`) is now `readMonthLimitReached` (the month count's existing read); go-live's item carries `messageParams: { resets_on }` and the refusal `withFields(monthLimitRefusalFields(problems))` (`automation.service.ts`) — `resets_on` only when that item is listed. Copy `en` then `es`, both keys, exactly as ML2/ML3. MLC3: the two field notes (`entitlement-refusal.util.ts`, `app.error.ts` `APP_ERROR_FIELD_KINDS`), the mirror row in `docs/reference/api/response-codes.md`, and routes 75 and 32's OpenAPI descriptions | none from routes-final. Left open there and decided here: (1) the top-level `resets_on` is taken from the listed item's own params, so the two never differ; (2) the container wiring needs no edit — `createAppContainer` already passes `messageMonthCountService`, which has `readMonthLimitReached`; only the port type changed | (1) one source for the date; (2) reuse before create | [U-D11](plans/decisions.md), [U-D14](plans/decisions.md) | `feat(app): ux-polish R1` (local; sha in R5's record) | — |

### R1 verification

- `pnpm exec vitest run` broadcast integration + automation integration + `entitlement-refusal.util.unit` + `broadcast.service.unit` → 4 files, 68 tests passed. New: route 75 in calendar counting (`resets_on` the next 1st, `en` and `es` detail naming it) and billing-period counting (a period anchored on the 15th — `resets_on` the period's end, the detail naming it); route 32 the same pair (item message and top-level `resets_on`, `en` and `es`); the existing route 75 limit test asserts the new detail.
- Existing tests of everything touched: `src/tests/global` + automation, broadcast and entitlement unit dirs → 62 files, 357 tests passed; `instagram-month-limit.e2e` + `entitlements.integration` → 2 files, 10 passed; `error-handler.middleware.unit` + `app.error.unit` → passed.
- `pnpm validate` green (Biome, typecheck, markdown lint); `pnpm tsdoc:check` 0/0; `pnpm docs:all` regenerated; `pnpm routes:catalog:check` in sync (no route added — K1).
- Acceptance: BRIEF-1, AC-1.1 (route 75, both modes), AC-1.2 (route 32 item + field), AC-1.3 (`es` rendered on both).
- Follow-up (outside R1's routes, not changed): other notes still say `resets_on` is "the 1st of next month" — route 64's description (`instagram-sending.routes.ts`), `GET /billing/entitlements`' description and `entitlement.types.ts`, `message-month-count.repository.ts`'s `resetsOn` note.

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

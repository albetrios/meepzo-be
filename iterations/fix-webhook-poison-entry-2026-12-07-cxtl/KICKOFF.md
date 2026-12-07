# KICKOFF — fix-webhook-poison-entry-2026-12-07-cxtl

## 1. Header

Iteration `fix-webhook-poison-entry-2026-12-07-cxtl` · Process **lite** · Mode initial · Baseline `none` · Intake
mode `brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `2a8fb0b523eb`) · Schema-routes — ·
2026-12-07.

## 2. Goal and scope

A webhook delivery with one entry that always fails to store must still be answered `200`, so Meta stops redelivering
it. Today it never is, and about an hour of failed deliveries ends with Meta unsubscribing the app from that Instagram
account ([BRIEF](intake-files/BRIEF.md) › Why).

- In scope: route 61's store in `instagram-webhook.service.ts` (`receiveDelivery`). An entry stored in a unit of its
  own whose failure carries SQLSTATE class `22` / `23` is given up: a log line, a metric and `refusedEntryCount`. The
  delivery throws only a failure that is not a refusal. Also in scope: the shared class-22/23 check
  (`postgres-error.util.ts`), the new counter (`prometheus-metrics.ts`), `InstagramWebhookDeliveryResult`
  (`instagram-webhook.types.ts`), the TSDoc, the webhook overview, `src/FLOWS.md`, the observability runbook, and the
  regression tests (red today).
- Out of scope: parking the entry for replay (option C), counting redeliveries (option B), the error handler, the
  intake workers, any migration, the frontend ([BRIEF](intake-files/BRIEF.md) › Out of scope).

## 3. Locked decisions

- Option A, narrowed to database refusals, SQLSTATE `22` / `23` ([P-D1](plans/decisions.md)).
- Lite, backend only, on `feat/instagram-automation` ([P-D2](plans/decisions.md)). Commit locally, never push, each
  commit only after the user's OK ([P-D3](plans/decisions.md)).
- The user picks every test run from a numbered table ([P-D4](plans/decisions.md)). The final proof is the automated
  step-8 re-test with a webhook replay, with no real account ([P-D5](plans/decisions.md)).

## 4. Features and order

One flow. R1 (tests, red) → R2 (the fix, green) → R3 (docs) → R4 (close and freeze) → step-8 re-test.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests first, red on today's code. In `instagram-webhook.service.unit.test.ts`: one entry refused (`22P05`) among two good ones → resolves, `refusedEntryCount` 1, `failedEntryCount` 0, the refused log line (no payload text), the metric; the same body again → resolves; a refusal in a multi-entry batch is retried entry by entry first; a refused entry plus a timeout (`57014`) → `503`; an error with no SQLSTATE still rejects (the D53 test kept as it is). In `postgres-error.util` tests: the class-22/23 helper. In `instagram-webhook-metrics.unit.test.ts`: the counter. In `instagram-webhook.integration.test.ts`: route 61 answers `200` for a delivery with a refused entry | change | — | be-test-generator | AC-1–AC-5 | Claude | done |
| R2 | The fix: the shared class-22/23 helper; in `receiveDelivery`, an entry failing in a unit of its own with a refusal is given up (P-D6–P-D8), and only a failure that is not a refusal is thrown (P-D7); `refusedEntryCount` in `InstagramWebhookDeliveryResult`; the counter and its record function; TSDoc with `@remarks` | change | R1 | `/be-build-requirement` (be-change-completeness-guard, be-tsdoc-export-guard, be-production-hardening-guard for the metric) | AC-1–AC-5 | Claude | done |
| R3 | Docs: `instagram-webhook.overview.md` (the failure answers), `src/FLOWS.md` (route 61's flow and metric), `docs/deployment/runbooks/observability.md` (the new counter and what a rise means) | change | R2 | be-overview-doc-maintainer, be-system-narrative-maintainer, be-docs-maintainer | — | Claude | done |
| R4 | Close: the Close gates under P-D4 (picked tests only), `/be-pre-merge-review`, `plans/acceptance.md`, `AS-BUILT.md` summary, `pnpm iteration:test-report`, `done`, then `frozen`; the local commit after the user's OK (P-D3). Then the step-8 re-test on the frozen version (P-D5): the regression test, the webhook replay (P-D10) and the neighbouring tests, each picked | flow | R1–R3 | be-kickoff-iteration › Close | AC-1–AC-6 | Claude | done (revised → AS-BUILT #1; step 8 runs on the frozen version, its evidence in `plans/acceptance.md`) |

## 6. Requirements index

`flow.webhook-refused-entry` (AC-1–AC-6). Each `BRIEF.md` acceptance criterion is one row of
[`plans/acceptance.md`](plans/acceptance.md). There are no tables, routes or background work, so there are no change
files ([P-D11](plans/decisions.md)).

## 7. Open AMBER items

- P-D6: what counts as refused.
- P-D7: the other failure decides.
- P-D8: the log line, the metric and the count.
- P-D9: one shared helper.
- P-D10: how the replay makes Postgres refuse.
- P-D11: no change files.

All are in [`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a: Baseline `none`. This changes the built behaviour of D53 / WH10 ("a store failure propagates; Meta must not get a
`200`"). That still holds for every failure except a database refusal of an entry's own data. Recorded in
`AS-BUILT.md`.

## 9. Definition of done

- Every ROUTE row is `done`.
- `plans/acceptance.md` is filled, AC-6 included.
- `AS-BUILT.md` holds its rows, the test picks and skips (P-D4), and the deviation from D53.
- The picked Close gates are green.
- `plans/test-report.md` and its log row are written.
- Status is `done`, then `frozen`.
- There is one local commit after the user's OK, and nothing is pushed.

## 10. Verification

Brief mode: the `BRIEF.md` acceptance criteria (AC-1–AC-6).

The change touches `src/domains/app/sub-domains/instagram-webhook/`, `src/shared/utils/infrastructure/postgres-error.util.ts`,
`src/infrastructure/observability/metrics/prometheus-metrics.ts` (in `src/infrastructure/`, so it may be on the
escalation list: `pnpm test:select` will say), and docs.

Tests are never run by a fixed list. Each row and the Close list what the change can reach (`pnpm test:select`, the
Close gates) in a numbered table, and only the user's picks run (P-D4). The new cases are shown red on the old code,
then green. The Close writes `pnpm iteration:test-report`.

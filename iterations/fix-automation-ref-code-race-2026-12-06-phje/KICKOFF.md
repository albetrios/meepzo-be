# KICKOFF — fix-automation-ref-code-race-2026-12-06-phje

## 1. Header

Iteration `fix-automation-ref-code-race-2026-12-06-phje` · Process **lite** · Mode initial · Baseline `none` · Intake
mode — (no drop: the B-06 bug report, recorded in [decisions](plans/decisions.md)) · Schema-routes — · Intake hash — ·
2026-12-06.

## 2. Goal and scope

B-06: two automation saves racing on one `ref_code` on one account answer `409 automation_ref_code_exists` instead of
a 500 that goes to Sentry.

- In scope: the automation service's three writes that carry a `ref_code` — create (given code or generated
  `link-xxxx`), update, duplicate (generated `<base>-xxxx`) — catching a unique violation of the account ref-code index
  only; one new message key (en + es); TSDoc; the error-reason docs line for `automation_ref_code_exists`; regression
  tests.
- Out of scope: schema, migrations, indexes; the error handler's `POSTGRES_CLIENT_ERRORS` (option B, [R-D1](plans/decisions.md));
  locks (option C); the generated-code retry count; the go-live check `ref_code_taken`; the frontend (it already
  branches on the reason).

## 3. Locked decisions

- Option A — catch only the ref-code index, answer the existing reason ([R-D1](plans/decisions.md)).
- New message without the holder's name for the race ([R-D2](plans/decisions.md)).
- Lite, backend only, `feat/instagram-automation` ([R-D3](plans/decisions.md)); no commit, no push by Claude
  ([R-D4](plans/decisions.md)).
- Every test run is picked by the user from a numbered table ([R-D5](plans/decisions.md)); final proof is the
  automated step-8 re-test, no real account ([R-D6](plans/decisions.md)).

## 4. Features and order

One flow. R1 (regression tests, red) → R2 (the fix, green) → R3 (docs) → R4 (close) → step 8 re-test.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests first: service unit cases — the write rejects with a unique violation of the ref-code index on create, update and duplicate → 409 `automation_ref_code_exists` (`errors:automationRefCodeTaken`); another index's violation is rethrown; plus a database-backed case where the lookup misses a code the account already holds (red today: 500) | flow | — | `/be-build-requirement` (be-test-generator) | AC-1–AC-4 | Claude | done |
| R2 | The fix: a helper in the automation service, like `withTitleRace` in the saved-reply service, wrapping the three writes; the index name as a constant; the new message key in `en` and `es` | change | R1 | `/be-build-requirement` (be-i18n-message-guard, be-tsdoc-export-guard, be-change-completeness-guard) | AC-1–AC-5, AC-7 | Claude | done |
| R3 | Docs: the `automation_ref_code_exists` line in `docs/reference/api/response-codes.md` (also on a lost race, without the name); the route descriptions/OpenAPI only if they list the 409's detail | change | R2 | be-docs-maintainer | AC-5 | Claude | done |
| R4 | Close: Close gates by the user's pick ([R-D5](plans/decisions.md)), `/be-pre-merge-review`, `plans/acceptance.md`, `AS-BUILT.md` summary, `pnpm iteration:test-report`, status `done` → `frozen`; then step 8 (AC-6) | flow | R1–R3 | be-kickoff-iteration › Close | AC-1–AC-7 | Claude | done |

## 6. Requirements index

- `operations.automation-ref-code-race` — a lost ref-code race answers 409 `automation_ref_code_exists` (R1, R2).
- `quality.no-client-error-in-sentry` — the race is a client error: no 500, no Sentry report (R2).

## 7. Open AMBER items

None.

## 8. Standing deviations

n/a — Baseline `none`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled with evidence; the `AS-BUILT.md` summary written (with each
row's picked and skipped tests); the Close gates the user picked green and the skips' risks recorded;
`plans/test-report.md` and its log row written; step 8 passed. No commit, no push by Claude.

## 10. Verification

By the bug fix process v4: the candidate tests come from `pnpm test:select` (the change reaches the automation
sub-domain, `src/shared/locales/`, docs) and the Close gates, shown as a numbered table; only the user's picks run
([R-D5](plans/decisions.md)). The plan touches nothing on the full-suite escalation list (no `src/infrastructure/`,
no middleware, no migration). Pre-commit's `pnpm test:global` is offered but no commit is planned (R-D4). Step 8:
the bug tests, the two-request replay against the running API with the database check, and the neighbouring
automation tests.

# KICKOFF — fix-bad-text-stop-clear-2026-12-06-cupy

## 1. Header

Iteration `fix-bad-text-stop-clear-2026-12-06-cupy` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `b15ecd1ef6c8`) · Schema-routes — · 2026-12-06.

## 2. Goal and scope

B-05: an automation's `bad_text` stop is cleared by any save that re-sends unchanged `steps`. Route 30's update
compares `JSON.stringify(stored.steps) !== JSON.stringify(merged.steps)`
(`src/domains/app/sub-domains/automation/automation.service.ts:527-529`); `jsonb` returns object keys in its own
order while the parsed body keeps the client's, so the same steps re-sent with a rename read as changed. The stop
lifts with the refused text unchanged, Meta refuses it 5 more times, the automation stops again, and the stop notice's
fixed dedupe key (`automation-stopped:<id>:bad_text`, `:1196`) may hide the second notice.

- In scope: a pure `isAutomationStepsChanged({ stored, merged })` in `automation.validator.ts` on
  `isDeepStrictEqual` (`node:util`) — key order ignored, values and array order counted; the service's
  `isStopCleared` calls it; its TSDoc; the regression unit tests.
- Out of scope: schema, migrations, routes, the stop notice's dedupe key, the frontend, a re-test on the real
  Instagram account ([BRIEF](intake-files/BRIEF.md) › Out of scope).

## 3. Locked decisions

- Fix (bug fix process steps 2–3): option A — `isDeepStrictEqual` ([P-D1](plans/decisions.md)), as a pure helper
  in the validator ([P-D2](plans/decisions.md)).
- Lite, backend only, branch `feat/instagram-automation` ([P-D3](plans/decisions.md)); commit locally, never push
  ([P-D4](plans/decisions.md)); the Test selection rule ([P-D5](plans/decisions.md)).

## 4. Features and order

One flow. R1 (tests) → R2 (the compare) → R3 (close and freeze) → R4 (step 8 re-test) → R5 (commit).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests in `automation.validator.unit.test.ts`: the same steps with their keys in another order (a `jsonb`-shaped read) count as unchanged — and their `JSON.stringify` strings differ (the bug's proof); a changed text, value, array order or removed part counts as changed | flow | — | be-test-generator | AC-1–AC-3 | Claude | drafted |
| R2 | The compare: `isAutomationStepsChanged` (validator, TSDoc with `@remarks`) and `isStopCleared: stored.stopped_reason === 'bad_text' && isAutomationStepsChanged(...)` in `updateAutomation` | change | R1 | `/be-build-requirement` (be-tsdoc-export-guard) | AC-1, AC-2, AC-4 | Claude | drafted |
| R3 | Close — the Close gates under the Test selection rule, `plans/acceptance.md`, `plans/test-report.md` (`pnpm iteration:test-report`), `done`, `frozen` | flow | R1, R2 | — | AC-1–AC-4 | Claude | open |
| R4 | Step 8 automated re-test on the frozen version — the bug test, a route-30 save replay through the running API (stop kept on an unchanged re-send, cleared on a changed text, read back from `app.automations`), the neighbouring tests — the user picks | flow | R3 | — | AC-5 | Claude | open |
| R5 | Commit locally (pre-commit runs `pnpm test:global`); no push | flow | R4 | be-before-commit-guard | — | Claude | open |

## 6. Requirements index

`flow.bad-text-stop-clear` (AC-1–AC-5); each `BRIEF.md` acceptance criterion is one row of
[`plans/acceptance.md`](plans/acceptance.md). No table, route or worker change (no change files).

## 7. Open AMBER items

P-D2 (the helper's home) — [`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`. R1 and R2 were drafted before this plan (uncommitted on the branch); the kickoff reviews them
as built and records them in `AS-BUILT.md`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its rows, the tests picked and skipped;
`plans/test-report.md`; Status `done`, then `frozen`; one local commit, no push.

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria. Touches `src/domains/app/sub-domains/automation/` only — nothing on
the escalation list. Tests run only as the user picks them (P-D5); offered: the validator unit (the bug test), the
service unit, the automation integration + the instagram comment-to-DM e2e (the bad_text flow), `pnpm test:global`
(always — the pre-commit hook runs it).

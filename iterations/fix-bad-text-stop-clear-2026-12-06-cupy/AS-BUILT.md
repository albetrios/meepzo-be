# fix-bad-text-stop-clear-2026-12-06-cupy — as built

Baseline: none · KICKOFF.md go (lite) 2026-12-06 · built on `feat/instagram-automation`; commit locally, never push
([P-D4](plans/decisions.md)) · tests only as the user picks them ([P-D5](plans/decisions.md))

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests: reordered keys unchanged (and their `JSON.stringify` strings differ); a changed text, value, array order or part changed | `automation.validator.unit.test.ts` › "isAutomationStepsChanged — the bad_text stop is cleared only by changed steps (B-05)": "answers false for the same steps with their keys in another order (a jsonb read)" (asserts the two `JSON.stringify` strings differ — the bug's proof — and the helper answers unchanged; a `structuredClone` too) and "answers true when a text, a value, an array order or a part changes" (message text, `wait_minutes`, `hello` removed, two messages swapped) | none | — | P-D1, P-D2 | — (one commit at R5) | user (2026-12-06, the plan's go) |
| R2 | `isAutomationStepsChanged` in the validator; `isStopCleared` calls it | `automation.validator.ts:261-275` — `isAutomationStepsChanged({ stored, merged })` = `!isDeepStrictEqual(stored, merged)` (`node:util`), TSDoc with `@remarks`; `automation.service.ts:528-530` — `isStopCleared: stored.stopped_reason === 'bad_text' && isAutomationStepsChanged({ stored: stored.steps, merged: merged.steps })`. The repository's `update` and everything else in the save unchanged | none | — | P-D1, P-D2 | — (one commit at R5) | user (2026-12-06, the plan's go) |
| R3 | Close — the Close gates under the Test selection rule, acceptance, test report, `done`, `frozen` | the user picked static + the automation folder: static clean, `automation/__tests__/**` 9 files 119 / 119; `plans/acceptance.md` AC-1–AC-4 pass; `pnpm iteration:test-report --base HEAD` (`plans/test-report.md` + its row in `docs/reference/testing/test-selection-log.md`), § 7 the pick and the skips; Status `done`, then `frozen` | `ci:local --selected`, `test:rls-role`, `sonar:scan`, `/be-pre-merge-review` not run | the user's pick (P-D5); a one-call change | P-D5 | — (one commit at R5) | user (2026-12-06, the Close pick) |
| R4 | Step 8 automated re-test — the bug test, the route-30 replay, the neighbours as the user picks | the user picked the bug test (33 / 33) and the replay: stop kept on a rename + unchanged steps, cleared on a changed text, read back from `app.automations`; red proof on the old line (stop cleared on the rename) | the neighbouring tests not run | the user's pick (P-D5) | P-D5 | — (one commit at R5) | user (2026-12-06, the step-8 pick) |

## Verification

| # | Test | Command | Result |
| --- | --- | --- | --- |
| 1 | The bug test + the validator suite (picked: #1 of 4, [P-D6](plans/decisions.md)) | `pnpm exec vitest run --project unit src/domains/app/sub-domains/automation/__tests__/unit/automation.validator.unit.test.ts` | **1 file, 33 / 33 passed** (2 new) |
| 2 | Static | `pnpm exec biome check src/domains/app/sub-domains/automation`, `pnpm typecheck`, `pnpm tsdoc:check` | clean (TSDoc 0 / 0) |
| 3 | Close static (picked) | `pnpm lint`, `pnpm typecheck`, `pnpm tsdoc:check`, `pnpm build`, `pnpm validate:domain`, `pnpm docs:lint` | clean |
| 4 | Close tests (picked) | `pnpm exec vitest run --project unit --project unit-db --project integration src/domains/app/sub-domains/automation/__tests__` | **9 files, 119 / 119 passed** |
| 5 | Step 8 (picked) | the bug test; the route-30 replay (`node <scratchpad>/b05/replay.mjs` — fixture by `psql`, sign-in send-code → login → switch-to-organization, GET, PATCH ×2, `app.automations` read back) | **33 / 33**; replay **pass**; on the old line **fail** (the bug reproduced) |

Skipped at R1/R2 (the user's pick), with their risk:

- `automation.service.unit.test.ts` — low: the service change is one call; no suite there covers `updateAutomation`.
- automation integration + instagram comment-to-DM e2e — the route-30 save against a real `jsonb` read is not proven
  until step 8's replay.
- `pnpm test:global` — none for the commit: the pre-commit hook runs it.

## Standing deviations

None. R1 and R2 were drafted before the plan (KICKOFF › 8) and reviewed as built.

## Revisions to upcoming rows

None.

## Summary

The `bad_text` stop now clears only when a save changes the steps by content (`isDeepStrictEqual`), not when the
same steps come back with their keys in another order. Planned and built: R1–R3; nothing deferred. Not run by the
user's pick: the Close's `ci:local --selected` test lanes, the application-role tests, `sonar:scan`,
`/be-pre-merge-review` ([test-report](plans/test-report.md) › 7).

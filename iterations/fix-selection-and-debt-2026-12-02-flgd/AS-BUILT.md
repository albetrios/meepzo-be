# AS-BUILT — fix-selection-and-debt-2026-12-02-flgd

What each ROUTE row of [KICKOFF.md](KICKOFF.md) actually built.

## Rows

| Row | Requirement | What was built | Deviation from the plan | Why | Decisions | Commits | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The escalation narrowed (S-D6) | `ESCALATION_GLOBS` (`tooling/vitest/test-selection.util.ts`) lists `src/shared/` by folder — `src/shared/*`, `config/`, `errors/`, `locales/`, `middlewares/`, `types/`, `utils/` — so `src/shared/constants/**` is judged by the import graph like domain code; the util's TSDoc and `testing-conventions.md` (the escalation list, the push section) say so. Two selector tests: a constants file selects its importer's test and nothing unrelated, a locale and a shared util still escalate; a guard that every current `src/shared/` folder but `constants/` stays listed (a new folder fails it) | none | — | S-D6 | (this row's commit) | — |
| R2 | Selector fixtures | Two recorded fixtures in `tooling/vitest/selector-fixtures.json`: the run engine's `automation-run.service.ts` must select `instagram-next-post-flow.e2e.test.ts` (feat-never-silent's push miss), and `src/shared/constants/instagram.constants.ts` must select the webhook classifier's unit test and the webhook integration test; `pnpm agent-os:check` runs them with the 22 generated ones | none | — | S-D6 | (this row's commit) | — |

## Verification

| Row | Ran | Result |
| --- | --- | --- |
| R1 | `src/tests/unit/tooling` (the selector, pre-push, lanes, stamps, fixtures) | 76 files green (604 tests); typecheck, Biome, markdownlint |
| R2 | `checkSelectorFixtures` (24 fixtures: 22 generated + 2 recorded); `selectTests` for each changed file | no problems. Measured: the constants change now selects **1,230 of 1,533** files (was all) — `instagram.constants.ts` is imported across the app domain, so the saving is small for this file and larger for a narrow constants file; the engine change selects 424, the next-post flow among them (the push miss was a hand-picked set, not the selector) |

## Revisions to upcoming rows

none

## Summary

(written at Close)

## Standing deviations

(written at Close)

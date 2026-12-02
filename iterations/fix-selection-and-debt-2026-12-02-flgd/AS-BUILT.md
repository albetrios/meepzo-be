# AS-BUILT — fix-selection-and-debt-2026-12-02-flgd

What each ROUTE row of [KICKOFF.md](KICKOFF.md) actually built.

## Rows

| Row | Requirement | What was built | Deviation from the plan | Why | Decisions | Commits | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The escalation narrowed (S-D6) | `ESCALATION_GLOBS` (`tooling/vitest/test-selection.util.ts`) lists `src/shared/` by folder — `src/shared/*`, `config/`, `errors/`, `locales/`, `middlewares/`, `types/`, `utils/` — so `src/shared/constants/**` is judged by the import graph like domain code; the util's TSDoc and `testing-conventions.md` (the escalation list, the push section) say so. Two selector tests: a constants file selects its importer's test and nothing unrelated, a locale and a shared util still escalate; a guard that every current `src/shared/` folder but `constants/` stays listed (a new folder fails it) | none | — | S-D6 | (this row's commit) | — |

## Verification

| Row | Ran | Result |
| --- | --- | --- |
| R1 | `src/tests/unit/tooling` (the selector, pre-push, lanes, stamps, fixtures) | 76 files green (604 tests); typecheck, Biome, markdownlint |

## Revisions to upcoming rows

none

## Summary

(written at Close)

## Standing deviations

(written at Close)

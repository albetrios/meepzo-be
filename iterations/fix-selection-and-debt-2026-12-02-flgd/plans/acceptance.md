# Acceptance — fix-selection-and-debt-2026-12-02-flgd

Filled at Close: Result `pass` (Evidence: test file › test name), `partial`, `open` or `deferred`. Source: `intake-files/BRIEF.md`.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 A change to `src/shared/constants/instagram.constants.ts` alone selects its readers, not everything | BRIEF.md | pass | `src/tests/unit/tooling/test-selection.unit.test.ts` › "judges a shared constants file by its importers; a locale or another shared path still runs everything (S-D6)"; measured: the constants change selects 1,230 of 1,533 files (was all), R1 |
| AC-2 A change to `src/shared/locales/**` or another `src/shared/**` path still selects everything; the selector's own tests cover both | BRIEF.md | pass | `src/tests/unit/tooling/test-selection.unit.test.ts` › the same test (a locale and `src/shared/utils/x.util.ts` still run everything) and › "keeps every src/shared folder but constants on the escalation list" (reads the real `src/shared`) |
| AC-3 The selector fixtures pass: the run engine's comment handling selects the next-post flow; a constants change selects its readers | BRIEF.md | pass | `tooling/vitest/selector-fixtures.json` (two fixtures) checked by `checkSelectorFixtures` in `pnpm agent-os:check` — 0 errors, R2 |
| AC-4 The k6 scenario for the four Instagram reads runs green locally at low load and is documented | BRIEF.md | partial | documented (`src/tests/load/k6/README.md`, `docs/reference/testing/load-testing.md`) and the k6 policy tests green; the local run authenticated and stopped in setup — the local demo team has no Instagram account, so the four reads did not run (AS-BUILT R3) |
| AC-5 `createAppContainer` and `getAccountHealth` are under 100 lines with no behaviour change; no new Biome warning; affected tests green | BRIEF.md | pass | both functions under 100 lines, no Biome warning in either file; `pnpm validate` green; the account health / diagnostics tests, app domain wiring and the never-silent + next-post flow e2e green (AS-BUILT R4) |
| AC-6 The migration guidance no longer says a partitioned table cannot take a NOT VALID CHECK | BRIEF.md | pass | `docs/reference/data/migrations.md` › "Partitioned tables — `NOT VALID` CHECKs work, `NOT VALID` foreign keys do not", checked on PostgreSQL 17.10; the lint advice in `lint-migrations.ts` names it (R4) |

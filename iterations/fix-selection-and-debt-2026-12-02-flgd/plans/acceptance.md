# Acceptance — fix-selection-and-debt-2026-12-02-flgd

Filled at Close: Result `pass` (Evidence: test file › test name), `partial`, `open` or `deferred`. Source: `intake-files/BRIEF.md`.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 A change to `src/shared/constants/instagram.constants.ts` alone selects its readers, not everything | BRIEF.md | | |
| AC-2 A change to `src/shared/locales/**` or another `src/shared/**` path still selects everything; the selector's own tests cover both | BRIEF.md | | |
| AC-3 The selector fixtures pass: the run engine's comment handling selects the next-post flow; a constants change selects its readers | BRIEF.md | | |
| AC-4 The k6 scenario for the four Instagram reads runs green locally at low load and is documented | BRIEF.md | | |
| AC-5 `createAppContainer` and `getAccountHealth` are under 100 lines with no behaviour change; no new Biome warning; affected tests green | BRIEF.md | | |
| AC-6 The migration guidance no longer says a partitioned table cannot take a NOT VALID CHECK | BRIEF.md | | |

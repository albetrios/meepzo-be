# Test selection log

One row per frozen iteration, written by `pnpm iteration:test-report <iteration>` at Close (rule T-8). Read it to
tune the selection: a **miss** (a failure a later run caught that this selection skipped) becomes a new rule or an
escalation entry, and a fixture in `tooling/vitest/selector-fixtures.json`; a **waste** (a full run a change could not
need) becomes a narrower rule. Record each rule change here with its evidence. The rules:
[testing-conventions.md › Selecting the affected tests](testing-conventions.md#selecting-the-affected-tests).

| Date | Iteration | Changed files | Selected / total | Mode — why | Checks (scope, duration) | Misses |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-12-01 | `fix-instagram-pipeline-tuning-2026-12-01-gdjo` | 39 | 693 of 1,507 (46 %) | selected by hand (P-D14) — the selector escalated to all on `src/infrastructure/cache/redis-lock.util.ts`; one hop of importers for the 3 behaviour-changed shared files, direct tests for the 2 additive ones ([report](../../../iterations/fix-instagram-pipeline-tuning-2026-12-01-gdjo/plans/test-report.md)) | tests:fast full (`ci:local`) · tests:db-bound selected 88.6 min · rls-role selected 12.4 min · sonar full | none known — A6 failed inside the selection (a test fix, `77ffe18f`) |
| 2026-12-01 | `fix-gate-test-reuse-2026-12-01-spvw` | 28 | all 1,510 | all — package.json is on the escalation list, so everything runs | tests:fast — · tests:db-bound — · rls-role — · sonar — | none known |

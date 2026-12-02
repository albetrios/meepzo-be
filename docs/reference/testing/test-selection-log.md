# Test selection log

One row per frozen iteration, written by `pnpm iteration:test-report <iteration>` at Close (rule T-8). Read it to
tune the selection: a **miss** (a failure a later run caught that this selection skipped) becomes a new rule or an
escalation entry, and a fixture in `tooling/vitest/selector-fixtures.json`; a **waste** (a full run a change could not
need) becomes a narrower rule. Record each rule change here with its evidence. The rules:
[testing-conventions.md › Selecting the affected tests](testing-conventions.md#selecting-the-affected-tests).

| Date | Iteration | Changed files | Selected / total | Mode — why | Checks (scope, duration) | Misses |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-12-01 | `fix-instagram-pipeline-tuning-2026-12-01-gdjo` | 39 | 693 of 1,507 (46 %) | selected by hand (P-D14) — the selector escalated to all on `src/infrastructure/cache/redis-lock.util.ts`; one hop of importers for the 3 behaviour-changed shared files, direct tests for the 2 additive ones ([report](../../../iterations/fix-instagram-pipeline-tuning-2026-12-01-gdjo/plans/test-report.md)) | tests:fast full (`ci:local`) · tests:db-bound selected 88.6 min · rls-role selected 12.4 min · sonar full | none known — A6 failed inside the selection (a test fix, `77ffe18f`) |
| 2026-12-01 | `fix-gate-test-reuse-2026-12-01-spvw` | 46 | all 1,511 | all — the selector's first reason: `.gitignore` is outside the known roots; the change also touches gate tooling (`tooling/vitest/`) and the lockfile, so a full run was due (T-2, G-D9) | tests:fast full 8.3 min · tests:db-bound full 97 min (one 106-min `pnpm test`; the generated report shows 105.9 for both — a stamp's start is the run's) · rls-role full 26.0 min · sonar full 3.4 min, then **reused** by the chain's own scan · the push: Semgrep at push refused a RegExp built from a table name, fixed after the freeze (`859ccf9d`), so pre-push reran the whole unit project (selector code changed since the stamps); the application-role and SonarQube steps were skipped (nothing deployed changed) | none known; the Close audit (G-D15) and `build:check` stops were not selection misses |
| 2026-12-02 | `fix-broadcast-quick-reply-taps-2026-12-01-ucob` | 13 | 420 of 1,511 (28 %) | selected, every run then picked by the user (Q-D5); chaos and smoke skipped by the user — 420 of 1511 test files: e2e 19, integration 70, unit 149, unit-db 18, chaos 8, global 40, performance 6, security 101, smoke 9 | tests:fast — · tests:db-bound selected 47.2 min · rls-role selected 12.9 min · sonar full 2.8 min | none known |

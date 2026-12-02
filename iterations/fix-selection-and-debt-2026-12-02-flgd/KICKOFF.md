# KICKOFF — fix-selection-and-debt-2026-12-02-flgd

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | fix-selection-and-debt-2026-12-02-flgd |
| Process | lite (one plan step, one go) |
| Mode | initial (Baseline none) |
| Intake | brief · 1 received (BRIEF.md) · from scratch · placed 2026-12-02 · Intake hash `c1299c6440ee` · Schema-routes — |
| Sources | feat-never-silent's Close (the test report's tuning note, the selector miss at push, the SQL review, the verifier's Biome note) |
| Branch | feat/instagram-automation |
| Date | 2026-12-02 |

## 2. Goal and scope

**Goal:** a constants change selects its readers instead of every test; today's miss is pinned as a fixture; the new Instagram
reads have a k6 check; two long functions are split and the migration guidance stops teaching a false premise.

**Today:**

| Item | What happens | Where |
| --- | --- | --- |
| Escalation | `src/shared/**` is on `ESCALATION_GLOBS`, so a one-list change to `instagram.constants.ts` ran all 1,533 files at push (~40 min) | `tooling/vitest/test-selection.util.ts:58` |
| Fixtures | `tooling/vitest/selector-fixtures.json` holds no fixture; the next-post flow was missed by a hand-picked set | `tooling/vitest/selector-fixtures.json`, `selector-fixtures.check.ts` |
| k6 | no scenario covers Instagram | `src/tests/load/k6/scenarios/` |
| Debt | `createAppContainer` 144 lines, `getAccountHealth` 115 lines (Biome `noExcessiveLinesPerFunction`); "partitioned (no NOT VALID CHECK)" copied into 10 migration notes, while Postgres accepts NOT VALID CHECKs on partitioned tables (the limit is on foreign keys) | `src/domains/app/app.container.ts`, `instagram-account-health.service.ts`, `docs/reference/data/migrations.md` |

**In scope:** the four items ([S-D1](plans/decisions.md)). **Out of scope:** the silent hooks (S-D4), meepzo-fe (S-D3), editing old
migration files (S-D7), any route, table or user-facing change.

## 3. Locked decisions

- S-D1 items 3–6; S-D2 fix, lite; S-D3 backend only; S-D4 hooks out; S-D5 same branch, one push after the freeze, affected tests
  only — RED. S-D6 narrow `src/shared/constants/**` only; S-D7 correct the guidance, not old files; S-D8 the k6 scenario discovers
  ids — AMBER (safe defaults; say if you want otherwise).

All in [plans/decisions.md](plans/decisions.md).

## 4. Features and order

Four independent rows. R1 before R2 (the fixtures prove R1's narrowing). R3 and R4 touch different folders. Order R1 → R2 → R3 →
R4 → R5 (Close).

## 5. ROUTE

| Row | What | Kind | Depends on | Build with | Proves | Status |
| --- | --- | --- | --- | --- | --- | --- |
| R1 | `src/shared/constants/**` leaves `ESCALATION_GLOBS` and is judged by the import graph (S-D6); the selector's unit tests: a constants file selects its importers' tests, a locale or another `src/shared/` path still selects everything; the selection docs (`testing-conventions.md` › Selecting) and the util's TSDoc | tooling | — | `be-code-quality-guard`, `be-test-generator` | AC-1, AC-2 | done |
| R2 | Selector fixtures: the run engine's comment handling (`automation-run.service.ts`) must select `instagram-next-post-flow.e2e.test.ts`; `instagram.constants.ts` must select the webhook classifier's and the account schema's tests; `pnpm agent-os:check` runs them | tooling | R1 | `be-test-generator` | AC-3 | open |
| R3 | k6 scenario `instagram-reads.js`: login, list accounts → an Instagram account, its comments, a contact; then the comment trace, the contact trace, the diagnostics and the account health with p95 thresholds; skips a read without an id (S-D8); README / load-testing doc entry; one local run at low load | load test | — | `be-structure-maintainer` (k6 path) | AC-4 | open |
| R4 | Debt: `createAppContainer` and `getAccountHealth` split under 100 lines (no behaviour change); `docs/reference/data/migrations.md` gains the partitioned-table rule (NOT VALID CHECK works, NOT VALID FOREIGN KEY does not) and the `add_check_without_not_valid` lint advice names it | refactor + docs | — | `be-change-completeness-guard`, `be-docs-maintainer` | AC-5, AC-6 | open |
| R5 | Close: the affected tests, `pnpm validate`, `pnpm tsdoc:check`, SonarQube, `plans/acceptance.md`, `AS-BUILT.md` (with the meepzo-fe mirror note), the test report; done → frozen → one push | verify | R1–R4 | the Close gates | all | open |

## 6. Done when

Every AC in [plans/acceptance.md](plans/acceptance.md) passes, the iteration is frozen and pushed once.

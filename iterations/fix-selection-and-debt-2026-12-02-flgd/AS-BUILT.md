# AS-BUILT — fix-selection-and-debt-2026-12-02-flgd

What each ROUTE row of [KICKOFF.md](KICKOFF.md) actually built.

## Rows

| Row | Requirement | What was built | Deviation from the plan | Why | Decisions | Commits | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The escalation narrowed (S-D6) | `ESCALATION_GLOBS` (`tooling/vitest/test-selection.util.ts`) lists `src/shared/` by folder — `src/shared/*`, `config/`, `errors/`, `locales/`, `middlewares/`, `types/`, `utils/` — so `src/shared/constants/**` is judged by the import graph like domain code; the util's TSDoc and `testing-conventions.md` (the escalation list, the push section) say so. Two selector tests: a constants file selects its importer's test and nothing unrelated, a locale and a shared util still escalate; a guard that every current `src/shared/` folder but `constants/` stays listed (a new folder fails it) | none | — | S-D6 | (this row's commit) | — |
| R2 | Selector fixtures | Two recorded fixtures in `tooling/vitest/selector-fixtures.json`: the run engine's `automation-run.service.ts` must select `instagram-next-post-flow.e2e.test.ts` (feat-never-silent's push miss), and `src/shared/constants/instagram.constants.ts` must select the webhook classifier's unit test and the webhook integration test; `pnpm agent-os:check` runs them with the 22 generated ones | none | — | S-D6 | (this row's commit) | — |
| R3 | k6 for the Instagram reads | `src/tests/load/k6/scenarios/instagram-reads.js`: one TEAM actor (`TEST_TOKEN` / `TEST_ORG_ID`), setup finds an Instagram account, a comment and a contact through the list routes (S-D8), then the account health, the diagnostics, the comment trace and the contact trace per journey, each tagged, p95 < 800 ms / p99 < 1,500 ms, every check passing; a read without an id is skipped and logged. Docs: the k6 README and `load-testing.md`. **No `package.json` script** — run with `k6 run src/tests/load/k6/scenarios/instagram-reads.js` | no `pnpm load:` script (package.json is on the escalation list; one line would rerun the whole suite at push); the local run did not exercise the reads | the local demo team has no Instagram account (the seeds give accounts to the bulk load organizations only); two local tries (CAPTCHA, then no data) — stopped under the 2-retry rule | S-D8 | (this row's commit) | — |
| R4 | Debt: two long functions, the partitioned-table premise | `createAppContainer` split into `createAccountAndConnectionServices`, `createHealthServices`, `createInstagramAnalyticsService`, `createConversationErasureService`, `createInboxServices` (the webhook services' helper now adds its own erasure step); `getAccountHealth` split into `readAccountHealthFacts` (the read unit) and the pure `buildInstagramAccountHealthOutput` — both under Biome's 100 lines, no warning, the same output. `docs/reference/data/migrations.md` gains "Partitioned tables — `NOT VALID` CHECKs work, `NOT VALID` foreign keys do not"; the `add_check_without_not_valid` and `add_foreign_key_without_not_valid` advice in `lint-migrations.ts` names it | the foreign-key advice was corrected too (the same rule, its other half) | — | S-D7 | (this row's commit) | — |

## Verification

| Row | Ran | Result |
| --- | --- | --- |
| R1 | `src/tests/unit/tooling` (the selector, pre-push, lanes, stamps, fixtures) | 76 files green (604 tests); typecheck, Biome, markdownlint |
| R2 | `checkSelectorFixtures` (24 fixtures: 22 generated + 2 recorded); `selectTests` for each changed file | no problems. Measured: the constants change now selects **1,230 of 1,533** files (was all) — `instagram.constants.ts` is imported across the app domain, so the saving is small for this file and larger for a narrow constants file; the engine change selects 424, the next-post flow among them (the push miss was a hand-picked set, not the selector) |
| R3 | the k6 policy tests (`k6-coverage.policy`, `check-load-coverage`, `project-identity.policy`); one local `k6 run` against a temporary API on port 3100 with `CAPTCHA_PROVIDER=disabled` in its process environment (the env file untouched), credentials minted by `tool:load-test-credentials`, the token never printed | policy tests 55 green; the run authenticated and stopped in setup with "No Instagram account found" — **AC-4 partial**: the reads need an environment with a connected Instagram account |
| R4 | the premise on the local PostgreSQL 17.10 in a rolled-back transaction (NOT VALID CHECK + VALIDATE on a partitioned table: accepted; NOT VALID FOREIGN KEY: `cannot add NOT VALID foreign key on partitioned table`); typecheck, Biome on both files; migration lint (216 files, 0 violations); the account health and diagnostics tests, the app domain wiring, the migration-lint unit tests (10 files, 57 tests); the never-silent and next-post flow e2e across the split container (2 files, 27 tests) | all green |
| Close | the union of R1–R4 (16 files, 156 tests); `pnpm validate`; `pnpm tsdoc:check`; `pnpm agent-os:check`; `pnpm sonar:scan` | all green; SonarQube 0 issues / 0 hotspots |

## Revisions to upcoming rows

none

## Summary

Four rows, lite process, backend only. **R1** narrows the test-selection escalation: `src/shared/**` became the seven folders
other than `src/shared/constants/` plus the root files, so a constants file is judged by its importers (S-D6) — a change to
`instagram.constants.ts` alone now selects 1,230 of 1,533 files instead of all; a narrow constants file gains more. **R2** records
the never-silent selector miss and the constants case as fixtures in `tooling/vitest/selector-fixtures.json`, checked by
`pnpm agent-os:check`. **R3** adds the k6 scenario for the four Instagram reads (no `package.json` script). **R4** splits
`createAppContainer` and `getAccountHealth` under Biome's 100 lines with no behaviour change, and corrects the migration guidance:
a partitioned table takes a `NOT VALID` CHECK; only a `NOT VALID` foreign key is refused (checked on PostgreSQL 17.10).

Close (S-D5 — only the affected tests): one combined run of the files R1–R4 touch, 16 files and 156 tests green; `pnpm validate`,
`pnpm tsdoc:check` 0/0, `pnpm agent-os:check` 0 errors, migration lint 216 files / 0 violations; `pnpm sonar:scan` as recorded in
Verification. Acceptance: AC-1, 2, 3, 5, 6 pass; **AC-4 partial** (the k6 reads need an environment with a connected Instagram
account).

## Standing deviations

- **meepzo-fe mirror (not done, backend only — S-D3):** meepzo-fe's own test selection has the same shape; if its escalation list
  holds a whole shared-constants folder, the same narrowing and a selector-fixtures file would follow this iteration's pattern
  (CLAUDE.md "Same task, same pattern").
- **AC-4 partial:** `instagram-reads.js` has never run its four reads; the first run needs a seeded or connected Instagram account
  for the load actor's team (the local demo team has none).
- **Older migration notes** keep the false "a partitioned table takes no NOT VALID check" reason as history (S-D7); the guidance and
  the lint advice now say otherwise, so a new migration should not copy it.
- **Biome warnings left (not touched here):** `automation-outcome.repository.ts` (two `useTemplate`), `automation.schema.ts`
  (function length), `instagram-webhook-intake.processor.ts` and `rls-matrix.helper.ts` (cognitive complexity) — a later debt row.
- **The hooks** were left out by the user (S-D4).

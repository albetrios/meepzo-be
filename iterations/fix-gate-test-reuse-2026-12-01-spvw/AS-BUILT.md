# fix-gate-test-reuse-2026-12-01-spvw — as built

Baseline: none · lite · KICKOFF.md go 2026-12-01 ([G-D11](plans/decisions.md)) · rows run on, reviewed at Close; commits
stay local until the freeze ([G-D1](plans/decisions.md)).

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| G1 | T-3 — a migration selects the domain that owns its tables; shared objects and unreadable SQL → everything | New `tooling/vitest/migration-selection.util.ts`: `splitStatements` (comments stripped, split on `;`, any dollar-quoted body refused), `statementTables` (table / index / policy / trigger / comment / row-write / `ANALYZE` / `LOCK` statements, grants on tables and sequences, `PARTITION OF` → the parent; `SET` neutral; anything else unowned), `buildTableOwners` (every `<x>Schema.table('<name>'` in `src/domains/**/*.schema.ts`, schema names from `pg-schemas.ts`), `mapMigrations` (→ the owning schema files, or everything with the reason: the baseline, not `.sql` / unreadable, a dollar-quoted body, an unowned statement, an undeclared table or index, a table of a core domain — `CORE_DOMAINS` auth, audit, tenancy). `test-selection.util.ts`: `migrations/**` off `ESCALATION_GLOBS`; a full selection maps the changed migrations, treats the schema files as changed, and adds the tests that read the migrations (`READS_MIGRATIONS`, as pre-push's unit-level narrowing already did) and the tests that name a changed table (`selectTableNamers` — partition upkeep, query plans, clean-up); the mapping is the selection's second reason. Pre-push's unit-level narrowing unchanged. Measured on the repository: 77 of 203 migrations map to one domain set (app 62, billing 13, user 10, notify 7, upload 5); the rest run everything — 47 dollar-quoted bodies (new split tables' partition `DO` blocks, shared functions), 58 core-domain tables, 16 tables no schema declares (`auth.mail_outbox`, `audit.dead_letter_jobs`, the renamed `app.instagram_messages`), 4 shared objects (schema, extension, functions), the baseline. `20261130050000_app_instagram_comments_unconfirmed_reply.sql` → 411 of 1,509 files (was all). Verified (AC-1): `migration-selection.unit.test.ts` 5/5 (statements, grants, sequences, parts; one domain; two domains; baseline, function, `DO` block, core, unknown, role, missing → everything; the selection end to end; one unplaceable migration among several → everything), `test-selection.unit.test.ts` updated (a missing migration now fails closed as unreadable), the tooling unit suite 74 files / 587 tests green; typecheck, Biome green | a new module beside the selector, not inside it; tables named in tests are selected too | the selector is 800 lines; the table-name rule catches the partition-upkeep and plan tests the brief names without a hand list | G-D5 | (this commit) | — |
| G2 | T-5 — `--lane` honoured when the selection is everything | `planLaneRuns` + `laneProjects` in `tooling/vitest/lanes.ts` (pure, beside `LANES`, since `select-tests.ts` runs at import): an `all` selection with `--lane` runs that lane's projects whole (db-bound one project per process), a `selected` one its files; `select-tests.ts` `run()` uses it — everything with no `--lane` still hands over to `pnpm test` (coverage, lane report). Verified (AC-2): `lane-runs.unit.test.ts` 4/4 (db-bound whole and serial, fast in one process, selected files per lane, none / unknown lane), `run-parallel` + tooling command-line policy 117/117, `vitest-project-grouping` global 6/6; typecheck, Biome green | the plan lives in `lanes.ts`, not `run-parallel.ts` | `lanes.ts` is the module split out so tests can read the lanes without starting a run | G-D11 | (this commit) | — |

## Revisions to upcoming rows

- none yet

## Summary

- Planned, not built (deferred — user OK): …
- Built, not planned: …
- Follow-ups for the next iteration: …

## Standing deviations

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |

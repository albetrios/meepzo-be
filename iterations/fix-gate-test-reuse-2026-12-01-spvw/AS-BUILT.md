# fix-gate-test-reuse-2026-12-01-spvw — as built

Baseline: none · lite · KICKOFF.md go 2026-12-01 ([G-D11](plans/decisions.md)) · rows run on, reviewed at Close; commits
stay local until the freeze ([G-D1](plans/decisions.md)).

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| G1 | T-3 — a migration selects the domain that owns its tables; shared objects and unreadable SQL → everything | New `tooling/vitest/migration-selection.util.ts`: `splitStatements` (comments stripped, split on `;`, any dollar-quoted body refused), `statementTables` (table / index / policy / trigger / comment / row-write / `ANALYZE` / `LOCK` statements, grants on tables and sequences, `PARTITION OF` → the parent; `SET` neutral; anything else unowned), `buildTableOwners` (every `<x>Schema.table('<name>'` in `src/domains/**/*.schema.ts`, schema names from `pg-schemas.ts`), `mapMigrations` (→ the owning schema files, or everything with the reason: the baseline, not `.sql` / unreadable, a dollar-quoted body, an unowned statement, an undeclared table or index, a table of a core domain — `CORE_DOMAINS` auth, audit, tenancy). `test-selection.util.ts`: `migrations/**` off `ESCALATION_GLOBS`; a full selection maps the changed migrations, treats the schema files as changed, and adds the tests that read the migrations (`READS_MIGRATIONS`, as pre-push's unit-level narrowing already did) and the tests that name a changed table (`selectTableNamers` — partition upkeep, query plans, clean-up); the mapping is the selection's second reason. Pre-push's unit-level narrowing unchanged. Measured on the repository: 77 of 203 migrations map to one domain set (app 62, billing 13, user 10, notify 7, upload 5); the rest run everything — 47 dollar-quoted bodies (new split tables' partition `DO` blocks, shared functions), 58 core-domain tables, 16 tables no schema declares (`auth.mail_outbox`, `audit.dead_letter_jobs`, the renamed `app.instagram_messages`), 4 shared objects (schema, extension, functions), the baseline. `20261130050000_app_instagram_comments_unconfirmed_reply.sql` → 411 of 1,509 files (was all). Verified (AC-1): `migration-selection.unit.test.ts` 5/5 (statements, grants, sequences, parts; one domain; two domains; baseline, function, `DO` block, core, unknown, role, missing → everything; the selection end to end; one unplaceable migration among several → everything), `test-selection.unit.test.ts` updated (a missing migration now fails closed as unreadable), the tooling unit suite 74 files / 587 tests green; typecheck, Biome green | a new module beside the selector, not inside it; tables named in tests are selected too | the selector is 800 lines; the table-name rule catches the partition-upkeep and plan tests the brief names without a hand list | G-D5 | see the row's commit in `git log` (`feat(tooling): gate-test-reuse G<n>`) | 2026-12-01 · at Close (rows run on under the user's go, G-D11) · pre-merge review G-D13, G-D14 |
| G2 | T-5 — `--lane` honoured when the selection is everything | `planLaneRuns` + `laneProjects` in `tooling/vitest/lanes.ts` (pure, beside `LANES`, since `select-tests.ts` runs at import): an `all` selection with `--lane` runs that lane's projects whole (db-bound one project per process), a `selected` one its files; `select-tests.ts` `run()` uses it — everything with no `--lane` still hands over to `pnpm test` (coverage, lane report). Verified (AC-2): `lane-runs.unit.test.ts` 4/4 (db-bound whole and serial, fast in one process, selected files per lane, none / unknown lane), `run-parallel` + tooling command-line policy 117/117, `vitest-project-grouping` global 6/6; typecheck, Biome green | the plan lives in `lanes.ts`, not `run-parallel.ts` | `lanes.ts` is the module split out so tests can read the lanes without starting a run | G-D11 | see the row's commit in `git log` (`feat(tooling): gate-test-reuse G<n>`) | 2026-12-01 · at Close (rows run on under the user's go, G-D11) · pre-merge review G-D13, G-D14 |
| G3 | T-4 — the green stamp: written after green runs, read by those runs and pre-push | New `tooling/vitest/test-stamp.util.ts`: `<git-dir>/<project slug>-test-stamps/<tree>.json` (`PROJECT_SLUG`) (`git rev-parse --git-path`, so per worktree); `workingTreeHash` — tracked + untracked, not ignored, through a copy of the index (stat cache: ~40 ms here), the real index untouched, taken when a run starts; `recordGreenCheck` (check, scope `full` / `selected` + merge base, command; a selected run never overwrites a full stamp); `stillProven` (pure: the change since through `selectTests` picks nothing in the check's projects; SonarQube: no code file, `package.json` or lockfile changed); `findReusableCheck` (newest 25 stamps; selected only for the same base; `needsFull`; any doubt → rerun). The checks: `tests:fast`, `tests:db-bound`, `rls-role`, `sonar`. Writers: `pnpm test` (each green lane, full), `pnpm test:select --run` (each lane, full when everything is selected, else selected), `pnpm test:rls-role` (no arguments → full), `pnpm test:rls-role:changed` (selected), `pnpm sonar:scan` (clean → full). Readers: `test:select --run` per lane, `test:pre-push` (`tests:fast`), `test:rls-role:changed`, `sonar:scan`; each prints `reused — <why>` or `run — <why>`; `--fresh` on `test:select` and `sonar:scan` ignores stamps; `--files` runs neither read nor write. `ci:local` is covered through `pnpm test`. Git goes through `tryGit`, which gained `indexFile` (`GIT_INDEX_FILE` after the inherited variables are stripped — the git-hook environment policy). Verified (AC-3, unit): `test-stamp.unit.test.ts` 5/5 in a throwaway repository (pure decision; stable hash, untracked counted, real index untouched; same tree / docs-only reused, code and `package.json` rerun; selected credited to its base only and never where full is needed; a full stamp kept over a selected one), tooling + CI policy units 136 files / 1,252 tests green; typecheck, Biome green. The real-run proof (a push reusing the Close stamps) is G7's | the pre-push step list stays pure; each command reads its own stamp | the commands also run outside pre-push (Close, by hand), and `pnpm test:affected` keeps previewing what pre-push would consider | G-D7, G-D8 | see the row's commit in `git log` (`feat(tooling): gate-test-reuse G<n>`) | 2026-12-01 · at Close (rows run on under the user's go, G-D11) · pre-merge review G-D13, G-D14 |
| G4 | T-2, T-6 — Close by selection: `pnpm ci:local --selected` | `stepsFor(gate, { selection })` (`tooling/validate/gates.ts`): the local gate keeps every static step and swaps `pnpm test` for `SELECTED_TESTS_STEP` = `pnpm test:select --run` (the selection, escalating to `pnpm test` when everything is selected, and the G3 stamps); `validate:route-success-coverage`, which reads a full run's observations, runs only when the selection is everything. `run-gate.ts`: `--selected` (local only) computes the selection for the working tree's change since its base (`closeSelection`, fails closed to `all`) and prints it; `--list` shows the profile. The "changed since the merge base + untracked" list moved into `changedInWorkingTree` (`git-environment.ts`), now shared by `test:select` and `ci:local --selected`. Dry run on this branch: `pnpm ci:local --selected --list` → `all` (the gate tooling is on the escalation list — G-D9), step 36 `Tests by selection`, step 37 the route coverage. Verified: `gates.unit.test.ts` + 1 (the swap for every mode, route coverage only on `all`, every static step kept, other gates untouched), tooling + CI policy units 136 files / 1,253 tests green; typecheck, Biome green | a flag on `ci:local`, not a new script | one gate list (`gates.ts`) — the Close profile cannot drift from `ci:local` | G-D9 | see the row's commit in `git log` (`feat(tooling): gate-test-reuse G<n>`) | 2026-12-01 · at Close (rows run on under the user's go, G-D11) · pre-merge review G-D13, G-D14 |
| G5 | T-8 — `pnpm iteration:test-report` writes the report and the log row; the freeze requires both | New `tooling/iterations/iteration-test-report.util.ts` (pure: `renderTestReport` — the six sections: what changed by kind + the migration mapping, the selection with a rule-by-rule count and per-project counts, notable picks = areas with no changed file that still ran with the rule that picked them, skipped areas with their test counts, results = every stamp check that covers this tree with scope, command, duration (stamps now carry `startedAt`) and tree, tuning bullets; `renderLogRow`, `upsertLogRow` (append once, replace on a rerun), `areaOfFile`, `kindOfChange`; `TEST_REPORT_REQUIRED_FROM` = 2026-12-01) and the CLI `tooling/iterations/test-report.ts` (`pnpm iteration:test-report <iteration> [--base]`: the working tree's change since its base, the selection, the stamps on the current tree; refuses a frozen iteration; dates by `localDate`). `iteration-freeze.util.ts` › `testReportProblems`: a frozen iteration opened on or after 2026-12-01 without `plans/test-report.md` or its log row fails `iteration:freeze-check`, naming the command. New `docs/reference/testing/test-selection-log.md` (header: how a miss or a waste corrects the rules; first row back-filled from pipeline-tuning's report — 39 files, 693 of 1,507, selected by hand under P-D14, the run durations). Verified (AC-4): `iteration-test-report.unit.test.ts` 5/5 (areas and kinds; the six sections from a fixture selection and stamps; the `all` wording; the log row appended once, replaced on rerun, a later iteration appended last; the freeze refusal and its fix, and none for an iteration opened before the date), `iteration-freeze.unit.test.ts` unchanged and green, tooling + CI policy units 137 files / 1,259 tests (the terminal-output policy caught a UTC `toISOString` day — fixed to `localDate`); a dry run on this iteration wrote the report (selection `all`: `package.json` gained the script). Found on the way: `.gitignore`'s `**/*-report.*` ignored every file of this row and pipeline-tuning's frozen `plans/test-report.md` (never committed) — negations added beside the existing `src/domains` one, the pipeline-tuning record added unchanged (G-D12) | the report is generated, not hand-written; the hand notes live in the log row and AS-BUILT | a generated report is the same shape every time, so iterations compare; pipeline-tuning's hand report stays as the first example | G-D6, G-D12 | see the row's commit in `git log` (`feat(tooling): gate-test-reuse G<n>`) | 2026-12-01 · at Close (rows run on under the user's go, G-D11) · pre-merge review G-D13, G-D14 |
| G6 | The flow: `iterations/CLAUDE.md`, the two iteration skills, the guide and process README, the testing reference, root `CLAUDE.md` | be-kickoff-iteration: a new section **How tests are chosen — every run, never asked** (T-1–T-9 as a table), Verify points at it, the `/goal` line and the Close gates are now `pnpm ci:local --selected`, the application-role tests (`pnpm test:rls-role` when everything is selected, else `:changed`) and `pnpm sonar:scan`, plus `pnpm iteration:test-report` before `done`; Parallel lanes rules 6 and 12 aligned (stamps reused after a docs-only change). be-iteration-planning: Definition of done and § 10 Verification name the selection rules, say whether the plan touches escalation code, and the report. `iterations/CLAUDE.md`: step 6 verify, step 7 Close (gates, the report and log row), the commands list (`iteration:test-report`, the freeze check's new requirement). `docs/design-workflow/process/iteration-guide.md` (a **How tests are chosen** section; Close writes the report) and `README.md` (the Close row). `docs/reference/testing/testing-conventions.md`: migrations judged by their tables (measured counts), the pre-push migration paragraph, new **Green-run stamps** and **Tests in an iteration** sections, reuse at push. `docs/reference/commands.md` (`test:select`, `test:pre-push`, `test:rls-role:changed`), `docs/README.md` (the log indexed), root `CLAUDE.md` (Testing › Selection and reuse; `ci:local --selected`). `pnpm agent-os:generate`, `pnpm agent-os:lock` (the kickoff and planning skills re-hashed). Verified (AC-5): `agent-os:generate:check`, `agent-os:check`, `agent-os:lock:check`, `agent-os:triggers:strict`, `agent-os:outcomes`, `agent-os:guards`, `docs:links:check` green; markdownlint 0 issues | `docs/reference/testing/` holds the rules in the existing testing-conventions page, not a new page | one place for the selection rules (reuse before create); the new page is only the log | G-D4–G-D6 | see the row's commit in `git log` (`feat(tooling): gate-test-reuse G<n>`) | 2026-12-01 · at Close (rows run on under the user's go, G-D11) · pre-merge review G-D13, G-D14 |

## Close — gates (full once, G-D9)

The change touches gate tooling and the lockfile, so the selection is everything (T-2) and the Close
ran the full suite once — `pnpm ci:local --selected` delegating to `pnpm test`:

| Gate | Tree | Result |
| --- | --- | --- |
| `pnpm ci:local --selected` (37 steps) | `57211ec42cb9` (HEAD `53a2abef`) | all green; tests 1,466 files / 13,397 tests in 106 min (fast 8.3 min, database lane 97 min) |
| `pnpm test:rls-role` (full) | same | 234 files / 2,109 tests green (5 files skipped) in 26 min |
| `pnpm sonar:scan` | same | 0 issues / 0 hotspots — run beside the database lane; the chain's own scan then **reused** it (T-4, live) |
| `pnpm iteration:test-report` | same | [`plans/test-report.md`](plans/test-report.md) and the log row, every check credited from its stamp |

Two earlier attempts stopped before the tests: the production audit (G-D15) and `build:check` (a
fixture import line) — both above. The report shows each lane's duration since the run started (both
106 min): a stamp's `startedAt` is the run's, not the lane's — a follow-up.

## Close — pre-merge review

`/be-pre-merge-review`: the diff touches no schema, migration, repository, worker or infrastructure
file, so the pipeline ran the verifier only. Verdict **fail** — 3 major, 6 minor, 2 nits; all fixed
in one round (G-D13):

| # | Severity | Finding | Fix |
| --- | --- | --- | --- |
| 1 | major | `test:rls-role:changed` built its plan from the commits but keyed the stamp on the working tree: a stamp from a smaller plan on the same tree was reused after a commit grew the plan | a `selected` stamp records the test files it ran (`files`); `findReusableCheck({ files })` credits it only when every file the new run needs is there; the tree is hashed before the plan is built |
| 2 | major | `test:select --changed-only` / `--exclude` runs wrote stamps that a later whole run (Close) or pre-push reused; pre-push accepted a selected stamp for an escalated plan | filtered runs (`--changed-only`, `--exclude`, `--files`, `--fresh`) neither read nor write stamps; every selected lane is credited by its files; pre-push passes `needsFull` when its plan is `all` |
| 3 | major | the migration reader judged a statement by its first table only (`DROP TABLE app.a, auth.b`, a foreign key to `tenancy.organizations`, `ATTACH PARTITION` / `INHERIT` / `SET SCHEMA`) | every `schema.name` outside string literals must be a declared non-core table; moving / renaming a table fails closed |
| 4 | minor | `--` inside a string literal stripped as a comment | a `--` after an odd number of `'` on its line → unreadable → everything |
| 5 | minor | an index in a schema shared by two domains (`auth`) placed by its name | no placement when the schema's tables span more than one domain |
| 6 | minor | `auth.users` (user domain) not core, against the brief's "`auth` / `tenancy` core tables" | `CORE_SCHEMAS` (`auth`, `audit`, `tenancy`): every table there runs everything |
| 7 | minor | the selection was built before the tree was hashed | `test:select --run` and `test:rls-role:changed` hash first |
| 8 | minor | SonarQube reuse ignored `tsconfig*.json` and `sonar-project.properties` | both count as code for the `sonar` check |
| 9 | minor | "a docs-only change reuses the stamp" overstated for the fast lane (docs are read by unit policy tests) | docs and this record corrected: only checks whose tests read the changed docs rerun |
| 10 | nit | `statusAt`'s doc comment orphaned by the inserted function | moved back |
| 11 | nit | ignored files (the machine-local env file) are not in the tree hash | documented: `--fresh` after a local configuration change |

Effect on G1's numbers: 47 of 203 migrations now map to one domain set (was 77); the comments
column migration (a key to `auth.users`) runs everything, its checks migration selects 412 of 1,511.
Verified: `migration-selection.unit.test.ts` + 1 case (every name judged, strings ignored, moves fail
closed, `--` in a string, a core reference, two tables one core, a function default), `test-stamp`
cases for file coverage and SonarQube configuration, tooling + CI policy units 137 files / 1,260
tests green; typecheck, Biome green.

Re-verification of `6b947720`: **pass** — the three majors closed; one minor introduced, one minor
and a nit left, fixed after it (G-D14): the test report credits a `selected` stamp (`checkNeeds` —
each check asks for the files this change needs; it had passed none, so § 5 showed every selected
check as unproven); the migration reader scans each file once across lines (`scanStatements`: `--`
and `;` only outside strings, `''` escaped), and an escape string (`E'…'`, `\'`) or a string left
open is unreadable (`unreadableSql`, which also names the reason in place of "dollar-quoted").
Tests: `checkNeeds` case, multi-line string, escape string, open string, the reasons; tooling + CI
policy units 137 files / 1,261 tests green; typecheck, Biome green. Measured again: 47 of 203.

## Close — dependency audit (G-D15)

The first Close run stopped at its first step: `pnpm deps:audit:prod` failed on two advisories
published after the last push (nothing in this iteration's diff caused them). By the user's answer,
fixed here in `pnpm-workspace.yaml` › overrides (be-dependency-security): `cross-spawn@>=7.0.0 <7.1.0`
→ `^7.1.0` (argon2 › cross-env, 7.0.6 → 7.1.2) and the existing `@fastify/static>glob` /
`@sentry/bundler-plugins>glob` parent overrides raised to `^14.0.6` (14.0.3 → 14.0.7) — a new
`glob@…` range entry was tried first and had no effect, since the parent selectors win; it was
removed rather than left beside them. `pnpm deps:audit:prod` and `pnpm deps:audit:report`: no known
vulnerabilities. The lockfile change is on the escalation list, so the Close run is full either way.

The second Close run stopped at `pnpm build:check`: `test-stamp.unit.test.ts`'s fixture held a literal
`from '@/…'` import string, which survives `tsc-alias` into `dist/` and trips the dist scan. Built
from the path with a `from()` helper, as `test-selection.unit.test.ts` already does; `build:check`
clean, the file 5/5.

## Revisions to upcoming rows

- none yet

## Summary

- Planned, not built (deferred — user OK): none of G1–G7. Out of scope as planned: meepzo-fe's sibling change; narrowing `src/shared` / `src/infrastructure` by additive vs behaviour-changed diffs (G-D10).
- Built, not planned: the `.gitignore` negations and pipeline-tuning's missing frozen report (G-D12); the two dependency overrides the Close audit demanded (G-D15); `changedInWorkingTree` and `tryGit`'s `indexFile` (shared helpers improved rather than duplicated).
- Follow-ups for the next iteration:
  - meepzo-fe: the same stamps, lane honouring and iteration report (CLAUDE.md › Same task, same pattern) — repository not in this session.
  - The migration rule is strict: a foreign key to `tenancy.organizations` / `auth.users` runs everything (most new app tables). Narrow it only with log evidence (a foreign key's target table is read, not changed, except its `ON DELETE` action).
  - The fast lane reruns after a docs-only commit (unit policy tests read docs); a lane could run only the diff's selection plus its stamp.
  - The inbound file copy's own give-back is not counted in `worker_database_slot_given_back_total` (pipeline-tuning R2).
  - A stamp's `startedAt` is the whole run's start, so the report's per-lane duration reads as the run's (record each lane's own start).

## Standing deviations

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
| — | — | none: tooling only, no design drop | — | — |

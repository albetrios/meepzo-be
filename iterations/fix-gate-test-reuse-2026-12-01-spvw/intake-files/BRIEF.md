# Brief — an iteration runs the tests its change can reach, never the same proof twice, and reports how they were chosen

## What changes

- **Choose by the change, automatically (T-1).** Every test run inside an iteration — a row's verify, a fix round, Close
  — runs `pnpm test:select`'s selection for the change, never the whole suite by default, and never asks the user.
- **Full only when shared code changes (T-2).** The escalation list stays the trigger for a full run: dependencies,
  Vitest config and gate tooling, the test harness, auth, audit, `src/shared`, `src/core`, `src/infrastructure`, a
  shared migration.
- **Migrations are domain-specific (T-3).** A migration's schema-qualified tables map to the domain whose `*.schema.ts`
  declares them: that domain's tests, the tests that import its schema, the database policy tests (RLS matrix, index
  hygiene, migration lint) and the partition-upkeep tests for a month-split table. Shared objects (shared functions,
  roles and grants, RLS templates, extensions, the `auth` / `tenancy` core tables, the baseline) or SQL it cannot read
  (dynamic SQL, broad `DO` blocks) → everything.
- **Never re-test unchanged code (T-4).** A green run writes a stamp under `.git/` (never committed) naming the tree it
  tested and the lanes that passed. A later run or the pre-push hook skips every lane already green on a tree that
  differs only by docs or iteration records.
- **Lanes are honoured (T-5).** `pnpm test:select --run --lane <lane>` runs only that lane even when the selection is
  everything.
- **Fix rounds are selected runs (T-6)**; **fails closed (T-7)** — any doubt selects everything and the report says why.
- **A test report in every iteration (T-8).** `pnpm iteration:test-report <iteration>` writes `plans/test-report.md`
  (what changed · how the tests were chosen · notable picks · skipped and why · results · where to tune) from the
  selection and the stamps, and appends one row to `docs/reference/testing/test-selection-log.md`; Close runs it and
  `pnpm iteration:freeze-check` refuses an iteration without both.
- **The flow says so.** `iterations/CLAUDE.md`, the be-kickoff-iteration and be-iteration-planning skills, the iteration
  guide, the testing reference and the root `CLAUDE.md` describe T-1–T-9 instead of a fixed gate list.

## Why

Small iterations spent hours re-running suites their change cannot reach (pipeline-tuning: auth, billing plans, user
settings — none touched), and re-ran green lanes after docs-only commits. The user wants no prompts, only the needed
tests during an iteration, migrations judged by their domain, and a report after each freeze so the selection rules
can be checked and corrected over time.

## Affected screens, entities and routes

- Screens: none — backend tooling only
- Entities: none
- Routes: none

## Rules

- Never weaker than today at the push: the final selected run is green on the pushed commit, or on one that differs only
  by docs / records (T-9); CI still runs every suite on the PR.
- Fail closed everywhere: an unreadable diff, migration or stamp → everything.
- The stamp is local (`.git/`), per clone, never committed; a stamp names the exact tree hash.
- The existing correction loop stays the source of misses: CI's `pnpm test:selector-misses` → `selector-fixtures.json`;
  the log links each miss to the fixture it became.
- No new env variable; no prompt to the user.

## Acceptance criteria

- [ ] A migration that alters only one domain's tables selects that domain's tests plus the database policy tests, not
      everything; a shared function, a `DO` block or two domains behave as the rules say (unit tests on sample SQL).
- [ ] `pnpm test:select --run --lane db-bound` runs only the db-bound lane when the selection is everything.
- [ ] A green run writes a stamp; a later run on the same tree, or a tree that differs only by docs / records, reuses it;
      a code change reruns.
- [ ] `pnpm iteration:test-report <iteration>` writes the six-section report and the log row; `freeze-check` refuses an
      iteration without them; pipeline-tuning is the log's first row.
- [ ] The iteration flow docs and skills name the selection rules; `pnpm agent-os:check` green.
- [ ] This iteration closes by its own rules (full by T-2 — it changes gate tooling — once), with its own report.

## Out of scope

meepzo-fe's sibling change (recorded as pending — repository not in this session); narrowing `src/shared` /
`src/infrastructure` changes by additive vs behaviour-changed diffs (a proposal in pipeline-tuning's report, decided
after a few iterations of the log); CI workflow changes.

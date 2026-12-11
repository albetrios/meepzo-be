# Trial plan — faster iteration, related tests only

This is a **TRIAL** of a faster way to run one design iteration in meepzo-be.
Follow it for the **whole session**.

| # | How this file works |
| --- | --- |
| 1 | Where this plan differs from a skill (`be-iteration-planning`, `be-kickoff-iteration`, `/be-iteration`), **this plan wins**. Record each difference as a `RED` row marked **"trial"** in the iteration's `plans/decisions.md`. |
| 2 | Right after step 4, save this file as `iterations/<iteration>/plans/trial-plan.md`. |
| 3 | Read it again at step 13, at step 15, and after any summary of the conversation. |
| 4 | Never change the iteration's scope or requirements. |

---

## My rules

| # | Rule |
| --- | --- |
| 1 | Simple, short English. Short sentences, numbered steps, tables. |
| 2 | Before you change files, show a short plan and wait for my yes. |
| 3 | Never commit, push, open or merge a PR without asking me (see step 12 for lane commits). |
| 4 | Ask me before any install or download. |
| 5 | Never use `--no-verify`. |

## Set up

| # | Do |
| --- | --- |
| 1 | Start from the **latest `main`**. |
| 2 | Branch `feat/<topic>` (rename the `claude/...` branch before any push: `git branch -m feat/<topic>`). |
| 3 | Run `pnpm dev:stack:wait` before any database work. |
| 4 | Note the time of every step, every row (ready, started, done) and every test run. |

## Live progress

Keep **one artifact** updated live (if the artifact tool is missing, keep the same content in
`iterations/<iteration>/plans/trial-progress.md`). Update it after every step and every row.

| Part | Content |
| --- | --- |
| Done | Steps and rows finished |
| Remaining | Steps and rows left |
| Rows | Row · lane · status (waiting / ready / running / testing / merged / done) · depends on · confidence (0–100 %) · test minutes |

---

## Planning — steps 1–12 (no code)

| # | Step | Files | Stop? |
| --- | --- | --- | --- |
| 1 | `/be-iteration` → `pnpm iteration:list` | none | no |
| 2 | Opening questions — take the answers from my attached files; ask only what is missing | none | only if something is missing |
| 3 | Branch `feat/<topic>` from the latest `main` | none | no |
| 4 | `pnpm iteration:new <type> <topic> --dry-run`, then for real after my yes. Then save this plan as `plans/trial-plan.md`. | `README.md` | **wait** |
| 5 | Save my design files in a scratch folder → `pnpm iteration:intake <iteration> <folder> [--mode brief] --dry-run`, then for real | `intake-files/` | no (show the report) |
| 6 | `pnpm iteration:intake <iteration> --check` | none | stop only if it fails |
| 7 | Read the design | `coverage.md`, `db-changes.md`, `route-changes.md`, `worker-changes.md` | no |
| 8 | **ALL questions in ONE batch** (every blocking question + everything the route review needs) | `decisions.md` | **wait** |
| 9 | Route review for **all sub-domains at once** — I confirm all together, or name the sub-domains to change | `routes-final.md` | **wait** |
| 10 | Write the plan + the **execution plan table** (below) | `KICKOFF.md`, `requirements/`, `features/*/story.md`, `acceptance.md` | no |
| 11 | Self-check → `ready-for-approval` | README History | no |
| 12 | **Approval — one batch of questions** (below) → `approved` | README History | **wait** |

### Execution plan table (step 10 — show it in chat and in the artifact)

| Row | Work | Depends on | Files it touches | Shares files with | Parallel or dependent | Lane | Can start when |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | … | none | … | none | parallel | A | at once |
| R4 | … | R3 | … | none | dependent | next free | R3 merged into lane A |

Rules for the table:

| # | Rule |
| --- | --- |
| 1 | Write dependencies as arrows: `R4 -> R3` means R4 needs R3. |
| 2 | New tables and migrations → **lane A only, one at a time**. |
| 3 | Rows that share files → **never at the same time** (one waits for the other). |
| 4 | Keep "Depends on" as short as the work allows — depend on the table, not on another feature. |

### Approval questions (step 12 — ask together)

| # | Question |
| --- | --- |
| 1 | Do you approve the plan? |
| 2 | **Many at once** (how many lanes — check `nproc` first, suggest 2–3) or **one by one**? |
| 3 | Lane commits: ask you each time, or **one OK now for local commits only** (never a push)? |

---

## Build — steps 13–14

### Step 13 — Kick off

`pnpm iteration:intake <iteration> --check` → status `implementing`. Re-read this file.

### Step 14 — Run the rows

**Scheduler rules (many at once):**

| # | Rule |
| --- | --- |
| 1 | A row is **READY** when every row it depends on is **done and merged into lane A**. |
| 2 | Start a READY row **at once** in a free lane. **Never wait for unrelated rows** (no waves). |
| 3 | New tables and migrations: lane A only, one at a time. |
| 4 | Two rows that share files never run at the same time. |
| 5 | Each extra lane = **one sub-agent** in its own git worktree: `git worktree add ../meepzo-be-lane-<x>`. Ask me before `pnpm install` in a new lane. |
| 6 | Every test run and commit in a lane goes through `pnpm test:lane -- …` (own test database + Redis). Commits: `pnpm test:lane --serial -- git commit -F <file>`. Max 2 test workers per lane. |
| 7 | The main session is **lane A**: it hands out READY rows, merges, updates the artifact, and asks me every question. Sub-agents never ask me directly; they report to it. |

**One by one:** rows in order in this folder, the same row steps, **one commit at the end** (with my OK).

**Each row (any lane):**

| # | Do |
| --- | --- |
| 1 | Mark the row `in progress` in `KICKOFF.md`. Build it. |
| 2 | **Related tests** (below) with `--base <commit this row started from>`. |
| 3 | If the row adds or changes a table: the RLS tests the selection picks for it (reason `names table <table>`). If no RLS test names a new table, write one and run it. |
| 4 | Write the `AS-BUILT.md` row. Note ready / start / done times, test minutes, files run, files skipped. |
| 5 | Commit (lane mode, per the step 12 answer). |
| 6 | Mark the row `done`. One-line report to me. Update the artifact. |

**Each merge (a lane's finished row → lane A):**

| # | Do |
| --- | --- |
| 1 | Merge into lane A. |
| 2 | **Merge tests only:** A = tests picked by lane A's files changed since the lane's fork · B = tests picked by the merged lane's files changed since the fork · C = tests picked by the conflict files. **Run only (A ∩ B) + C.** |
| 3 | `pnpm docs:all`. Log the merge in `plans/merge-log.md`. |
| 4 | Rows that depended on this row are now READY → start them. |

---

## Related tests only (EVERY test run in this trial)

**A test runs only if it uses the changed code.**

| # | Do |
| --- | --- |
| 1 | Get the list: `pnpm -s test:select --json --changed-only --base <commit>` (or `--files <list>`). |
| 2 | Keep or skip each test by its reason (`why` in the JSON): |

| Reason text in `why` | Run? |
| --- | --- |
| `the changed test itself` | **yes** |
| `next to <file>` | **yes** |
| `imports <file>` | **yes** |
| `loads <file>, which wires <file>` | **yes** |
| `names table <table>` | **yes** |
| `reads every source file (…)` / `reads every test's source (…)` | **yes** (fast rule checks) |
| `boots the app, in area <area> (…)` — and no other reason | **no, skip** |
| `always run` (already removed by `--changed-only`) | **no, skip** |

| # | Do |
| --- | --- |
| 3 | Run the kept files: `pnpm vitest run --project <project> <files>` (in a lane: `pnpm test:lane -- …`). |
| 4 | If the selection says **everything is selected** (shared code changed — `src/shared`, `src/infrastructure`, auth, audit, translations): **STOP and ask me** — A) only tests that use the changed shared code (you find them), or B) the full run. |

**Never run:**

| Command | Why not |
| --- | --- |
| `pnpm test` | runs everything |
| `pnpm ci:local` | runs the full suite |
| `pnpm test:select --run` without `--changed-only` | adds the always-run group |
| `pnpm test:security` (whole) | 101 files, one at a time |
| `pnpm vitest run` on a whole project or folder | not related to the change |

---

## End — steps 15–27

| # | Step | Command | Stop? |
| --- | --- | --- | --- |
| 15 | All rows done and merged. Re-read this file. | none | no |
| 16 | Leftover tests only (often none) | related tests with `--base <commit of the last test run>` | no |
| 17 | Static checks | every `pnpm ci:quality` step **except** "Property tests" and "Contract tests" (run those only if the selection picks them) | no |
| 18 | RLS + SonarQube, **at the same time, once** | `pnpm test:rls-role:changed` and `pnpm sonar:scan` (`pnpm sonar:up` first if needed) | no |
| 19 | Review | `/be-pre-merge-review` — a fix → related tests with `--base <commit before the fix>` | no |
| 20 | Show me **all rows at once** to review (`AS-BUILT.md`) | none | **wait** |
| 21 | Reports | `pnpm iteration:test-report <iteration>` + **Trial results** (below) in `plans/test-report.md`; short summary in the iteration's row of `docs/reference/testing/test-selection-log.md`; fill `acceptance.md`; status `done` | no |
| 22 | Freeze | status `frozen` | no |
| 23 | Final commit | — | **ask me** |
| 24 | Push | — | **ask me** |
| 25 | I open the PR | when PR CI finishes, tell me: green or not, and what the "Selector miss check" found | — |
| 26 | Clean up | remove lane folders and lane test databases | **ask me** |
| 27 | Compare | trial total vs past rows in `test-selection-log.md` (past database runs: 47–106 min each) | no |

### All stops in this trial

| Stop | When |
| --- | --- |
| Step 2 | only if my files miss an answer |
| Step 4 | iteration name |
| Step 8 | one batch of questions |
| Step 9 | route review (all sub-domains at once) |
| Step 12 | approval + lanes + commits |
| Shared code | only if it happens |
| Scope change / new blocking question | only if it happens |
| Step 20 | review all rows |
| Steps 23, 24, 26 | commit, push, clean up |

---

## Trial results (add to `plans/test-report.md`)

### Per row

| Row | Lane | Ready at | Started | Done | Test minutes | Files run | Files skipped |
| --- | --- | --- | --- | --- | --- | --- | --- |

### Per merge

| Merge | Conflict files | Tests run (A ∩ B + C) | Minutes |
| --- | --- | --- | --- |

### End steps

| Step | Minutes |
| --- | --- |
| 16 Leftover tests | |
| 17 Static checks | |
| 18 RLS + SonarQube | |
| 19 Review + fixes | |

### Summary

| Item | Value |
| --- | --- |
| Total time (kickoff → frozen) | |
| Total test minutes | |
| Most rows running at the same time | |
| Time rows waited while READY (no free lane) | |
| Number of stops | |
| Merge conflicts | |
| Shared-code stops (A / B) | |
| PR CI result | |
| Selector misses | |

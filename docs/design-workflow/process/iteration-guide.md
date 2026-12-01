# Iteration guide — step by step

Every step of a design iteration in meepzo-be, in order: the questions to answer first, then what
to run. Do one step, check its result, then move to the next. `/be-iteration` walks these steps with
you and asks the questions; the rules behind them are in
[iterations/README.md](../../../iterations/README.md), the flow on one page in
[README.md](README.md).

## Before you start — the opening questions

Answer these before running anything. `/be-iteration` asks them for you.

| # | Question | Why it matters | Where the answer goes |
| --- | --- | --- | --- |
| 1 | **What changes, in one line?** | It becomes the iteration's Summary | `README.md` › Summary |
| 2 | **Is this the launch, or a change after it?** `launch` only while no iteration exists; otherwise `feat` (new capability), `change` (alters existing behaviour) or `fix` (corrects a merged iteration) | The type names the folder; the Baseline sets the mode | the folder name, `README.md` › Type |
| 3 | **What is the topic?** Lowercase kebab-case words, no digits (`webhook-retries`) | It names the folder in both repositories | the folder name, `README.md` › Topic |
| 4 | **Which repositories does it touch?** backend only, or backend and frontend | `--both` opens the same folder in meepzo-fe and copies `PRD.md` + `schema-routes.md` there | `iteration:new … --both`, `iteration:intake … --both` |
| 5 | **Are you on the branch it will be built on?** `<type>/<topic>`, per the branch-naming rule | The README records the current branch | `README.md` › Branch |
| 6 | **What arrived, and where?** The whole drop (`full`), only the changed files (`overlay`), or only a written change, `BRIEF.md` (`brief`) — a folder or a single file | It picks the Intake mode; every mode still leaves a full snapshot | `intake-files/`, `README.md` › Intake mode, Drop source |
| 7 | **What does it build on?** The Baseline — for a later iteration, normally the latest `done` / `frozen` one, and it must have its own `intake-files/` | The incremental delta is a diff of the two `intake-files/` folders | `README.md` › Baseline (confirmed at planning Step 0) |
| 8 | **Push during the build, or after the freeze?** The default (and the answer when you decline to push): commit locally after every green row, push once after the freeze | Unpushed work is never mistaken for reviewed work, and the pushed branch is the tested, frozen one; asked once, never again | `plans/decisions.md` (the push policy row) |

## The steps

### Step 1 — Branch

```bash
git switch -c feat/webhook-retries
```

Name it `<type>/<topic>` (see `agent-os/rules/be-git-branch-naming.mdc`). Never work on `main`.

### Step 2 — Open the iteration

```bash
pnpm iteration:new feat webhook-retries --both --dry-run   # check the name and Baseline first
pnpm iteration:new feat webhook-retries --both
```

- The launch takes no topic: `pnpm iteration:new launch`.
- Result: `iterations/<iteration>/README.md` (`Status: planning`) — nothing else yet. Write its
  **Summary** line.
- The Baseline is `none`: the iteration is from scratch. Only when the user names an earlier
  iteration to build on is it recorded: `pnpm iteration:baseline <iteration> <baseline>`.

### Step 3 — Place the drop

```bash
pnpm iteration:intake <iteration> <source> --both --dry-run                  # full: the whole drop
pnpm iteration:intake <iteration> <source> --mode overlay --both --dry-run   # only the changed files
pnpm iteration:intake <iteration> BRIEF.md --mode brief --both --dry-run     # only a written change
pnpm iteration:intake <iteration> <source> [--mode …] --both                 # then for real
```

- Every mode stores **what arrived** in `intake-files/`, and the snapshot is resolved from it: `full`
  is the drop as received (always the launch); `overlay` stores the received files, laid over the
  Baseline's snapshot; `brief` stores `BRIEF.md` (start from `tooling/iterations/templates/BRIEF.md`;
  all six sections required) — from scratch on Baseline `none`, or added to a named Baseline's
  snapshot, refusing any other changed file.
- `overlay`, and a `brief` on a named Baseline, build on the README's Baseline — record it first
  only when the user names one (`pnpm iteration:baseline <iteration> <baseline>`); its own intake
  must pass the gate. An older intake that still stores copies of its Baseline's files is trimmed
  with `pnpm iteration:intake <iteration> --compact`, which never changes the snapshot or its hash.
- The README's Drop placed, Drop source, Intake mode, Intake note, Schema-routes and Intake hash rows
  are filled. It stops when `PRD.md` or `schema-routes.md` is missing, and when a different snapshot
  is already there — re-run with `--replace` while the iteration is still `planning`.
- With `--both`, the sibling's same-named iteration gets a snapshot in the same mode on its own
  Baseline; `pnpm iteration:list` in both repositories shows the same **Schema-routes** value.
- Check it: `pnpm iteration:intake <iteration> --check` — the gate planning and kickoff run first.

**Ask before moving on:** is this the final drop for the iteration, and the right Intake mode? Does
the gate pass? Do the Schema-routes values match in both repositories?

### Step 4 — Plan (no code)

Say **"plan iteration `<iteration>`"** (or paste the
[iteration-planning prompt](../prompts/iteration-planning-prompt.md)). The **be-iteration-planning**
skill runs Steps 0–7 and stops after each — Steps 1–3 run back to back with one stop:

| Skill step | What you answer or check |
| --- | --- |
| 0 — Confirm + gate | pick the iteration from the eligibility table; a Baseline only if you name one (`pnpm iteration:baseline`); then `pnpm iteration:intake <iteration> --check` — a failure stops everything |
| 1–3 — Read the drop (one stop) | **Inventory:** are the counts right — screens, flows, entities, operations? **Delta** (incremental): full / overlay: `pnpm iteration:diff <baseline> <iteration>` vs the designer's notes — are the findings intended? brief: `BRIEF.md` is the change list, and nothing else changed; always the Baseline's Standing deviations. **Reconcile:** for each PRD ↔ schema-routes mismatch: which source wins? Anything only the screens or the prototype say (not in the PRD or schema-routes, nor an accepted frontend request) becomes a Step 4 question — the plan never decides it |
| 4 — Blocking questions | the RED questions — ownership, scope (organization or narrower), lifecycle and delete policy, who may do what, background timing, notification channels, realtime, outside systems, and where new tables live (the domain for each group, and their plural snake_case names) |
| 5 — Route review | one sub-domain at a time in `plans/routes-final.md` ([template](routes-final-template.md)): its tables and connections, routes, permissions, errors and decisions with a recommendation — is it right? Your OK makes the sub-domain final; a change reopens it |
| 6 — KICKOFF.md + plans/ | the plan, the ROUTE ledger (one row per sub-domain of the route review, or per table, background piece, flow), the requirements, the stories |
| 7 — Self-check | the skill runs `pnpm iteration:status <iteration> ready-for-approval` |

**Reviewing as it goes — no PR diff.** From Step 1 the skill keeps three files current: the database
changes in `plans/db-changes.md` (the Mermaid data diagrams — open the DB Viewer URL it gives you and
click the iteration under ◇ Plans to see it drawn as Latest + its changes), the route review in
`plans/routes-final.md` (one section per sub-domain, final once you confirm it), the proposed routes in
`plans/route-changes.md` (a table per area) and the background work in `plans/worker-changes.md` (what
runs without a user, when, on failure, who is told). Anything existing that changes — a table, a
route, background work or a requirement — gets a **before → after** row. Every step ends with a **step review** — what changed, those review links,
what needs you, then continue or change; ask for any change right there.

### Step 5 — Approve

Review `KICKOFF.md` and `plans/`, then either:

```bash
pnpm iteration:status <iteration> approved
pnpm iteration:status <iteration> planning --reason "<what must change>"   # send it back
```

**Ask before approving:** is every sub-domain of the route review final? Is every coverage row covered
or out of scope? Is every RED answered? Is the ROUTE order right — schema first? Are the open AMBER items acceptable? From approval on,
`KICKOFF.md` and `intake-files/` are frozen.

### Step 6 — Kick off and build, one ROUTE row at a time

Say **"kickoff iteration `<iteration>`"** (or paste the
[kickoff iteration prompt](../prompts/kickoff-iteration-prompt.md)). The **be-kickoff-iteration**
skill confirms the iteration (eligible: `approved`, Baseline `none` or `done`/`frozen`), runs
`pnpm iteration:status <iteration> implementing`, then for every ROUTE row:

1. builds it through its driver, with its route-review section as the spec — a **NEW table** through the
   [staged-build prompt](../../getting-started/staged-build-prompt.md) (its Stage 1 is where you
   approve the table design, and its Stage 3 runs the tests the change selects); a **CHANGE table,
   flow or background work** through `/be-build-requirement` from the approved row (no draft review);
2. verifies it (`pnpm validate`, the row's acceptance and the tests the change can reach — `pnpm test:select --run`, chosen automatically; see [How tests are chosen](#how-tests-are-chosen));
3. writes the row into `AS-BUILT.md` — planned, actually built, difference, why, decision, commit;
4. checks the impact on upcoming rows — a **scope** change (a row added or removed, an acceptance
   changed, the order changed) stops and asks you first;
5. stops for your review.

At kickoff the skill also offers a `/goal` line whose condition is the iteration's Close. Set it to
let the rows run on without a stop each (rows may then run in parallel lanes): a row then ends with
a one-line report, a point `plans/routes-final.md` or the PRD left open is taken as the
recommendation (logged AMBER in `plans/decisions.md`), the rows are reviewed at Close — and a
conflict with what `plans/routes-final.md` states, a scope change or a RED question still stops
and asks.

**The plan proposes; agent-os decides.** The backend's agent-os — its skills, rules and agents — is
the expert: whenever the plan and agent-os disagree, or anything is unclear, agent-os wins, and it may
change the plan's names, types, paths or job details on the way. Every such change lands in `AS-BUILT.md` and is synced back
into `plans/db-changes.md`, `route-changes.md` and `worker-changes.md`; only a scope change stops for
you. **A route review is the exception:** its sub-domains are built exactly as `plans/routes-final.md` says, and
where agent-os cannot, the row stops and asks before anything differs.

**Ask after every row:** does what was built match the plan — and if not, is the reason in
`AS-BUILT.md`? Is anything deferred — and did you agree to it?

### How tests are chosen

Nobody picks tests by hand during an iteration, and nobody is asked. Every run — a row's verify, a fix
round, Close — runs the tests its change can reach: the selector follows imports, the domain map and the
files tests name; a migration counts for the domain that owns its tables; the full suite runs only when
the change touches shared code (dependencies, the test harness or gate tooling, auth, audit,
`src/shared`, `src/core`, `src/infrastructure`) or SQL no one domain owns. A check already green on a
tree the newer changes cannot reach is reused, not rerun — the push after a green Close included. Every
Close writes a report of how the tests were chosen and how they went, and adds a row to the running
[test selection log](../../reference/testing/test-selection-log.md), so a miss or a wasted run corrects
the rules. Detail: [testing-conventions.md › Selecting the affected tests](../../reference/testing/testing-conventions.md#selecting-the-affected-tests).

### Step 7 — Close

The skill runs the Close gates (be-kickoff-iteration › Close), `/be-pre-merge-review` — a critical or
major finding is fixed or accepted by you before `done` — checks each criterion of the `/goal` (when one was set) with its evidence, fills `plans/acceptance.md`, writes the `AS-BUILT.md` summary (planned-not-built,
built-not-planned, follow-ups) and the frontend's route map `plans/frontend-route-map.md` (sections 1, 2
and 4 by hand), writes the test report (`pnpm iteration:test-report <iteration>` → `plans/test-report.md`
and the iteration's row in the [test selection log](../../reference/testing/test-selection-log.md)), then:

```bash
pnpm iteration:frontend-map <iteration>   # section 3: every route
pnpm iteration:status <iteration> done
```

### Step 8 — Freeze and hand over

- If another iteration reached `main` meanwhile: resolve every overlap (the same entity, route or
  screen changed by both).
- In the last commit before the merge:

  ```bash
  pnpm iteration:status <iteration> frozen
  ```

- PR CI's **Iteration freeze** lane fails while an iteration the PR changes is not `frozen`, and on
  any edit to a merged frozen iteration other than a hash-keeping `--compact`. Run it before raising
  the PR: `pnpm iteration:freeze-check`.
- Under push-after-freeze (question 8), the agent asks once and pushes the frozen branch — the only
  push of the build. Otherwise agents never push. Raise the PR yourself — agents never open a PR or
  merge. After the merge the folder is never edited; a correction is a new `fix` iteration.

## Status at each step

| After step | Status |
| --- | --- |
| 2 — Open, 3 — Place the drop | `planning` |
| 4 — Plan | `ready-for-approval` |
| 5 — Approve | `approved` |
| 6 — Kick off | `implementing` |
| 7 — Close | `done` |
| 8 — Freeze | `frozen` |

`pnpm iteration:list` shows where every iteration stands.

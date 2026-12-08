# KICKOFF — fix-lock-order-upkeep-keys-2026-12-07-oqhz

## 1. Header

Iteration `fix-lock-order-upkeep-keys-2026-12-07-oqhz` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `b125f945718d`) · Schema-routes — ·
2026-12-07.

## 2. Goal and scope

No lock-order deadlock is left between a request and the partition upkeep, or between two units inserting the same
event keys. The follow-up of fix-store-lock-order-2026-12-07-kqxa (its P-D4); together they cover every case the
lock-order audit found ([decisions](plans/decisions.md) P-D4–P-D8).

- **Case 2 + 3, the partition upkeep (2D, [P-D6](plans/decisions.md)):** each upkeep call takes every lock it needs
  (the parent, the parts it drops, the DEFAULT part for a make, the tables the foreign keys point at) in one
  up-front statement, under a lock timeout below `deadlock_timeout`. On a timeout it holds nothing and counts a lock
  timeout; once it holds them it never waits again. Today it takes parent → referenced and waits up to 2 s while
  holding the parent. Tenant units take the two in both orders (measured), so no fixed order fixes it
  ([BRIEF](intake-files/BRIEF.md) › Why).
- **Case 4, the event keys (4A, [P-D4](plans/decisions.md)):** `insertNewKeys` inserts the keys sorted, so every
  caller inserts in one order whether `SCALED_SWEEPS_ENABLED` is on or off.
- **Out of scope:**
  - Removing foreign keys (2C).
  - Case 5 (go-live `FOR UPDATE`) and the two side findings, which are task cards ([P-D8](plans/decisions.md)).
  - Turning the flag on anywhere.
  - fix-webhook-deadlock-answer's retry and `503` (kept, [P-D11](plans/decisions.md)).
  - Routes, tables, columns, the frontend.

## 3. Locked decisions

- One lite iteration, branch `feat/instagram-automation`, brief, Baseline `none`
  ([P-D1](plans/decisions.md)).
- No push. No commit without the user's OK ([P-D2](plans/decisions.md)).
- The Test selection rule applies to every run ([P-D3](plans/decisions.md)).
- Case 4 → 4A ([P-D4](plans/decisions.md)).
- Case 2 → 2D, which supersedes 2A after measurement ([P-D5](plans/decisions.md), [P-D6](plans/decisions.md)).
- Case 3 is folded into 2D ([P-D7](plans/decisions.md)).
- Case 5 and the side findings are separate tasks ([P-D8](plans/decisions.md)).

## 4. Features and order

Two independent fixes, one flow each: the key sort (small, first), then the upkeep (a migration). R1 (red tests) → R2
(sort) → R3 (upkeep) → R4 (docs) → R5 (Close, freeze) → S8 (automated re-test).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Red tests first, on the real test database. **Upkeep:** two sessions against `app.fn_manage_time_partitions` (a drop and a make), with a tenant unit in shape X (an earlier `tenancy.organizations` read, then an insert into the parent) and shape Y (an insert first). Expect no `40P01` in either session, and the upkeep finishes or reports a lock timeout. Plus idle and behind-a-short-unit cases (AC-1b). **Keys** (flag off): a held test transaction inserts K1 and pauses, while a store unit delivers K2, K1 (the opposite order); then the held transaction inserts K2. One statement can't be paused midway, so the held transaction plays the other unit. Today: `40P01` (a lock retry). Fixed: the store waits on K1 while holding nothing, then both finish, each key once, no lock retry. Run red on today's code first (the upkeep in shape X, the keys) | flow | — | be-test-generator | AC-1, AC-1b, AC-2 | Claude | done |
| R2 | 4A: `insertNewKeys` sorts the keys (key, then day) with the same comparator as `lockEventKeys`, reused, not copied. TSDoc. No other change | change | R1 | `/be-build-requirement` (be-tsdoc-export-guard, be-change-completeness-guard) | AC-2, AC-3 | Claude | done |
| R3 | 2D: a new migration redefines `app.fn_manage_time_partitions`. Each call computes what it will make and drop, takes all their locks in one statement under the lock timeout ([P-D9](plans/decisions.md)), then holds nothing on a timeout, or makes and drops without waiting again. It keeps today's report shape, the open-run hold, the part limit, the DEFAULT row move and the referenced-table refusal. The upkeep tests that pin the 2 s wait move to the new timeout ([P-D10](plans/decisions.md)). Processor and repository TSDoc | change | R1 | be-db-migration-maintainer, be-sql-design-guard, be-rls-tenant-isolation-guard (the function's `SECURITY DEFINER` and its role), `/be-build-requirement` | AC-1, AC-1b, AC-3, AC-5 | Claude | done |
| R4 | Docs: the upkeep's and the webhook store's overviews (the lock rule), `src/POLICIES.md` / `src/PATTERNS.md` if they state the upkeep's timeout or the lock order, the migration's safety comment. Grep the literal `2s` / `2 s` across `src/`, `docs/` and `agent-os/` for mirrors | change | R2, R3 | be-overview-doc-maintainer, be-system-narrative-maintainer | — | Claude | done |
| R5 | Close and freeze: the Close gates under the Test selection rule, `/be-pre-merge-review`, `plans/acceptance.md`, `AS-BUILT.md`, `pnpm iteration:test-report`, `done`, `frozen`, the commit message in a file (no commit, no push) | flow | R1–R4 | be-kickoff-iteration › Close | AC-1–AC-5 | Claude | done |
| S8 | Step 8, the automated re-test on the frozen version: the bug tests, plus webhook deliveries replayed through the running stack while the upkeep runs (no real Instagram: the Meta fake, as in kqxa), plus the neighbouring tests, all under the Test selection rule. A failure goes back to step 2 | flow | R5 | bug fix process v4, step 8 | AC-4, S8-1–S8-3 | Claude | done |

## 6. Requirements index

`flow.upkeep-no-wait-while-holding` (AC-1, AC-1b, AC-3, WC-1) · `flow.event-keys-one-order` (AC-2, AC-3) · `quality.gates`
(AC-5) · step 8 (AC-4, S8-1–S8-3). Each row is in [`plans/acceptance.md`](plans/acceptance.md). Background work:
[`plans/worker-changes.md`](plans/worker-changes.md) (WC-1, CHANGED). No table or route change, so there is no
`db-changes.md` or `route-changes.md`. The migration redefines a function and changes no table.

## 7. Open AMBER items

- P-D9: the lock timeout's value and whether the function derives it from `deadlock_timeout`.
- P-D10: the 2 s tests move to the new timeout.
- P-D11: the retry and `503` are kept.

See [`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a: Baseline `none`. This changes how the upkeep built by WC-55 / AW2 (fix-dm-engine-hardening) waits for its
locks, and the order of `insertNewKeys`' rows. What they make, drop, keep and report is kept. Recorded in `AS-BUILT.md`.

## 9. Definition of done

- Every ROUTE row is `done`.
- `plans/acceptance.md` is filled, S8 rows included.
- `AS-BUILT.md` has its rows, the tests picked and skipped, and the verification.
- The Close gates are green for the picked tests, with a one-line risk per skip.
- `plans/test-report.md` is written.
- Status is `done`, then `frozen`.
- Changes stay in the working tree, with the commit message in a file. No commit, no push.

## 10. Verification

- **Acceptance (brief mode):** the `BRIEF.md` criteria (AC-1–AC-5) plus bug fix process v4 step 8 (S8-1–S8-3).
- **Full suite:** the migration redefines a shared database function, so `pnpm test:select` treats it as reaching
  everything (T-3: a shared object). Under the Test selection rule ([P-D3](plans/decisions.md)), the user still picks
  from a numbered table at every run, and `pnpm test:global` is always offered.
- **Red, then green:** the new cases run red on the old code first (the upkeep in shape X; the opposite key order),
  then green.
- **Test report:** the Close writes `plans/test-report.md` with the pick and the skips.

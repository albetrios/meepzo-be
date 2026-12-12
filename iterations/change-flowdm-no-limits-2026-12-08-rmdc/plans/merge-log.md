# Merge log — change-flowdm-no-limits-2026-12-08-rmdc

Rows built in a worktree lane (D37) and merged into the iteration branch `change/flowdm-no-limits`
(lane A, the main checkout). Each merge re-runs the static gates and the tests of the changed and
conflicted files on lane A (be-kickoff-iteration › Parallel lanes, rule 9).

| Row | Lane (worktree · branch) | Merged onto | Conflicts (file · sides · resolution · risk) | Re-run on lane A |
| --- | --- | --- | --- | --- |
| R5 | `/home/user/meepzo-be-lane-r5` · `lane/flowdm-r5` (built on R1 `8bd8c26`) | R2 `6363b95` | none — `git apply --3way` clean; `app.container.ts` also changed by R2, different hunks | typecheck; the R5 narrow set (unit, unit-db, global) — green |
| R3 | `/home/user/meepzo-be-lane-r3` · `lane/flowdm-r3` (built on R2) | R5 `ac2ba35` | none — `git apply --3way` clean (3 files applied directly, no base needed); R5 and R3 both touch `app.container.ts`, different hunks | static gates; the R3 narrow set (unit + global, unit-db, e2e, integration, security) — green after one test fix (see AS-BUILT R3 Verification) |
| R4 | `/home/user/meepzo-be-lane-r4` · `lane/flowdm-r4` (built on R2 + R3 as the lane saw them) | R3 `4b49b01` | none — `git apply --3way` clean (14 files applied directly); `user.integration.test.ts` also changed by R2 (notification kinds) and R4 (seat wording), different hunks, both kept | static gates; the R4 narrow set (unit + global + contract, unit-db, e2e, integration, security, performance) — green |
| R6 | `/home/user/meepzo-be-lane-r6` · `lane/flowdm-r6` (built on R2 + R3 + R4 as the lanes saw them) | R4 `7bb2d8d` | `src/tests/e2e/trial.e2e.test.ts` · lane A had R3's later fix of the "no pick" / "DMs queued" cases, the lane deletes both · took the lane's file whole (lane A's copy differed from the lane's base only in those cases) · low; the rest `git apply --3way` clean | static gates; the R6 narrow set (unit + global + contract, unit-db, e2e, integration, security) |
| R7 | `/home/user/meepzo-be-lane-r7` · `lane/flowdm-r7` (built on R2 + R3 + R4 as the lanes saw them) | R6 `4035b1a` | none — `git apply --3way` clean, 3 new files (the reset script, its unit test, its runbook) | static gates; the R7 narrow set (unit + global + contract, unit-db, e2e, integration) — green (one unit-db half rerun after a container restart) |

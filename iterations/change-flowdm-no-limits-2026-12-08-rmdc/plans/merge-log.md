# Merge log — change-flowdm-no-limits-2026-12-08-rmdc

Rows built in a worktree lane (D37) and merged into the iteration branch `change/flowdm-no-limits`
(lane A, the main checkout). Each merge re-runs the static gates and the tests of the changed and
conflicted files on lane A (be-kickoff-iteration › Parallel lanes, rule 9).

| Row | Lane (worktree · branch) | Merged onto | Conflicts (file · sides · resolution · risk) | Re-run on lane A |
| --- | --- | --- | --- | --- |
| R5 | `/home/user/meepzo-be-lane-r5` · `lane/flowdm-r5` (built on R1 `8bd8c26`) | R2 `6363b95` | none — `git apply --3way` clean; `app.container.ts` also changed by R2, different hunks | typecheck; the R5 narrow set (unit, unit-db, global) — green |

# Merge log — change-billing-and-team

One entry per merge of a lane into lane A (trial plan › Each merge). Merge tests are only
(A ∩ B) + C: A = the tests picked by lane A's files changed since the fork, B = the tests picked by
the merged lane's files changed since the fork, C = the tests picked by the conflict files.

| # | Merged | Into lane A at | Fork | Commit | Conflicts | A | B | A ∩ B | C | Result | `pnpm docs:all` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M1 | `lane/b-team` — R4 (f8be206), R6 (512212c) | 2026-12-09 19:05 IST | c010788 | 6992a38 | none | 599 kept (R1) | 51 kept (R4) + 0 (R6) | 35 files: unit 22, integration 9, unit-db 2, e2e 1, global 1 | 0 | 35 files, 423 tests passed in 2 min | run; only gitignored OpenAPI / Postman files changed |

## M1 notes

- The first merge commit stopped at the pre-commit's **OpenAPI / Postman drift** step: both lanes
  changed route docs (R1 the plan reads, R4 the membership update description). `pnpm docs:all`
  regenerated the gitignored OpenAPI and Postman files; the next commit passed every step.
- The commit message type `merge` is not allowed by commitlint; the merge uses `chore(iterations)`.
- A and B come from `pnpm test:select --changed-only` per row, with the run-everything files left out
  (trial option A) — the lists are on the progress page's Tests section.

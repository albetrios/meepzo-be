# Merge log — lane merges into lane A

Every lane merge into the iteration branch (be-kickoff-iteration › Parallel lanes rule 9): file · sides · resolution · risk.

| Date | Lane → lane A | Row | Conflicts (file · sides · resolution) | Risk | Re-run on lane A |
| --- | --- | --- | --- | --- | --- |
| 2026-12-11 | lane B (`feat/a4-lane-inbox`, uncommitted diff) → `feat/notifications-links-tags-and-inbox` | R6 | none — 5 changed files applied with `git apply`, 2 new migrations and the notes copied | low: schema-only, nullable columns, no back-fill | R6 narrow set (AS-BUILT › Verification — R6) |

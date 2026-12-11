# Merge log — lane merges into lane A

Every lane merge into the iteration branch (be-kickoff-iteration › Parallel lanes rule 9): file · sides · resolution · risk.

| Date | Lane → lane A | Row | Conflicts (file · sides · resolution) | Risk | Re-run on lane A |
| --- | --- | --- | --- | --- | --- |
| 2026-12-11 | lane B (`feat/a4-lane-inbox`, uncommitted diff) → `feat/notifications-links-tags-and-inbox` | R6 | none — 5 changed files applied with `git apply`, 2 new migrations and the notes copied | low: schema-only, nullable columns, no back-fill | R6 narrow set (AS-BUILT › Verification — R6) |
| 2026-12-11 | lane C (`feat/a4-lane-notify`, uncommitted diff) → `feat/notifications-links-tags-and-inbox` | R9 | none — `git apply --3way`; `src/shared/locales/en/errors.json` and `es/errors.json` (R5 added contact-tag keys on lane A, lane C added `notificationChannelNotOffered`) merged clean, both key sets checked present | medium: the nine kinds stop writing in-app rows — every suite that read them re-run | R9 set (AS-BUILT › Verification — R9) |
| 2026-12-11 | lane C (`feat/a4-lane-notify` reset to `714e30f`, uncommitted diff) → `feat/notifications-links-tags-and-inbox` | R10 | `plans/lane-c-notes.md` — lane A held the R9 notes (committed in `57bf5d5`), lane C the R10 notes → took lane C's; `errors.json` en / es merged clean (both key sets present, 251 keys each) | low: additive segment condition and a contact count | R10 set (AS-BUILT › Verification — R10) |
| 2026-12-11 | lane B (`feat/a4-lane-inbox`, uncommitted diff, 39 files) → `feat/notifications-links-tags-and-inbox` | R7, R8 | none — `git apply --3way` after the R10 commit (it refused while R10 was uncommitted: "does not match index"); `plans/lane-b-notes.md` merged into AS-BUILT, decisions and the change files by hand | low — static gates and the R7/R8 test groups re-run on lane A, green |

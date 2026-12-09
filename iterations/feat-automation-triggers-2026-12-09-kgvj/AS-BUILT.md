# feat-automation-triggers-2026-12-09-kgvj — as built

Baseline: none · KICKOFF.md approved 2026-12-09 (T-D27) · rows run on to Close without stops (T-D26); rows are
reviewed at Close.

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Schema: `keyword_match` (+ backfill), `active_starts_at`, `active_ends_at`, `from_post`, the checks (ATC1) | `migrations/20261209092314_app_automations_triggers.sql` (3 columns, back-fill between NO FORCE / FORCE RLS, 2 new checks, 3 re-added NOT VALID) + `…092315_…_checks.sql` (VALIDATE each); `automation.schema.ts`, `automation.constants.ts` (`AUTOMATION_KEYWORD_MATCHES`, `AUTOMATION_DEFAULT_KEYWORD_MATCH`, `AUTOMATION_KEYWORD_MATCH_TRIGGER_TYPES`, `AUTOMATION_WINDOW_MIN_MILLISECONDS`, `AUTOMATION_WINDOW_STATES`, `from_post`, story `between`); `docs/database/meepzo-be.dbml`. Verified: `pnpm db:migrate:lint` 0 violations; `pnpm db:migrate --reset` + `db:seed:full` green; `constraint-validation.integration` + `automation.repository.db.unit` 6/6 | `chk_automations_live_trigger_fields` requires a keyword for `dm_keyword` only (unless `any`), not for all six keyword triggers | the first draft refused live comment automations with no keywords and the default mode — exactly what today's frontend and the previous release write during a rolling deploy | T-D28 | — | — |

## Revisions to upcoming rows

none

## Summary

(written at Close)

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty for an initial iteration),
minus what this iteration resolved, plus its new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
| Keywords on comment-type triggers | keywords are required unless `any` (`BRIEF.md:10`) | on `comment`, `live_comment`, `ad_comment`, `story_reply`, `shared_post` no keywords still mean `any`; a save that omits `keyword_match` infers it; an explicit other mode with no keywords fails go-live | feat-automation-triggers-2026-12-09-kgvj | T-D28 |

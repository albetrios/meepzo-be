# feat-never-silent-2026-12-02-cvwd — as built

Baseline: none · KICKOFF.md approved 2026-12-02 (N-D17: all rows in one run, reviewed at Close)

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Automation trace — routes-final § 1 | Migration `20261202110000_app_automation_comment_logs_nothing_matched.sql`: `overall_status` widened to `varchar(20)` and its CHECK adds `nothing_matched`; `automation_id` **and `automation_name`** nullable, tied by `chk_automation_comment_logs_automation_set`. The engine writes a `nothing_matched` log when the account has a live comment / Live / ad-comment automation (no outcome count). Readers: the outcome lookups and the comment inbox already skip it (they filter `ignored` / a sent reply); the broadcast segment's `commented` count now excludes it so its meaning stays. `automation-outcome/automation-trace.{types,util,service}.ts` + `listTraceLogs` / `listTraceMessages` in the outcome repository; fix codes (not translated text, like route 7's `fix`). Route 1 `GET …/comments/{instagram_comment_id}/trace` (instagram-comment service / controller / routes), route 2 `GET /contacts/{contact_id}/trace` (contact port `automationTraceReader`, wired in the app container; the same `automation_id` filter as the outcome lookup). Registries: route catalog, organization scope, success statuses, authorization model, authz runtime coverage, query-schema map, OpenAPI response map + schemas, domain wiring. Overviews (automation-outcome, automation-run) | `automation_name` nullable too (its NOT NULL would refuse a log without an automation); `overall_status` widened (`nothing_matched` is 15 characters); the comment id is the public id and `found_by` dropped | agent-os / the schema; N-D18 | N-D7, N-D18 | (this row's commit) | — |

## Verification

| Row | Command | Result |
| --- | --- | --- |
| R1 | `pnpm db:migrate:lint` (0 violations), `pnpm db:migrate --reset`; `pnpm vitest run` the automation-outcome folder (trace util unit, outcome + trace integration), automation-run service unit + repository db, the instagram-comment folder, the broadcast-segment folder, app domain wiring, authz runtime coverage | 22 files green (179 tests, the wiring order fixed); typecheck, Biome, `pnpm tsdoc:check` 0/0; the engine's own `nothing_matched` write is proven end to end in R6 |

## Revisions to upcoming rows

none

## Summary

(written at Close)

## Standing deviations

(written at Close)

# feat-never-silent-2026-12-02-cvwd — as built

Baseline: none · KICKOFF.md approved 2026-12-02 (N-D17: all rows in one run, reviewed at Close)

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Automation trace — routes-final § 1 | Migration `20261202110000_app_automation_comment_logs_nothing_matched.sql`: `overall_status` widened to `varchar(20)` and its CHECK adds `nothing_matched`; `automation_id` **and `automation_name`** nullable, tied by `chk_automation_comment_logs_automation_set`. The engine writes a `nothing_matched` log when the account has a live comment / Live / ad-comment automation (no outcome count). Readers: the outcome lookups and the comment inbox already skip it (they filter `ignored` / a sent reply); the broadcast segment's `commented` count now excludes it so its meaning stays. `automation-outcome/automation-trace.{types,util,service}.ts` + `listTraceLogs` / `listTraceMessages` in the outcome repository; fix codes (not translated text, like route 7's `fix`). Route 1 `GET …/comments/{instagram_comment_id}/trace` (instagram-comment service / controller / routes), route 2 `GET /contacts/{contact_id}/trace` (contact port `automationTraceReader`, wired in the app container; the same `automation_id` filter as the outcome lookup). Registries: route catalog, organization scope, success statuses, authorization model, authz runtime coverage, query-schema map, OpenAPI response map + schemas, domain wiring. Overviews (automation-outcome, automation-run) | `automation_name` nullable too (its NOT NULL would refuse a log without an automation); `overall_status` widened (`nothing_matched` is 15 characters); the comment id is the public id and `found_by` dropped | agent-os / the schema; N-D18 | N-D7, N-D18 | (this row's commit) | — |
| R2 | Automation test — routes-final § 2 rev 2 | **Folded into route 35** `POST /automations/{automation_id}/keyword-test` (N-D19) instead of a new route 3: `automation/automation-test.{service,util}.ts` own route 35 now (moved out of `AutomationService` with its helpers `keywordTestMatch`, `defaultKeywordTestSource`, `keywordTestReason` — not copied). Body: exactly one of `text` / `instagram_comment_id` (`igco_…`), + optional `instagram_media_id`, `contact_id` (`con_…`), strict. Answer: every old field + `would_start`, `steps[]` (`live` → `matched` → `allowed` → `started`, `passed` / `stopped` / `not_checked` with a reason), `checked_with`. `matched` adds `other_answers_first` (a live automation only) and the post check through the engine's `commentCandidateGroup`; `allowed` mirrors the engine's comment gate (thread replies off and the email wait only for a comment source; opted out stops only a no-keyword automation — D49); `started` uses the engine's `buildOnceKey` / `onceReasonOf` against her sent runs and her open run read **without a lock** (`findForAutomationAndContact`, `hasEmailWaitOfOtherAutomation` — new read-only repository methods; the engine's locked path unchanged); a comment replaces her open run, other starts hold (`run_in_progress`). Kinds outside the gate check (not comment / Live / ad comment / keyword DM) answer `allowed` / `started` `not_checked` (`kind_not_checked`). Ports (AUC13), wired in the app container: the stored comment by public id (`InstagramCommentRepository.findAutomationTestFactsByPublicId` — text, post, publish time, thread reply, commenter) and her limits (`ContactService.readAutomationTestContact`). OpenAPI response schema + example, route description, locale key `validation.automationTestTextOrComment` (en/es), automation overview | Route 3 not built — folded into route 35 (the reuse rule); `400 automation_not_testable` dropped; a stored comment's commenter is her contact when no `contact_id` is given | CLAUDE.md › Reuse before you create; N-D19 | N-D9, N-D19 | (this row's commit) | — |

## Verification

| Row | Command | Result |
| --- | --- | --- |
| R1 | `pnpm db:migrate:lint` (0 violations), `pnpm db:migrate --reset`; `pnpm vitest run` the automation-outcome folder (trace util unit, outcome + trace integration), automation-run service unit + repository db, the instagram-comment folder, the broadcast-segment folder, app domain wiring, authz runtime coverage | 22 files green (179 tests, the wiring order fixed); typecheck, Biome, `pnpm tsdoc:check` 0/0; the engine's own `nothing_matched` write is proven end to end in R6 |
| R2 | unit: `automation-test.service.unit.test.ts` (14 — the old route-35 cases moved here, every step state, 404s) + `automation.service.unit.test.ts`; HTTP: route 35 in `automation.integration.test.ts` (stored comment with her pause, a draft's `not_checked`, exactly-one / strict 400s, BOLA 404 for comment and contact, `automation_runs` / `automation_comment_logs` / `automation_outcome_day_counts` counts unchanged); then the automation, contact and instagram-comment folders, app wiring, authz coverage, permission matrix | 56 files green (990 tests) after one fix — the domain-wiring list gained `automationTestService`; typecheck, Biome, `pnpm tsdoc:check` 0/0, `pnpm routes:catalog`, `pnpm docs:all`. The locale key puts the whole suite on the escalation list: it runs at Close |

## Revisions to upcoming rows

- **R6** (flow e2e): the test step calls route 35 `…/keyword-test` with `instagram_comment_id`, not `/test` (N-D19).
- **R7** (Close): `plans/acceptance.md` AC-4 is proven on route 35; the frontend route map lists route 35's new fields, no route 3.

## Summary

(written at Close)

## Standing deviations

(written at Close)

# fix-tag-intake-ageing-2026-12-04-kcan — as built

Baseline: none · KICKOFF.md go (lite) 2026-12-04 — the user's overnight brief gave every approval in advance
([P-D3](plans/decisions.md), [P-D9](plans/decisions.md)) · built in the detached worktree `meepzo-be-wt-reconnect`
on `eaac7a30`; changes staged, not committed ([P-D4](plans/decisions.md))

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests first: a bulk tag job raised after 10 min behind a waiting DM, 9 min stays; a one-contact tag job to the tail after 2 min; under a DM stream the tag job taken once raised | `instagram-comment-intake-raise.db.unit.test.ts` › "raises a bulk tag-intake job (priority 10) waiting over 10 minutes to the tail of priority 1, behind the waiting DM job; at 9 minutes it stays (fix-tag-intake-ageing, TB-18)" (the real `enqueueInstagramTagEventIntake`, 2 contacts → priority 10; raise at +9 min → 0, at +11 min → 1; take order DM, tag job, a DM added after) and "raises a one-contact tag-intake job (priority 5) waiting over 2 minutes to the tail of priority 1, while a comment job goes to its head" (order comment, DM, tag job). `instagram-comment-intake-ageing.integration.test.ts` › "takes an aged bulk tag-intake job once the pick-up has raised it, after the DMs already waiting (fix-tag-intake-ageing, TB-18)" (the real every-minute pick-up, a worker taking by hand) | none | — | P-D2, P-D5, P-D6 | staged (the user commits) | Claude (overnight go) |
| R2 | The raise takes tag-intake jobs (both bands, the tail); the band-order test updated | `queues/instagram-webhook.queue.ts`: `TAG_EVENT_INTAKE_JOB_ID_PREFIX` (also used by `enqueueInstagramTagEventIntake`'s job id and deduplication id); `COMMENT_INTAKE_RAISE_BANDS` → `INTAKE_RAISE_BANDS`, each band with its `kinds` (`RaisedIntakeJobKind`: id prefix, job name, `lifo`) — 5: comments (head), tag jobs (tail); 10: comments (tail), tag jobs (tail); `raiseOneIntakeJob` checks the kind's job name and raises with the kind's `lifo`; `raiseJobsInPage` matches each id to a kind. Same page read, add-order stop at the first young raisable job, `ZSCORE` band check, skip and failure rules. TSDoc of the raise, the result, the tag enqueue, the constants (`INSTAGRAM_COMMENT_INTAKE_AGE_MINUTES`, `INSTAGRAM_FLOODED_COMMENT_INTAKE_AGE_MINUTES`, `INSTAGRAM_TAG_EVENT_INTAKE_PRIORITY`), the reclaim job and the tag pick-up. The band-order test: its 30-minute one-contact tag job is now raised (`raisedCount` 2, loaded first) | private helpers renamed (`raiseOneIntakeJob`, `raiseAgedJobsOfBand`, `raiseJobsInPage`, `IntakeRaiseOutcome`); the exported names and log events kept | P-D7 | P-D2, P-D5–P-D8 | staged | Claude (overnight go) |
| R3 | Docs | `src/POLICIES.md` (`INSTAGRAM_COMMENT_INTAKE_AGE_MINUTES`, `INSTAGRAM_FLOODED_COMMENT_INTAKE_AGE_MINUTES`: tag jobs, TB-18), `src/FLOWS.md` (new line "A tag change behind a DM stream"), `instagram-webhook.overview.md` (two places), `docs/reference/runtime/workers-and-events.md` (the reclaim row) | none | — | — | staged | Claude (overnight go) |
| R4 | Acceptance and close | `plans/acceptance.md` filled; the gates below; `plans/test-report.md`; Status `done`, then `frozen`; changes staged; commit message in a file | the full Close (`pnpm ci:local --selected`, `pnpm sonar:scan`, `/be-pre-merge-review`) not run — the brief's gate list | P-D9 | P-D9 | staged | — |

## Verification

All runs in the worktree's own test lane (`pnpm test:lane`: its own test databases and Redis database — never the
live `meepzo` / `meepzo_ti` databases).

| # | Test | Command | Result |
| --- | --- | --- | --- |
| 1 | Red proof — the three new cases on the old code (before R2) | `vitest run --project unit-db --project integration` on the raise and ageing files `-t "fix-tag-intake-ageing"` | **red as expected, 3 failed**: bulk tag job `raisedCount` 0 where 1; one-contact `raisedCount` 1 where 2 (only the comment raised); integration `raisedCommentJobCount` 0 where 1 |
| 2 | Green — the raise, ageing, reclaim unit and queue unit files | `vitest run --project unit-db --project unit --project integration` on the four files | **4 files, 33 / 33 passed** |
| 3 | Nearby unit: every instagram-webhook unit and unit-db file, the contact tag-event and bulk-action tests | `vitest run --project unit-db --project unit src/domains/app/sub-domains/instagram-webhook src/domains/app/sub-domains/contact/contact-tag-event …contact-bulk-action…` | **35 files, 498 passed, 2 skipped** (skips already in the suite) |
| 4 | Nearby integration: instagram-webhook, contact | `vitest run --project integration src/domains/app/sub-domains/instagram-webhook src/domains/app/sub-domains/contact/__tests__/integration` | **4 files, 152 / 152 passed** |
| 5 | Static | `pnpm lint`, `pnpm typecheck`, `pnpm tsdoc:check`, the object-params global test, markdownlint on the changed docs | clean (TSDoc 0 / 0; object-params passed) |

## Standing deviations

None. Built behaviour touched: fix-webhook-intake-load P-D8 (the raise read comment jobs only → comment and tag-intake
jobs); the raise test that pinned a 30-minute tag job as never raised.

## Revisions to upcoming rows

None.

## Summary

A bulk tag change's intake jobs (priority 10) and a one-contact tag job (priority 5) no longer wait without end
behind a DM stream: the every-minute raise moves them after 10 and 2 minutes to the tail of priority 1, behind the
DMs already waiting — the tag step's hand-over and the tag pick-up's re-add alike — so `tag_added` automations run
under load. No migration, no route change.

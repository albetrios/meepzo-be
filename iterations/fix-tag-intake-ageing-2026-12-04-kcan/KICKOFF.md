# KICKOFF — fix-tag-intake-ageing-2026-12-04-kcan

## 1. Header

Iteration `fix-tag-intake-ageing-2026-12-04-kcan` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `4e951985c39a`) · Schema-routes — · 2026-12-04.

## 2. Goal and scope

Tag-intake jobs can no longer wait without end behind a steady stream of priority-1 intake jobs: fake test TB-18
(1,000 tag events of a bulk action, both `intake-tag-events` jobs at priority 10 never started after 33 min, no run of
the live `tag_added` automation).

- In scope: the queue's every-minute raise (`raiseAgedInstagramCommentIntakeJobs`, `queues/instagram-webhook.queue.ts`)
  takes `intake-tag-events` jobs too — priority 10 after 10 min, priority 5 after 2 min, both to the tail of priority 1;
  TSDoc (the raise, the constants, the reclaim job), `src/POLICIES.md`, `src/FLOWS.md`, the webhook overview,
  `docs/reference/runtime/workers-and-events.md`; the regression tests (red today).
- Out of scope: schema, migrations, routes, the priorities' values, the bulk piece size, the tag pick-up's timing and
  its one-day window, the DM backlog's throughput, the frontend ([BRIEF](intake-files/BRIEF.md) › Out of scope).

## 3. Locked decisions

- Not an accepted starvation ([P-D1](plans/decisions.md)); option A — extend the raise to tag-intake jobs
  ([P-D2](plans/decisions.md)), both bands ([P-D5](plans/decisions.md)), the tail of priority 1
  ([P-D6](plans/decisions.md)); names kept ([P-D7](plans/decisions.md)); the pick-up's re-add unchanged
  ([P-D8](plans/decisions.md)).
- Lite, backend only, the detached worktree; staged only, no commit by Claude, no push ([P-D3](plans/decisions.md),
  [P-D4](plans/decisions.md)); the brief's gates ([P-D9](plans/decisions.md)).

## 4. Features and order

One flow. R1 (tests, red) → R2 (the raise, green) → R3 (docs) → R4 (close).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests first: `instagram-comment-intake-raise.db.unit.test.ts` — a bulk tag job (real `enqueueInstagramTagEventIntake`, 2 contacts, priority 10) at 11 min → priority 1 behind a waiting DM job, at 9 min stays; a one-contact tag job (priority 5) at 3 min → the tail of 1. `instagram-comment-intake-ageing.integration.test.ts` — under a DM stream a priority-10 tag job is not taken before the pick-up and is taken after the DMs already waiting once it raised it | flow | — | be-test-generator | AC-1–AC-3 | Claude | done |
| R2 | The raise: each band lists the job kinds it raises (`intake-comments-` with the band's head / tail, `intake-tag-events-` at the tail); the name check follows the kind; same add-order stop, `ZSCORE` check, skip and failure rules; the existing band-order test updated (its 30-minute tag job is now raised); TSDoc | change | R1 | `/be-build-requirement` (be-tsdoc-export-guard) | AC-1–AC-4 | Claude | done |
| R3 | Docs: `src/POLICIES.md`, `src/FLOWS.md`, `instagram-webhook.overview.md`, `docs/reference/runtime/workers-and-events.md` (the reclaim row) | change | R2 | be-system-narrative-maintainer, be-overview-doc-maintainer | — | Claude | done |
| R4 | Acceptance and close — `plans/acceptance.md`, the gates (P-D9), `iteration:test-report`, `done`, `frozen`, staged + commit message file | flow | R1–R3 | — | AC-1–AC-5 | Claude | done |

## 6. Requirements index

`flow.tag-intake-ageing` (AC-1–AC-3); each `BRIEF.md` acceptance criterion is one row of
[`plans/acceptance.md`](plans/acceptance.md). No route, table or worker registration change (no change files).

## 7. Open AMBER items

P-D5 (both bands), P-D6 (the tail), P-D7 (names kept), P-D8 (pick-up re-add left) — [`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`. Changes built behaviour of fix-webhook-intake-load P-D8 (the raise read comment jobs only)
and the raise test that pinned a tag job as never raised. Recorded in `AS-BUILT.md`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its rows and verification; the P-D9 gates
green; `plans/test-report.md`; Status `done`, then `frozen`; changes staged, commit message in a file.

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria (AC-1–AC-5). Touches `src/domains/app/sub-domains/instagram-webhook/`
and docs — nothing on the escalation list, so no full suite. Tests: the new cases red on the old code, then green;
every instagram-webhook unit, unit-db and integration file; the contact tag-event tests.

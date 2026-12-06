# KICKOFF — fix-tag-step-lost-update-2026-12-06-xapv

## 1. Header

Iteration `fix-tag-step-lost-update-2026-12-06-xapv` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `3505444f5ab1`) · Schema-routes — · 2026-12-06.

## 2. Goal and scope

An automation's tag step never overwrites a tag change made at the same moment by the owner (routes 20 and 21) or a
bulk piece (B-03, verified live, P-D1).

- In scope: `ContactRepository.lockLiveById` gains a `strength` option (`'key share'` default, `'no key update'`).
  `ContactService.addContactTags` locks the contact `FOR NO KEY UPDATE` and reads the tags from the locked row, then
  merges and writes as today. TSDoc on both (the "no other write races this one" claim is corrected). The regression
  test (red today), plus the unit test's mock moving from `findLiveById` to `lockLiveById`.
- Out of scope: migrations, routes, `mergeContactTags`, the run engine's `lockLiveContact` (stays `KEY SHARE`), the
  frontend, and the pre-existing route-20-pause vs run-unit lock path ([BRIEF](intake-files/BRIEF.md) › Out of
  scope).

## 3. Locked decisions

- Lock then read ([P-D2](plans/decisions.md)), reusing `lockLiveById` with a strength
  ([P-D6](plans/decisions.md)); no new lock-order edge ([P-D7](plans/decisions.md)).
- Lite, backend only, on `feat/instagram-automation`; local commits only (each one asked first), never push
  ([P-D3](plans/decisions.md), [P-D4](plans/decisions.md)).
- Test selection rule before every test run ([P-D5](plans/decisions.md)); step 8 is automated
  ([P-D8](plans/decisions.md)).

## 4. Features and order

One flow. R1 (test, red) → R2 (fix, green) → R3 (docs) → R4a (the step-8 replay test, added at Close) → R4 (close and freeze) → R5 (step 8 re-test).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression test first, in `contact.service.db.unit.test.ts`: a second real connection opens a transaction, locks the contact `FOR NO KEY UPDATE` and appends `B`. `addContactTags(['C'])` starts in a worker unit. Once its backend waits on a lock (`pg_stat_activity`), the other side commits. Expect tags `A, B, C`, and `added` only for `C`. Red on today's code | flow | — | be-test-generator | AC-1 | Claude | done |
| R2 | The fix: `lockLiveById({ …, strength })`; `addContactTags` calls it with `'no key update'` in place of `findLiveById`; the unit test's mock follows; TSDoc on both | change | R1 | `/be-build-requirement` (be-tsdoc-export-guard) | AC-1, AC-2, AC-4 | Claude | done |
| R3 | Docs: `contact.overview.md` (the tag step's lock), and grep for other mirrors of the "no other write" claim | change | R2 | be-overview-doc-maintainer | AC-4 | Claude | done |
| R4a | Step 8's webhook replay, built before the freeze (added at Close, the user's go): a new case in `instagram-comment-to-dm.e2e.test.ts`. A signed comment goes through route 17, intake, the run and the reply/slow-lane DM; its result save runs the tag step while a route-20-shaped unit holds her row and adds `vip`. Expect both tags. Red-checked with the fix undone | flow | R1–R3 | be-test-generator | AC-3 | Claude | done |
| R4 | Close: the gates under the Test selection rule, `/be-pre-merge-review`, `plans/acceptance.md`, `iteration:test-report`, `done` → `frozen`, local commit (asked) | flow | R1–R3 | be-kickoff-iteration › Close | AC-1, AC-2, AC-4 | Claude | done |
| R5 | Step 8 automated re-test on the frozen version: the bug test, a webhook replay through the running API and worker with a concurrent tag add on the same contact (database values), and the neighbouring tests, all picked by the user | flow | R4 | — | AC-3 | Claude | done |

## 6. Requirements index

`flow.tag-step-lost-update` (AC-1–AC-4); each `BRIEF.md` acceptance criterion is one row of
[`plans/acceptance.md`](plans/acceptance.md). No table, route or worker registration change, so there are no change
files.

## 7. Open AMBER items

P-D6 (reuse `lockLiveById` with a strength), P-D7 (lock order and the fast claim): see
[`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its rows, the test picks and the skips;
`plans/test-report.md`; Status `done`, then `frozen`; the step 8 proof recorded; a local commit, never pushed.

## 10. Verification

Brief mode: the `BRIEF.md` acceptance criteria (AC-1–AC-4). Touches
`src/domains/app/sub-domains/contact/contact.service.ts`, `contact.repository.ts`, their tests and the overview.
Tests: only the ones the user picks from the numbered table at each run (P-D5).

# KICKOFF — fix-webhook-intake-load-2026-12-03-apah

## 1. Header

Iteration `fix-webhook-intake-load-2026-12-03-apah` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `5ad646eb0ca7`) · Schema-routes — · 2026-12-03.

## 2. Goal and scope

Instagram webhook intake under load: (1) a 1,000-entry Meta delivery of one account answers in well under 5 s,
every event still saved once before OK (fake test TB-28 took ~60 s); (2) a flooded account's comment intake jobs
(priority 10) can no longer wait without end behind a steady DM stream (verified in `meepzo_ti` / Redis: 17–26 min,
no attempt).

- In scope: `InstagramWebhookService` (route 61's store: batches per account, the fallback, counts and logs), a new
  constant `INSTAGRAM_WEBHOOK_STORE_BATCH_EVENTS` (250), the queue's aged comment raise (the priority-10 band, 10 min,
  tail of priority 1), a new constant `INSTAGRAM_FLOODED_COMMENT_INTAKE_AGE_MINUTES` (10); TSDoc, route 61's
  description, `src/POLICIES.md`, `src/FLOWS.md`, the webhook overview; the regression tests (red today).
- Out of scope: schema, migrations, indexes, the priorities' values, the soft limit, the flood rule, the store's
  concurrency and slots, the DM backlog's throughput, the frontend ([BRIEF](intake-files/BRIEF.md) › Out of scope).

## 3. Locked decisions

- Problem 1: option A — batches of one account's entries ([P-D1](plans/decisions.md)); a data error re-stores the
  batch entry by entry ([P-D4](plans/decisions.md)); 250 events ([P-D5](plans/decisions.md)).
- Problem 2: P-D12 is not an accepted starvation ([P-D7](plans/decisions.md)); option A — age priority 10 after
  10 min to the tail of priority 1 ([P-D8](plans/decisions.md), [P-D9](plans/decisions.md)).
- Lite, backend only, the detached worktree; staged only, no commit by Claude, no push ([P-D2](plans/decisions.md),
  [P-D3](plans/decisions.md)).

## 4. Features and order

Two flows. R1 (Problem 1 tests, red) → R2 (batch store, green) → R3 (Problem 2 test, red) → R4 (the raise, green) →
R5 (docs) → R6 (close).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests first, `instagram-webhook.integration.test.ts`: one delivery of 1,000 entries of one account (500 comments, 500 DMs) — 200, 1,000 events once in delivery order, ≤ 4 `recordReceivedEvents` units, time logged; the repeat stores nothing; a refused entry inside a batch (D53) | flow | — | `/be-build-requirement` (be-test-generator) | AC-1, AC-2, AC-3 | Claude | done |
| R2 | `storeEntriesByAccount` cuts each account's queue into batches of ≤ 250 events; one lookup, one store unit, one `entry_stored` line and one intake add per kind group per batch; per-entry fallback on a data error; counts per entry; `INSTAGRAM_WEBHOOK_STORE_BATCH_EVENTS`; service unit tests updated where they pinned one unit per entry | change | R1 | `/be-build-requirement` (be-tsdoc-export-guard) | AC-1–AC-3 | Claude | done |
| R3 | Regression test first, `instagram-comment-intake-raise.db.unit.test.ts`: a priority-10 comment job of 11 min → priority 1 behind a waiting DM job; 9 min stays 10 | flow | — | be-test-generator | AC-4 | Claude | done |
| R4 | `raiseAgedInstagramCommentIntakeJobs` reads the priority-5 band (2 min, head of 1, `lifo`) and the priority-10 band (10 min, tail of 1); `INSTAGRAM_FLOODED_COMMENT_INTAKE_AGE_MINUTES`; reclaim TSDoc | change | R3 | be-tsdoc-export-guard | AC-4 | Claude | done |
| R5 | Docs: route 61's description, `src/POLICIES.md` (new and changed entries), `src/FLOWS.md`, `instagram-webhook.overview.md` | change | R2, R4 | be-system-narrative-maintainer, be-overview-doc-maintainer | — | Claude | done |
| R6 | Acceptance and close — `plans/acceptance.md`, the gates (P-D10), `done`, `frozen`, staged + commit message file | flow | R1–R5 | — | AC-1–AC-5 | Claude | done |

## 6. Requirements index

`flow.webhook-store-batches` (AC-1–AC-3), `flow.flooded-comment-ageing` (AC-4); each `BRIEF.md` acceptance criterion
is one row of [`plans/acceptance.md`](plans/acceptance.md). No route contract, table or worker change (no change
files); route 61's description gains one sentence.

## 7. Open AMBER items

P-D4 (fallback rule), P-D5 (250), P-D6 (per-key lock left), P-D9 (10 min) — [`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`. Narrows fix-instagram-pipeline-tuning P-D12 (priority 10 is now raised after 10 min, to the
tail of priority 1) and changes launch WH9's "one unit per entry" to one unit per batch of one account's entries.
Recorded in `AS-BUILT.md`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its rows and verification; `pnpm lint`,
`pnpm typecheck` and the selected tests green; Status `done`, then `frozen`; changes staged, commit message in a file.

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria (AC-1–AC-5). Touches `src/domains/app/sub-domains/instagram-webhook/`,
one constant in `src/shared/constants/instagram.constants.ts` and docs — nothing on the escalation list, so no full
suite. Tests: the new cases red on the old code, then green; every instagram-webhook unit, unit-db and integration file.

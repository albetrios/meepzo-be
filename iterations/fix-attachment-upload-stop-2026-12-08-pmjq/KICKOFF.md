# KICKOFF — fix-attachment-upload-stop-2026-12-08-pmjq

## 1. Header

Iteration `fix-attachment-upload-stop-2026-12-08-pmjq` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `8da5dd761b09`) · Schema-routes — · 2026-12-08.

## 2. Goal and scope

When Meta refuses a message file's upload with a stop answer (too fast, blocked, account flagged, login expired,
account not shared, access off, app not approved, app limit), the sender starts no stop: `sendClaimed`'s
file-not-ready branch lets `settle` decide the outcome but passes `null` to `applyStops`, so the message goes back with
no wait and the next turn uploads again to the same throttled or logged-out account. Found by the pre-merge review of
`fix-never-connected-retry-and-attachment-claim-2026-12-08-ccqm`; it predates that fix and holds with the fence on or
off.

In scope: `InstagramSendCoreService.sendClaimed` (`instagram-send-core.service.ts`) — decide the outcome once in the
file-not-ready branch and pass it to `settle` and `applyStops`; its TSDoc and `instagram-sending.overview.md`; the
regression tests (red today), fence on and off.

Out of scope ([BRIEF](intake-files/BRIEF.md) › Out of scope): the stop ladders, the app-limit scopes and the break
ports; the attachment service's classification of the upload error; other places an outcome is decided; migrations;
meepzo-fe.

## 3. Locked decisions

- Option **A** — decide once, then `settle` and `applyStops` ([U-D1](plans/decisions.md)).
- Lite, backend only, `feat/instagram-automation` on top of `b9f66e8` ([U-D2](plans/decisions.md)); **no push, no PR,
  no commit until the user asks** ([U-D3](plans/decisions.md)).
- **Test selection rule** — before ANY test run, a numbered table, the user picks, only those run; this overrides the
  repository's "chosen automatically" default ([U-D4](plans/decisions.md), RED).
- The final proof is the step-8 automated re-test, no real account ([U-D5](plans/decisions.md)).

## 4. Features and order

One flow. R1 (bug tests, red) → R2 (the fix) → R3 (docs) → R4 (close). Step 7 (freeze) and step 8 (automated re-test)
follow R4 under the bug fix process.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Bug tests first, in `instagram-send-core.service.db.unit.test.ts` (real database): the attachment service's upload rejecting with a `MetaGraphApiError` — code 613 → an open lane stop row for the message's lane (+ broadcast), message `waiting`, `tries` unchanged; code 190 → the channel connection broken — each with the fence on and off (`withHardeningFlags`); unchanged: a plain upload error (`attachment`) uses a try and starts no stop. Red on today's code for AC-1–AC-3 | flow | — | be-test-generator | AC-1–AC-4 | Claude | done |
| R2 | The fix: `sendClaimed`'s file-not-ready branch — `const outcome = file.outcome ?? await this.decideOutcome({ target, message, reading: file.reading, context })`, then `settle({ reading, outcome })` and `applyStops({ outcome, … })` (U-D1, U-D7) | change | R1 | `/be-build-requirement` (be-workers-events, be-tsdoc-export-guard) | AC-1–AC-4 | Claude | done |
| R3 | Docs: `sendClaimed`'s TSDoc (a refused upload starts its stop), `instagram-sending.overview.md` (the upload's stop answers start the same stops as a DM call's) | change | R2 | be-tsdoc-export-guard, be-overview-doc-maintainer | — | Claude | done |
| R4 | Acceptance and close — `plans/acceptance.md` AC-1–AC-4, the Close gates under U-D4 (listed first, the user picks), `/be-pre-merge-review`, `iteration:test-report`, `done`; then step 7 `frozen` and step 8 (AC-5); the commit message in a file, nothing committed or pushed | flow | R1–R3 | — | AC-1–AC-5 | Claude | done |

## 6. Requirements index

`flow.attachment-upload-stop` (AC-1–AC-4); each `BRIEF.md` acceptance criterion is one row of
[`plans/acceptance.md`](plans/acceptance.md). Background work: [`plans/worker-changes.md`](plans/worker-changes.md)
(WC-1, CHANGED). No table, no route — no `db-changes.md` or `route-changes.md`.

## 7. Open AMBER items

U-D6 (no database change), U-D7 (the decide-once line covers every not-ready answer without its own outcome), U-D8
(the step-8 replay harness) — [`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled (AC-5 at step 8); `AS-BUILT.md` with its rows, each row's test pick
and skips; the Close gates the user picked green, the skips with their one-line risk; `plans/test-report.md`; Status
`done`, then `frozen`; the commit message in a file; nothing pushed.

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria (AC-1–AC-5). Touches only
`src/domains/app/sub-domains/instagram-sending/` (no escalation-list code, so no full suite). The candidate tests come
from `pnpm test:select` per row and the Close gates (`pnpm ci:local --selected`, the application-role tests,
`pnpm sonar:scan`) — every run follows the Test selection rule (U-D4): numbered table, the user picks, only those run,
`pnpm test:global` always offered. The Close writes `plans/test-report.md` (`pnpm iteration:test-report`) with the pick
and the skips.

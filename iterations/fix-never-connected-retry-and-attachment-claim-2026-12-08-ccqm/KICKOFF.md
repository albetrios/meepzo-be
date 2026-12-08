# KICKOFF — fix-never-connected-retry-and-attachment-claim-2026-12-08-ccqm

## 1. Header

Iteration `fix-never-connected-retry-and-attachment-claim-2026-12-08-ccqm` · Process **lite** · Mode initial · Baseline
`none` · Intake mode `brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `49a031f6f83f`) ·
Schema-routes — · 2026-12-08.

## 2. Goal and scope

Two send-core bugs on the flags-off path (both hardening flags default `false`; the test harness turns them on, so no
test caught them):

- **Bug 1** — with `FAIR_SENDING_ENABLED` off, a "never connected" retry waits 5 s every time: the 5 / 15 / 60 s ladder is
  keyed on `tries`, which a "never connected" never moves.
- **Bug 2** — with `SEND_FENCE_ENABLED` off, a database or file error while the message's file is prepared after the
  claim leaves the message `sending`; the repair later marks it `unknown` · `worker_lost`, though Meta was never called.

In scope: `decideInstagramSendOutcome` (`instagram-send-error.util.ts`) — the flag-off ladder keyed on
`connection_failures`, `isConnectionFailure` on every `never_connected`; `sendClaimed`
(`instagram-send-core.service.ts`) — the after-claim `resolveAttachment` error caught and settled `never_connected`;
their TSDoc, the `isConnectionFailure` / ladder comments, `instagram-sending.overview.md`; the regression tests (red
today, run with the hardening flags off).

Out of scope ([BRIEF](intake-files/BRIEF.md) › Out of scope): the flag-on paths beyond keeping them unchanged, the
repair's `worker_lost` rule for a call that really began, other after-claim throws, migrations, meepzo-fe.

## 3. Locked decisions

- Bug 1 → option **1A**, the ladder keyed on `connection_failures` ([P-D1](plans/decisions.md)); Bug 2 → option **2A**,
  catch in `sendClaimed` and settle `never_connected` ([P-D2](plans/decisions.md)).
- Lite, backend only, `feat/instagram-automation` ([P-D3](plans/decisions.md)); **no push, no PR, no commit without
  the user's ask** ([P-D4](plans/decisions.md)).
- **Test selection rule** — before ANY test run, a numbered table, the user picks, only those run; this overrides the
  repository's "chosen automatically" default ([P-D5](plans/decisions.md), RED).
- The final proof is the step-8 automated re-test, no real account ([P-D6](plans/decisions.md)).

## 4. Features and order

One flow per bug. R1 (bug tests, red) → R2 (Bug 1 fix) → R3 (Bug 2 fix) → R4 (docs) → R5 (close). Step 7 (freeze) and
step 8 (automated re-test) follow R5 under the bug fix process.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Bug tests first, with the hardening flags off (`describeWithHardeningFlags` / `withHardeningFlags`): `instagram-send-error.util.unit.test.ts` — the 1st–4th `never_connected` wait 5 / 15 / 60 / 60 s by `connectionFailures`, each `isConnectionFailure: true`; the flag-on backoff case kept. `instagram-send-core.service.db.unit.test.ts` (real database) — a `never_connected` save adds 1 to `connection_failures`, `tries` unchanged; the attachment service throwing after the claim leaves the message `waiting`, an attempt `never_connected`, the counts given back (fence off); fence on: the error still propagates before the claim. Red on today's code for AC-1, AC-2, AC-4 | flow | — | be-test-generator | AC-1–AC-5 | Claude | done |
| R2 | Bug 1 fix: `decideInstagramSendOutcome`'s flag-off branch — `ladderStep({ stopCount: connectionFailures })` and `isConnectionFailure: true` (P-D8) | change | R1 | `/be-build-requirement` (be-tsdoc-export-guard) | AC-1–AC-3 | Claude | done |
| R3 | Bug 2 fix: `sendClaimed` — the after-claim `resolveAttachment` (no prepared file) in a catch: classify the error, warn-log it, `settle` as `never_connected` (P-D9); the prepared-file path unchanged | change | R1, R2 | `/be-build-requirement` (be-workers-events, be-tsdoc-export-guard) | AC-4, AC-5 | Claude | done |
| R4 | Docs: TSDoc on `decideInstagramSendOutcome` / `sendClaimed`, the `isConnectionFailure` and `neverConnectedRetrySeconds` comments, `instagram-sending.overview.md` (the flag-off wait and the after-claim file error) | change | R2, R3 | be-tsdoc-export-guard, be-overview-doc-maintainer | — | Claude | done |
| R5 | Acceptance and close — `plans/acceptance.md` AC-1–AC-5, the Close gates under P-D5 (listed first, the user picks), `/be-pre-merge-review`, `iteration:test-report`, `done`; then step 7 `frozen` and step 8 (AC-6); the commit message in a file, nothing committed or pushed | flow | R1–R4 | — | AC-1–AC-6 | Claude | done (Close) — freeze + step 8 next |

## 6. Requirements index

`flow.never-connected-wait` (AC-1–AC-3), `flow.attachment-error-after-claim` (AC-4, AC-5); each `BRIEF.md` acceptance
criterion is one row of [`plans/acceptance.md`](plans/acceptance.md). Background work: [`plans/worker-changes.md`](plans/worker-changes.md)
(WC-1, WC-2, both CHANGED). No table, no route — no `db-changes.md` or `route-changes.md`.

## 7. Open AMBER items

P-D7 (no database change), P-D8 (the ladder counts the failures before this one), P-D9 (the catch covers any error),
P-D10 (the step-8 replay with both flags off; how the Bug 2 error is forced) — [`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`. Changes built behaviour of fix-dm-engine-hardening SN8 on the flag-off path only: there
`connection_failures` was counted only with `FAIR_SENDING_ENABLED`; it is now counted on both paths. Recorded in
`AS-BUILT.md`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled (AC-6 at step 8); `AS-BUILT.md` with its rows, each row's test pick
and skips; the Close gates the user picked green, the skips with their one-line risk; `plans/test-report.md`; Status
`done`, then `frozen`; the commit message in a file; nothing pushed.

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria (AC-1–AC-6). Touches only
`src/domains/app/sub-domains/instagram-sending/` (no escalation-list code, so no full suite). The candidate tests come
from `pnpm test:select` per row and the Close gates (`pnpm ci:local --selected`, the application-role tests,
`pnpm sonar:scan`) — every run follows the Test selection rule (P-D5): numbered table, the user picks, only those run,
`pnpm test:global` always offered. The Close writes `plans/test-report.md` (`pnpm iteration:test-report`) with the pick
and the skips.

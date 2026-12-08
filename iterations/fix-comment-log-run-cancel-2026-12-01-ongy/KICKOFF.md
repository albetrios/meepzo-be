# KICKOFF — fix-comment-log-run-cancel-2026-12-01-ongy

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | fix-comment-log-run-cancel-2026-12-01-ongy |
| Process | lite (one plan step, one go) |
| Baseline | none |
| Intake | none placed (lite fix; the source below) |
| Source | re-test 2026-11-30, Test 7 — finding F1 (7a ×3 with flags off and on, 7c) |
| Branch | feat/instagram-automation |
| Date | 2026-12-01 |

## 2. Goal and scope

**Goal:** when a run is cancelled, a public reply or hide still `waiting` in its comment log ends too — `skipped` with the cancel's reason, or `expired` — on every cancel path, so the log never shows a reply stuck at `waiting`.

**Today:** a cancel ends the run and its waiting messages, but the comment log's cancel write sets only `overall_status = cancelled` and clears the wait; the reply and hide stay `waiting` with no reason. A skip at the reply's own send time already writes the log (Test 7b ✅), so only cancels miss it.

| Path | Cancel reason | Kind |
| --- | --- | --- |
| P1 owner pauses her | `contact_excluded` | bulk |
| P2 she says "stop" | `opted_out` | bulk |
| P3 her contact is erased | `contact_deleted` | bulk |
| P4 the automation is deleted | `automation_deleted` | bulk |
| P5 the hourly 7-day expiry | `wait_expired` | bulk |
| P6 one run's 7-day expiry | `wait_expired` | single |
| P7 her message was unsent | `unsent` (left as it is, F-D3) | single |
| P8 a new run replaces the old one | `replaced` | single |
| P9 a step skipped that cancels the run | from the skip reason (`contact_excluded`, `expired`, …) | single |

**In scope:** P1–P9 with the rule in [F-D7](plans/decisions.md), only `waiting` steps ([F-D8](plans/decisions.md)).
**Out of scope:** a **completed** run's waiting reply ([F-D9](plans/decisions.md)); a new `unsent` reason and its migration ([F-D3](plans/decisions.md)); ending a P9 path's waiting reply message itself ([F-D11](plans/decisions.md)); the other re-test findings F2–F5 (their own fixes).
**No change to:** tables, migrations, routes, responses, background work, env flags — so there is no `db-changes.md`, `route-changes.md` or `worker-changes.md`.

## 3. Locked decisions

- F-D1 Option A: fix where runs are cancelled — RED
- F-D2 bulk **and** single-run cancels — RED
- F-D3 `unsent` leaves the step as it is, no migration — RED
- F-D4 current branch; F-D5 push once after the freeze; F-D6 lite — RED

All in [plans/decisions.md](plans/decisions.md).

## 4. Features and order

One feature: the comment log follows a run cancel. R1 (the rule + the bulk cancel) first; R2 reuses R1's rule for one run.

## 5. ROUTE

| Row | What | Kind | Depends on | Build with | Proves | Status |
| --- | --- | --- | --- | --- | --- | --- |
| R1 | The rule (F-D7) beside the send-time skip rule, so both use the same skip-reason lists; the comment log's cancel write takes the cancel reason and, in the same statement, ends a `waiting` reply and hide by the rule (F-D8); the bulk end passes its reason through. Test first: Test 7a as a failing database test | service + repository | — | `/be-build-requirement` | AC-1, AC-2, AC-3, AC-4, AC-5, AC-8, AC-9, AC-10, AC-11, AC-12 | done |
| R2 | The single-run cancel end writes the same rule for its one run (P6–P9), not only `overall_status`; check F-D11's path and record what it does | service | R1 | `/be-build-requirement` | AC-6, AC-7, AC-9, AC-12 | done |
| R3 | Close: TSDoc on the changed methods, the automation-run overview, `AS-BUILT.md`, the gates; then the live re-test on the real account (Tests 7a, 7c, 7b, 2) | docs + verify | R1, R2 | the Close gates + manual re-test | AC-13, AC-14 | done |

## 6. Requirements index

- `data.comment-log-cancel-ends-waiting-steps` — R1, R2
- `quality.only-waiting-steps-change` — R1, R2

## 7. Open AMBER items

F-D7 (the per-reason rule), F-D8 (only `waiting`), F-D10 (late `sent` overwrites), F-D11 (P9's waiting message) — see [plans/decisions.md](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline none. Related frozen work: `fix-instagram-automation-test-run-2026-11-29-diec` (N4 added `hide_skip_reason` and the send-time skip write; AR1 lets a late reply result reach the log). This fix leaves both as they are.

## 9. Definition of done

Every ROUTE row `done`; [plans/acceptance.md](plans/acceptance.md) filled (AC-13 may be `open` until the owner's re-test, with the user's OK); `AS-BUILT.md` with its summary; the gates green; `pnpm iteration:status … done`, then `frozen`; one push after the user's yes (F-D5).

## 10. Verification

`pnpm validate`, the touched suites (the automation-run service and comment-log repository database tests), `pnpm test:rls-role:changed`, `pnpm tsdoc:check`, `pnpm routes:catalog:check` (no change expected). Acceptance: AC-1…AC-14; the existing end-to-end comment-flow tests still pass.

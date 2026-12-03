# KICKOFF — fix-idle-lane-test-loop-2026-12-03-dlgu

## 1. Header

Iteration `fix-idle-lane-test-loop-2026-12-03-dlgu` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, Intake note "1 received (BRIEF.md) · from scratch", Drop placed 2026-12-03, Intake hash
`7c9df2dacb63`) · Schema-routes — · 2026-12-03.

## 2. Goal and scope

When a stopped lane takes the account's restart test but has nothing to send, it hands the test on at once and leaves
the stop's end time alone, whatever `FAIR_SENDING_ENABLED` is set to. A 429 on the fast or slow lane then ends with the
next real test send. It no longer loops forever because the empty broadcast lane pushes the stop back 60 s every minute.

**The cause.** The rule already exists: D19 / SN10 of fix-dm-engine-hardening, "a test never extends a stop". But it
runs only with the flag on. The flag is off by default (`env-schema.ts:388`) and on in the test harness
(`src/tests/setup.ts:64`), so no test saw the flag-off branch. That branch, in the lane turn's idle-test case
(`instagram-send-core.service.ts:668-680`), pushes the stop back `idleTurnSeconds` (60 s). `extendStop` filters by stop
reason only (`instagram-send-lane.repository.ts:613-616`), so the fast and slow lanes move with it.

- **In scope:** the idle-test branch of the lane turn (Option A, [L-D3](plans/decisions.md)); removing the then-unused
  `idleTurnSeconds` setting; a regression test with the flag off; the sub-domain overview line that describes it.
- **Out of scope** ([L-D3](plans/decisions.md)):
  - turning `FAIR_SENDING_ENABLED` on in production (Option C);
  - a "has work" check before claiming the test (Option B);
  - how a 429 is grouped and which lanes it stops;
  - the unclear-test waits (`extendTestedStop` with a `null` delay), which are unchanged.

## 3. Locked decisions

- Lite; backend only, on `feat/instagram-automation`. Commit locally after each green row, and push once after the
  freeze, only with the user's OK ([L-D1](plans/decisions.md), [L-D2](plans/decisions.md)).
- Option A: an idle test always hands the test on, whatever the flag ([L-D3](plans/decisions.md)).
- **Test selection rule** ([L-D4](plans/decisions.md), RED, overrides the repository default "chosen automatically,
  never asked", fix-gate-test-reuse G-D4):
  1. Before any test run, stop and send a numbered table.
  2. Run only the user's picks, and only the bug-related cases, filtered by case name.
  3. Give each skip a one-line risk.
  4. Every commit is asked first, because the pre-commit hook runs `pnpm test:global` ([L-D5](plans/decisions.md)).
- Defaults to confirm with the go ([L-D6](plans/decisions.md)–[L-D9](plans/decisions.md)):
  - remove `idleTurnSeconds`;
  - where the regression test lives and how it is shaped;
  - the shape of the step 8 replay;
  - recording step 8 by hand after the freeze.

## 4. Features and order

L1 (the failing regression test) → L2 (the fix turns it green) → L3 (Close + freeze) → L4 (step 8 automated re-test on
the frozen version).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| L1 | **Regression test (flag off).** Set up a `too_fast` stop on the slow and broadcast lanes whose time is over. The broadcast lane has nothing to send; the slow lane has one message. Then: (a) the broadcast lane's test leaves `stop_until` unchanged on both lanes, and `testing_lane` is null; (b) the slow lane then takes the test and sends. Red before L2 (run only if the user picks it). | background | — | be-test-generator | AC-1, AC-2 | Claude | done |
| L2 | **The fix.** The idle-test case of the lane turn always hands the test on (`endTest`). Drop the flag-off push-back branch and the `idleTurnSeconds` setting. Update the comment and TSDoc and the `instagram-sending.overview.md` line ("whatever the flag"). | background | L1 | `/be-build-requirement` | AC-1–AC-4 | Claude | done |
| L3 | **Close and freeze.** The Close gates under the Test selection rule (numbered table, the user's picks only), `/be-pre-merge-review`, `plans/acceptance.md`, `AS-BUILT.md`, `pnpm iteration:test-report`, then status `done` → `frozen` | flow | L2 | be-kickoff-iteration › Close | AC-6 | Claude | in progress · revised → AS-BUILT #1, #2, #4 |
| L4 | **Step 8 automated re-test (frozen version).** The bug test, the replay through the running worker with the flag off ([L-D8](plans/decisions.md)), and the neighbouring cases. All are the user's picks, and the evidence is written to `plans/acceptance.md` and `plans/test-report.md`. If it fails, go back to step 2. | flow | L3 | process v4 step 8 | AC-5 | Claude | open · revised → AS-BUILT #3 |

## 6. Requirements index

- `background.idle-test-hands-on` — an idle test hands the test on and never moves a stop's end. This is the `BRIEF.md`
  "What changes" and "Rules" sections.
- `quality.test-selection-recorded` — what was picked, run and skipped, with the risk of each skip ([L-D4](plans/decisions.md)).

## 7. Open AMBER items

[L-D6](plans/decisions.md)–[L-D9](plans/decisions.md), confirmed by the user's go.

## 8. Standing deviations

n/a: Baseline `none`. This touches fix-dm-engine-hardening D19 / SN10: its idle-test rule stops depending on
`FAIR_SENDING_ENABLED`. The flag keeps gating everything else it gates today (holder-only test end, held-lane wake,
admission, jittered backoff, the organization app-limit stop, per-conversation intake).

## 9. Definition of done

- Every ROUTE row is `done`.
- `plans/acceptance.md` is filled.
- `AS-BUILT.md` is written, with the picks and skips of each row.
- The Close gates the user picked are green, and every skipped gate has a one-line risk.
- `plans/test-report.md` and its log row are written.
- The step 8 re-test passes before any push.

## 10. Verification

- **Brief mode:** AC-1 to AC-5 (`intake-files/BRIEF.md` › Acceptance criteria), plus AC-6 (the record of the test
  selection).
- **Escalation:** the change is in `src/domains/app/sub-domains/instagram-sending/` only. That is not on the escalation
  list, so a full suite is never needed.
- **Every test run** (row, Close, step 8) follows [L-D4](plans/decisions.md):
  1. `pnpm test:select --files <changed>` proposes the candidates.
  2. A numbered table is sent: test, type, why, rough time.
  3. The user picks.
  4. Only the picked cases run, by name.
- **Close:** `pnpm iteration:test-report` writes the report and the log row before the freeze. Step 8's results are
  appended by hand afterwards ([L-D9](plans/decisions.md)).

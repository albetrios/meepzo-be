# fix-slow-lane-held-wake-2026-12-03-pnyl — as built

Baseline: none · KICKOFF.md go (lite) 2026-12-03 ([P-D2](plans/decisions.md)) · tests chosen by the user under the Test
selection rule ([P-D4](plans/decisions.md))

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The bug test first, then the save-time idle rule widened to a lane asleep on `not_before` with a later next run; TSDoc and the D19 wording | `InstagramSendLaneRepository.markIdleLanesDue`: the `next_run_at IS NULL` condition became `next_run_at IS NULL OR (state = 'sleeping' AND wait_reason = 'not_before' AND next_run_at > greatest(now(), dueAt))`; TSDoc of `markIdleLanesDue`, `markIdleLaneDue` and `wakeLaneTurns`; `instagram-sending.overview.md` (the idle rule). Bug test: one new case in `instagram-slow-lane.service.db.unit.test.ts` — "a new person's DM saved while the lane sleeps on her held opening DM wakes it…" | AC-2's "the lane sleeps again until that time" is not asserted in the new case: after the send the turn books the next box (pacing), and the existing case "holds a second opening private reply…" already proves the sleep on the held time | the next pick runs one box later | P-D1, P-D7 | `46ea38e` | the user, 2026-12-03 (the row tests 1–6 and the commit go) |
| R2 | The minute repair's idle wake follows the same wider rule; one repair test | `InstagramSendingRepairRepository.listIdleLanesWithWork` and `wakeIdleLane`: `next_run_at IS NULL` became `(next_run_at IS NULL OR (state = 'sleeping' AND wait_reason = 'not_before' AND next_run_at > now))`; both TSDoc blocks. One new case in `instagram-sending-repair.service.db.unit.test.ts` — "wakes a lane asleep on a held message time when another message is due, never a lane asleep on its gap (fix-slow-lane-held-wake AC-3, AC-4)"; the file's `laneOf` helper also reads `wait_reason` | none — `wakeIdleLanes` in the service needed no change (it already tickets the new turn, delay 0) | — | P-D1, P-D7, P-D8 | `46ea38e` | the user, 2026-12-03 (the row tests 1–6 and the commit go) |
| R3 | The step 8 replay test: a signed comment webhook from a new person while another's opening DM is held, Meta mocked | One new case in `src/domains/app/__tests__/e2e/instagram-comment-to-dm.e2e.test.ts` — "a new person's comment while another's opening DM is held by the 24-hour rule wakes the sleeping slow lane…" — signed webhook (route 17) → intake → match → save; checks the lane `ready` with turn + 1 and its `instagram-send-slow` ticket (delay < 1 s) right after the save, then one drain: Meta got Mia's private reply, Riya's DM still `waiting` with the same `not_before`, then the lane sleeps on her time again. Reuses `instagram-comment-flow.helper.ts` (no helper change); reads the ticket with BullMQ like `instagram-account-message-access.integration.test.ts` | none | — | P-D5 | `46ea38e` | the user, 2026-12-03 (the row tests 1–6 and the commit go) |
| R4 | Acceptance and close — `plans/acceptance.md`, the Close gates under the Test selection rule, the overviews that state the idle rule, `pnpm iteration:test-report` | `plans/acceptance.md` AC-1–AC-5 filled (AC-5's step 8 re-test pending); `plans/worker-changes.md` WC-2 synced with P-D11; `plans/test-report.md` generated, with § 7 — what the user picked and what was skipped with its risk; the iteration's row in `docs/reference/testing/test-selection-log.md` says the 459 selected files were not run and why; the Close checks the user picked ([P-D10](plans/decisions.md)) green on `46ea38e`, and `/be-pre-merge-review`'s minor fixed in F1 | the selected Close (`pnpm ci:local --selected`, `pnpm test:rls-role:changed`) not run — the user's pick, risk in `plans/test-report.md` § 7 | the Test selection rule | P-D4, P-D10 | the freeze commit | — |
| F1 | — (fix round for the `/be-pre-merge-review` minor: a keep-paused automation's due DM next to a held one woke the slow lane every minute for a turn that sent nothing; plus 2 nits) | `InstagramSendingRepairRepository.listIdleLanesWithWork`: the "has work" `EXISTS` counts only a DM its lane's pick sends — `automation_id IS NULL` (a broadcast's) or a live, not deleted automation's created after its `cancelled_before_at`, on the slow lane also with no `stopped_reason`; TSDoc. One assertion block added to the R2 case (a paused and a stopped automation's due DMs wake nothing, no ticket; then the live one wakes the lane) — no new case. Nits: the idle-wake file's "sleeping lane with its next run" fixture → "a lane sleeping on its next box" (`wait_reason = 'box'`), its header names the wider rule | `wakeIdleLane` and the save-time wake unchanged (a save fires one wake, never a loop); the broadcast lane can sleep on `not_before` too — its pick cancels a stopped broadcast's DMs, so no loop there (read in code, P-D12) | the review's minor, confirmed in code | P-D11, P-D12 | `65fba4f` | the user, 2026-12-03 (fix A + nits, the tests 1–5 and the commit go) |

Tests: picked by the user (see Verification).

## Verification

Rows R1–R3, 2026-12-03. Static: `pnpm typecheck` clean (one `exactOptionalPropertyTypes` error in the R1 test fixed
first), `pnpm exec biome check` on the 6 changed `.ts` files clean.

The user's test pick (Test selection rule, [P-D4](plans/decisions.md)) from a 9-item table: **1–6**.

| # | Test | Command | Result |
| --- | --- | --- | --- |
| 1 | Red proof — cases 2–4 on the old code (the two repository files set back to `HEAD`, backed up, restored after) | `vitest run --project unit-db <slow-lane, repair> -t "fix-slow-lane-held-wake AC-[13]"`; `vitest run --project e2e <comment-to-dm> -t "wakes the sleeping slow lane"` | **red as expected, 3 / 3**: R1 "expected [] to deeply equal [ { turnNumber: 2 … } ]" (no ticket); R2 "expected +0 to be 1" (repair woke nothing); R3 lane `sleeping` where `ready` expected. 1 case per file ran, the rest skipped |
| 2, 3, 5, 6 | R1 bug case, R2 repair case, "holds a second opening private reply…", "a sleeping lane is never woken earlier than its next run…" | `vitest run --project unit-db <slow-lane, repair, outgoing-message service> -t "fix-slow-lane-held-wake AC-[13]\|holds a second opening private reply\|a sleeping lane is never woken earlier than its next run"` | **5 passed, 39 skipped** (the gap-sleep case runs under both hardening flags), 20.8 s. The same set was run a second time with `--reporter=verbose` only to list the names — same cases, same result |
| 4 | R3 signed webhook replay | `vitest run --project e2e <comment-to-dm> -t "wakes the sleeping slow lane"` | **1 passed, 20 skipped**, 21.2 s |

Skipped by the user, with their risk:
- 7 (idle-wake file, whole): an existing idle-wake case broken by the wider rule would show only at Close or step 8.
- 8 (`pnpm test:global`): a policy scan (layer boundaries, imports) broken by the change shows at the pre-commit hook.
- 9 (selector reach, 169 files): an indirect break elsewhere in the app domain stays unseen until CI.

Fix round F1, 2026-12-03. Static: `pnpm typecheck` clean, `pnpm exec biome check` on the 3 changed `.ts` files clean.
The user's pick from an 8-item table: **1–5**.

| # | Test | Command | Result |
| --- | --- | --- | --- |
| 1 | Red proof — the R2 case on commit `46ea38e`'s repair query (file set back to `HEAD`, fix A backed up, restored after) | `vitest run --project unit-db <repair> -t "fix-slow-lane-held-wake AC-3"` | **red as expected**: "expected 1 to be +0" at the new `done` 0 check — the old query woke the lane for the paused and stopped automations' DMs. 1 failed, 9 skipped, 14.6 s |
| 2, 4, 5 | R2 case; the idle-wake fixture case (both hardening flags); the neighbour "re-adds a late turn, wakes an idle lane with work…" | `vitest run --project unit-db <repair, idle-wake> -t "fix-slow-lane-held-wake AC-3\|a lane sleeping on its next box\|re-adds a late turn, wakes an idle lane with work"` | **4 passed, 26 skipped**, 15.8 s |
| 3 | R2 case as the application role (the new `app.automations` read under the repair's global arm) | `pnpm test:rls-role --project unit-db <repair> -t 'fix-slow-lane-held-wake AC-3'` | **1 passed, 9 skipped**, 10.7 s |

Skipped by the user, with their risk:
- 6 (the other 8 repair cases): a break in another repair duty of the same file shows only at step 8 or CI — the change touches only `listIdleLanesWithWork`.
- 7 (`pnpm test:global`): a policy scan broken by the change shows at the pre-commit hook.
- 8 (reconnect and outage-recovery e2e flows): an indirect break through the repair stays unseen until CI.

Re-checks before the freeze, the user's pick **1–4** of 6: `pnpm validate`, `pnpm tsdoc:check` + `pnpm docs:links:check`,
`pnpm sonar:scan` (0 issues / 0 hotspots), `pnpm iteration:freeze-check` after `frozen` — all green. Skipped: the other 8
repair cases and `pnpm ci:local --selected`, with the risks above and in `plans/test-report.md` § 7.

## Revisions to upcoming rows

None.

## Summary

The slow lane's wake now reaches a lane asleep on a held opening DM: saving a DM due now (R1) and the minute repair
(R2) both treat a lane `sleeping` on `not_before` with a later next run as idle, so one person's held DM (the 24-hour
opening rule) no longer holds back another person's DM. Pacing sleeps (`box`, `gap`, `hour_limit`, `day_limit`), stops
and the held DM itself are unchanged. The review's minor led to F1: the repair counts as work only a DM its lane's pick
sends, so a paused or stopped automation's DMs never wake a lane every minute. Proved by 4 bug cases that fail on the
old code and pass on the fix, a signed webhook replay (R3) and 2 runs as the application role; only the tests the user
picked ran (P-D4).

## Standing deviations

None — Baseline `none`; this iteration changes no design drop. The changed built behaviour (the idle rule of
fix-instagram-automation-test-run D19 / WC-13) is recorded in the rows above.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |

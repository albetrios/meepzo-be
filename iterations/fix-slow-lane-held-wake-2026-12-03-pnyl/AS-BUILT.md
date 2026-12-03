# fix-slow-lane-held-wake-2026-12-03-pnyl — as built

Baseline: none · KICKOFF.md go (lite) 2026-12-03 ([P-D2](plans/decisions.md)) · tests chosen by the user under the Test
selection rule ([P-D4](plans/decisions.md))

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The bug test first, then the save-time idle rule widened to a lane asleep on `not_before` with a later next run; TSDoc and the D19 wording | `InstagramSendLaneRepository.markIdleLanesDue`: the `next_run_at IS NULL` condition became `next_run_at IS NULL OR (state = 'sleeping' AND wait_reason = 'not_before' AND next_run_at > greatest(now(), dueAt))`; TSDoc of `markIdleLanesDue`, `markIdleLaneDue` and `wakeLaneTurns`; `instagram-sending.overview.md` (the idle rule). Bug test: one new case in `instagram-slow-lane.service.db.unit.test.ts` — "a new person's DM saved while the lane sleeps on her held opening DM wakes it…" | AC-2's "the lane sleeps again until that time" is not asserted in the new case: after the send the turn books the next box (pacing), and the existing case "holds a second opening private reply…" already proves the sleep on the held time | the next pick runs one box later | P-D1, P-D7 | — | — |
| R2 | The minute repair's idle wake follows the same wider rule; one repair test | `InstagramSendingRepairRepository.listIdleLanesWithWork` and `wakeIdleLane`: `next_run_at IS NULL` became `(next_run_at IS NULL OR (state = 'sleeping' AND wait_reason = 'not_before' AND next_run_at > now))`; both TSDoc blocks. One new case in `instagram-sending-repair.service.db.unit.test.ts` — "wakes a lane asleep on a held message time when another message is due, never a lane asleep on its gap (fix-slow-lane-held-wake AC-3, AC-4)"; the file's `laneOf` helper also reads `wait_reason` | none — `wakeIdleLanes` in the service needed no change (it already tickets the new turn, delay 0) | — | P-D1, P-D7, P-D8 | — | — |
| R3 | The step 8 replay test: a signed comment webhook from a new person while another's opening DM is held, Meta mocked | One new case in `src/domains/app/__tests__/e2e/instagram-comment-to-dm.e2e.test.ts` — "a new person's comment while another's opening DM is held by the 24-hour rule wakes the sleeping slow lane…" — signed webhook (route 17) → intake → match → save; checks the lane `ready` with turn + 1 and its `instagram-send-slow` ticket (delay < 1 s) right after the save, then one drain: Meta got Mia's private reply, Riya's DM still `waiting` with the same `not_before`, then the lane sleeps on her time again. Reuses `instagram-comment-flow.helper.ts` (no helper change); reads the ticket with BullMQ like `instagram-account-message-access.integration.test.ts` | none | — | P-D5 | — | — |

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

## Revisions to upcoming rows

None.

## Summary

Pending (Close).

## Standing deviations

None — Baseline `none`; this iteration changes no design drop. The changed built behaviour (the idle rule of
fix-instagram-automation-test-run D19 / WC-13) is recorded in the rows above.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |

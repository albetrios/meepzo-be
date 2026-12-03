# fix-idle-lane-test-loop-2026-12-03-dlgu — as built

Baseline: none · KICKOFF.md go 2026-12-03 (lite, [L-D10](plans/decisions.md))

Test runs follow [L-D4](plans/decisions.md): every run is the user's pick from a numbered table; only bug-related
cases, by name. Picks, skips and risks are recorded per row.

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| L1 | Regression test, flag off: a too fast stop on slow and broadcast, the time over, broadcast empty, slow with one message | One case, "flag off: an idle broadcast lane taking the test never pushes the too fast stop back; the slow lane then tests and sends", in `instagram-send-core.service.db.unit.test.ts` › sending fairness, next to the D19 case. The block's core now also plugs `rulesOf('broadcast')`; the file's `turn()` accepts `'broadcast'`. **Verify (user's pick #1 + #2 of 4):** `pnpm vitest run --project unit-db <file> -t "never pushes the (too fast )?stop back"`. **#1 RED as intended:** at line 946 the slow lane's `stop_until` went from 1 min ago to 1 min ahead (+120.073 s) after the empty broadcast lane's test. **#2 D19 flag on: green.** 22 other cases filtered out. Biome clean. **Skipped:** #3 the git-hook-environment policy scan (not bug-related; risk: a test-source policy break surfaces at commit/push instead, low: no git environment variable used); #4 `pnpm test:global` (runs at the L2 commit, asked first) | none | [L-D7](plans/decisions.md) | L-D7 | — (committed with L2, once green) | 2026-12-03 · user · uncommitted tree (L1 test only) |

| L2 | The idle-test case of the lane turn always hands the test on; drop the flag-off push-back branch and `idleTurnSeconds`; comment and overview line | In `instagram-send-core.service.ts`, the lane turn's no-message case is now `if (turn.isTest) await this.endTest(...)`. The `else if` that called `extendTestedStop` with `idleTurnSeconds` (60 s) is gone (−13 / +4 lines). `idleTurnSeconds` is removed from `instagram-sending.constants.ts` (no reference left in `src/`; merged iterations keep their history). The `instagram-sending.overview.md` fairness paragraph now says this one rule holds whatever the flag. With the flag off, `endTest` keeps today's flag-off shape: any lane may end the claim, and there is no held-lane wake (the repair re-tickets within a minute). With the flag on, the code path is unchanged. **Static:** Biome clean (3 files), `pnpm typecheck` clean, markdownlint 0 issues. **Verify (user's pick #1 + #2 of 6):** the same command as L1. **#1 green** (was red): the slow lane sent `mid.test-after-idle` and both stops ended. **#2 D19 green.** **Skipped:** #3 the other fairness cases (they share the block's new broadcast plug and never call it; low risk); #4 the flag-off 429 case at line 647 (its code path is untouched; low risk); #5 the selector's 895 files (not bug-related; the Close gates are picked separately); #6 `pnpm test:global` (runs in this commit's pre-commit hook) | none | — | [L-D3](plans/decisions.md), [L-D6](plans/decisions.md) | `168e619` (L1 + L2; pre-commit 23/23 green, incl. `pnpm test:global` 32.4 s, run by the hook as the user approved) | 2026-12-03 · user · `168e619` |

| L2b | Revision #1 (fix attempt 2 of 2): the turn end never re-queues a stopped lane whose stop is over, whatever the flag; drop the dead parameter; the bug case with the hardening flags off and on, and no at-once ticket | `scheduleLaneTickets` in `instagram-send-core.service.ts`: the SN10 skip `row.state === 'stopped' && dueAt <= now` no longer needs `env.FAIR_SENDING_ENABLED`. Its comment names both wake paths (the test's end or held-lane wake with the flag on; the repair's late-lane pass, about once a minute, with the flag off). `extendTestedStop` loses `delayMilliseconds` (all 3 callers passed `null`). The bug case is now `it.each([false, true])` with `withHardeningFlags` and also asserts that the slow and broadcast lanes get no ticket after the idle test. The overview line now covers the re-ticket hold. **Static:** Biome clean, `pnpm typecheck` exit 0, markdownlint 0 issues. **Verify (user's picks #1–#4 of 7):** `pnpm vitest run --project unit-db <file> -t "nor re-tickets a lane at once\|is not re-ticketed \(D19\)\|a block on the slow lane stops the account"`: **4/4 green** (bug case flags off and on, D19, block case AC-17.10), 21 filtered out, 18 s (run a second time only to print the case names). **#2 red proof:** with the old flag-only skip put back for that run alone, the flags-off case failed at the no-ticket check (slow turn 0 and broadcast turn 1, both queued at **0 ms** delay, which is 168e619's loop); flags on passed; A2 was then restored byte for byte (`cmp`). **Skipped:** #5 the flag-off 429 case AC-17.11 (low: #1 runs with every flag off, and its stops end in the future); #6 the repair's held-lane wake WC-15 (low: that code is unchanged); #7 `pnpm test:global` (runs in this row's pre-commit hook, asked first) | Built as revised; `withHardeningFlags` replaces `withFairSendingOff` for this case only (the 429 case keeps it) | Close review finding; agent-os testing convention | [L-D11](plans/decisions.md), [L-D12](plans/decisions.md) | — (pending the user's OK to commit) | — |

## Revisions to upcoming rows

- #1: **L2b (new, before L3) — correction of L2, fix attempt 2 of 2.** `scheduleLaneTickets` skips a stopped lane whose stop is already over whatever `FAIR_SENDING_ENABLED` is set to (SN10), so an idle lane can no longer re-ticket itself at once. `extendTestedStop` loses its dead `delayMilliseconds` parameter. The regression case runs with the hardening flags off and on (`withHardeningFlags`, which supersedes L-D7's `withFairSendingOff`) and asserts that neither stopped lane gets a ticket after the idle test. Acceptance: AC-1, AC-2, AC-7 — [L-D11](plans/decisions.md), [L-D12](plans/decisions.md)
- #2: **L3** also checks AC-7, and its review covers `fbea7aa..` the L2b commit — [L-D11](plans/decisions.md)
- #3: **L4** step 8 replay also watches the idle broadcast lane's `turn_number`, which must rise at most about once a minute — [L-D13](plans/decisions.md)

## Summary

Written at Close.

## Standing deviations

Written at Close (Baseline `none`: the list starts empty).

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |

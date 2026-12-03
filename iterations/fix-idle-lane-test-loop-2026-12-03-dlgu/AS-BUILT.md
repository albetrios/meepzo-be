# fix-idle-lane-test-loop-2026-12-03-dlgu — as built

Baseline: none · KICKOFF.md go 2026-12-03 (lite, [L-D10](plans/decisions.md))

Test runs follow [L-D4](plans/decisions.md): every run is the user's pick from a numbered table; only bug-related
cases, by name. Picks, skips and risks are recorded per row.

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| L1 | Regression test, flag off: a too fast stop on slow and broadcast, the time over, broadcast empty, slow with one message | One case, "flag off: an idle broadcast lane taking the test never pushes the too fast stop back; the slow lane then tests and sends", in `instagram-send-core.service.db.unit.test.ts` › sending fairness, next to the D19 case. The block's core now also plugs `rulesOf('broadcast')`; the file's `turn()` accepts `'broadcast'`. **Verify (user's pick #1 + #2 of 4):** `pnpm vitest run --project unit-db <file> -t "never pushes the (too fast )?stop back"`. **#1 RED as intended:** at line 946 the slow lane's `stop_until` went from 1 min ago to 1 min ahead (+120.073 s) after the empty broadcast lane's test. **#2 D19 flag on: green.** 22 other cases filtered out. Biome clean. **Skipped:** #3 the git-hook-environment policy scan (not bug-related; risk: a test-source policy break surfaces at commit/push instead, low: no git environment variable used); #4 `pnpm test:global` (runs at the L2 commit, asked first) | none | [L-D7](plans/decisions.md) | L-D7 | — (committed with L2, once green) | 2026-12-03 · user · uncommitted tree (L1 test only) |

| L2 | The idle-test case of the lane turn always hands the test on; drop the flag-off push-back branch and `idleTurnSeconds`; comment and overview line | In `instagram-send-core.service.ts`, the lane turn's no-message case is now `if (turn.isTest) await this.endTest(...)`. The `else if` that called `extendTestedStop` with `idleTurnSeconds` (60 s) is gone (−13 / +4 lines). `idleTurnSeconds` is removed from `instagram-sending.constants.ts` (no reference left in `src/`; merged iterations keep their history). The `instagram-sending.overview.md` fairness paragraph now says this one rule holds whatever the flag. With the flag off, `endTest` keeps today's flag-off shape: any lane may end the claim, and there is no held-lane wake (the repair re-tickets within a minute). With the flag on, the code path is unchanged. **Static:** Biome clean (3 files), `pnpm typecheck` clean, markdownlint 0 issues. **Verify (user's pick #1 + #2 of 6):** the same command as L1. **#1 green** (was red): the slow lane sent `mid.test-after-idle` and both stops ended. **#2 D19 green.** **Skipped:** #3 the other fairness cases (they share the block's new broadcast plug and never call it; low risk); #4 the flag-off 429 case at line 647 (its code path is untouched; low risk); #5 the selector's 895 files (not bug-related; the Close gates are picked separately); #6 `pnpm test:global` (runs in this commit's pre-commit hook) | none | — | [L-D3](plans/decisions.md), [L-D6](plans/decisions.md) | this commit (L1 + L2) | — |

## Revisions to upcoming rows

none

## Summary

Written at Close.

## Standing deviations

Written at Close (Baseline `none`: the list starts empty).

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |

# fix-fast-lane-next-run-2026-12-02-pdrt — as built

Baseline: none · lite · the user's fix and test as the go ([N-D1](plans/decisions.md), [N-D2](plans/decisions.md)) ·
commits stay local until the freeze ([N-D3](plans/decisions.md)).

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| N1 | F4-1, F4-2 — `endStops` and `wake` write `next_run_at` NULL for lane `fast`, `now()` for the others; the access off → on test with `countLateLanes`; a `wake` test | One SQL piece `WOKEN_NEXT_RUN_AT` (`CASE WHEN lane = 'fast' THEN NULL ELSE now() END`) in `instagram-send-lane.repository.ts`, used by `wake` and by `endStops`'s not-working branch; TSDoc on both; two tests in `instagram-sending-watch.processor.db.unit.test.ts` › "a freed or woken fast lane is never late (F4)": access off (`startLaneStop` all, `access_off`) → on (`endLaneStops`) → fast `next_run_at` NULL; the other three lanes then go idle as their turns would, the clock moves 5 min, the real `outage-check` duty runs → late-lane gauge 0; and `stopLanes` → `wakeLanes` → fast NULL, slow / reply / broadcast a `Date`; the overview's lane paragraph | `countLateLanes` asserted through the readiness duty's gauge (it is the only caller), not called directly | The repository is worker-scoped (`createRetentionInstagramSendingWatchRepository`); the existing SNC9 test reads it the same way | N-D1, N-D2 | `6c8eeae` | at Close |

Red first: with the repository at `HEAD`, both tests fail — `expected 2026-12-02T09:39:30.596Z to be null` (the fast
lane's `now()`); with the fix the file is 13 / 13 green.

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| N2 | Close: selected tests, static gates, test report and log row, acceptance | Pulled first (`887fe4f`, 0 new commits); `pnpm test:select --run` 466 files green lane by lane (see acceptance AC-3); typecheck, Biome, `tsdoc:check` 0 / 0; this report and its row | The turn-end hook reported "failed" with an empty `Error:` while a lane ran beside it | Two vitest runs at once; the same unit + global files pass alone (208 / 208) | N-D6 | (the Close commit) | at Close |

## Summary

- Planned, not built (deferred — user OK): none.
- Built, not planned: the overview's lane paragraph (one sentence on F4).
- Follow-ups for the next iteration: deploy (the user's step — the live account shows the fix only once deployed);
  lanes already stuck with an old fast `next_run_at` clear at the next access off → on, resume or reconnect (N-D5);
  the turn-end hook could skip while another vitest run holds the tree.

## Standing deviations

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
| — | — | none: a code fix, no design drop | — | — |

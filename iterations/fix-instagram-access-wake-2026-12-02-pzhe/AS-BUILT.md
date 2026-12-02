# fix-instagram-access-wake-2026-12-02-pzhe — as built

Baseline: none · KICKOFF.md go 2026-12-02 ([W-D10](plans/decisions.md)) · Process lite

Build mode: rows A1 (tests) and A2 (fix) built in parallel by two sub-agents on separate files, at the user's request
(2026-12-02); no sub-agent ran a test or committed. Every test run follows the Test selection rule
([W-D3](plans/decisions.md)): the pick and the skips are recorded per row below.

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A1 | Bug tests, red first: route 154 `on` after `off` re-tickets the account's due waiting fast message; a later-dated one is not; a repeat `on` adds none | `instagram-send-lane.held-wake.db.unit.test.ts` › "account-wide (no contact) — fix-instagram-access-wake F3": due fast messages of every contact ticketed, slow / sent / later-dated / other-account skipped, lanes still woken; the cap (20) oldest `not_before` first; with a contact a later-dated one is still ticketed (contact wake unchanged) — each flags off and on. `instagram-account-message-access.integration.test.ts` (IA3 block): `off` → `on` adds the fast job at once; a repeat `on` adds none | none | — | [W-D6](plans/decisions.md), [W-D8](plans/decisions.md) | the A1+A2 commit (`fix(instagram): wake waiting fast DMs …`) | 2026-12-02 · user · the A1+A2 working tree |
| A2 | The fix: contact wake with optional contact; route 154's `on` path calls it | Repository read renamed `listContactWaitingFastMessages` → `listWaitingFastMessages` (`contactId?`, `dueBy?`); `InstagramSendLaneService.wakeContactHeldMessages` takes `contactId?` — absent → account-wide, due now (`dueBy` = now), cap `contactHeldWakeMax`; `InstagramAccountMessageAccessService.applyStop` `on` + freed → `wakeContactHeldMessages` (no contact) instead of `wakeLaneTurns`; the lane port type swaps `wakeLaneTurns` → `wakeContactHeldMessages`. Prose: route 154 schema description, `instagram-account.overview.md`, `instagram-sending.overview.md`, TSDoc. No table, route, env or locale change; wiring unchanged (`app.container.ts` passes the lane service) | the repository read renamed (one caller) | one name for both uses (CLAUDE.md › Reuse before you create) | [W-D7](plans/decisions.md) | the A1+A2 commit (`fix(instagram): wake waiting fast DMs …`) | 2026-12-02 · user · the A1+A2 working tree |

## Test runs (Test selection rule, W-D3)

| Run | Offered (#) | Picked by the user | Skipped (risk) | Result |
| --- | --- | --- | --- | --- |
| A1/A2 red (fix set aside with `git apply -R`, tree restored and compared byte-for-byte) | #1 held-wake db unit, #2 route 154 integration | #1, #2 | — | as expected: 6 failed (the 3 new bug tests × flags off/on — `expected [] …`, `expected undefined to be defined`), 30 passed (guards incl. the contact wake and the repeat `on`) |
| A1/A2 green | #3 held-wake, #4 route 154 integration, #5 idle-wake db unit, #6 `app.domain-wiring.unit`, #7 `pnpm test:global`, #8 `pnpm test:select --run` (492 files) | #3–#7 | #8 — another test reaching the three changed files not rerun; low, the change stays in three Instagram sending files | #3–#6: 4 files, 59 tests passed; #7: 40 files, 177 tests passed |
| Static (not tests) | — | — | — | `pnpm typecheck` ✓, `biome check` (6 files) ✓, `pnpm tsdoc:check` 0/0 ✓ |

## Revisions to upcoming rows

none

## Summary

- Planned, not built (deferred — user OK): —
- Built, not planned: —
- Follow-ups for the next iteration: —

## Standing deviations

none — Baseline `none`; this iteration adds none.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |

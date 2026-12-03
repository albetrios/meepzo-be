# fix-instagram-access-wake-2026-12-02-pzhe — as built

Baseline: none · KICKOFF.md go 2026-12-02 ([W-D10](plans/decisions.md)) · Process lite

Build mode: rows A1 (tests) and A2 (fix) built in parallel by two sub-agents on separate files, at the user's request
(2026-12-02); no sub-agent ran a test or committed. Every test run follows the Test selection rule
([W-D3](plans/decisions.md)): the pick and the skips are recorded per row below.

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A1 | Bug tests, red first: route 154 `on` after `off` re-tickets the account's due waiting fast message; a later-dated one is not; a repeat `on` adds none | `instagram-send-lane.held-wake.db.unit.test.ts` › "account-wide (no contact) — fix-instagram-access-wake F3": due fast messages of every contact ticketed, slow / sent / later-dated / other-account skipped, lanes still woken; the cap (20) oldest `not_before` first; with a contact a later-dated one is still ticketed (contact wake unchanged) — each flags off and on. `instagram-account-message-access.integration.test.ts` (IA3 block): `off` → `on` adds the fast job at once; a repeat `on` adds none | none | — | [W-D6](plans/decisions.md), [W-D8](plans/decisions.md) | `ae19b81` | 2026-12-02 · user · `ae19b81` |
| A2 | The fix: contact wake with optional contact; route 154's `on` path calls it | Repository read renamed `listContactWaitingFastMessages` → `listWaitingFastMessages` (`contactId?`, `dueBy?`); `InstagramSendLaneService.wakeContactHeldMessages` takes `contactId?` — absent → account-wide, due now (`dueBy` = now), cap `contactHeldWakeMax`; `InstagramAccountMessageAccessService.applyStop` `on` + freed → `wakeContactHeldMessages` (no contact) instead of `wakeLaneTurns`; the lane port type swaps `wakeLaneTurns` → `wakeContactHeldMessages`. Prose: route 154 schema description, `instagram-account.overview.md`, `instagram-sending.overview.md`, TSDoc. No table, route, env or locale change; wiring unchanged (`app.container.ts` passes the lane service) | the repository read renamed (one caller) | one name for both uses (CLAUDE.md › Reuse before you create) | [W-D7](plans/decisions.md) | `ae19b81` | 2026-12-02 · user · `ae19b81` |
| A3 | Close: gates by the Test selection rule, pre-merge review, acceptance, test report, done → frozen | Gates as picked (Test runs); pre-merge review: RLS and idempotency reviewers no findings, verifier PASS with 2 minor + 2 nits → fix round ([W-D11](plans/decisions.md)): the account-wide wake promotes nothing (`instagram-send-lane.service.ts`), the route 154 test asserts `waiting` and cleans its lane-turn jobs, the account-wide unit tests assert the add, the sending overview updated; N1 recorded | the fix round (M1) | a promoted unrelated `delayed` ticket (a `conversation_taken` hold, a limit) would run early, be refused and restart its wait, and could fill the cap of 20 | [W-D11](plans/decisions.md) | the Close commit | 2026-12-02 · user · the Close working tree |
| A4 | Step 8 automated re-test on the frozen version: bug tests, route 154 replay through the running stack, neighbours | Bug tests and neighbours green on `b6df51b`. Replay (user's option B, a one-off test file, not committed — kept in the session scratchpad `_to_delete/`): route 154 `off` → a due waiting fast DM with no ticket → route 154 `on` with Meta's probe stubbed; the **real** fast-lane BullMQ worker (`createInstagramSendFastWorker` with the worker containers' `instagramSendWork.fastMessage`) running in-process on the test database and Redis; Meta's send stubbed. Result: Meta's send called **314 ms** after `on`, the DM `sent` at **391 ms** (was 64 s) | not on the running API process: the dev stack has no demo Instagram account and Meta's login cannot run here (user chose B over a live-stack build); the worker's sending gate opened in the replay (its clock watch runs only in the worker bootstrap — first try refused `clock_skew`, the ticket itself was taken at once) | process plumbing, not F3's path | user, 2026-12-02 (option B) | — (records commit) | — |

## Test runs (Test selection rule, W-D3)

| Run | Offered (#) | Picked by the user | Skipped (risk) | Result |
| --- | --- | --- | --- | --- |
| A1/A2 red (fix set aside with `git apply -R`, tree restored and compared byte-for-byte) | #1 held-wake db unit, #2 route 154 integration | #1, #2 | — | as expected: 6 failed (the 3 new bug tests × flags off/on — `expected [] …`, `expected undefined to be defined`), 30 passed (guards incl. the contact wake and the repeat `on`) |
| A1/A2 green | #3 held-wake, #4 route 154 integration, #5 idle-wake db unit, #6 `app.domain-wiring.unit`, #7 `pnpm test:global`, #8 `pnpm test:select --run` (492 files) | #3–#7 | #8 — another test reaching the three changed files not rerun; low, the change stays in three Instagram sending files | #3–#6: 4 files, 59 tests passed; #7: 40 files, 177 tests passed |
| Static (not tests) | — | — | — | `pnpm typecheck` ✓, `biome check` (6 files) ✓, `pnpm tsdoc:check` 0/0 ✓ |
| A3 Close gates | #1 `pnpm validate`, #2 `pnpm ci:local --selected` (492 files), #3 `pnpm test:rls-role:changed`, #4 `pnpm sonar:scan`, #5 `/be-pre-merge-review` | #1, #3, #4, #5 | #2 — the 492-file selection not run; low, three Instagram sending files changed | #1 ✓ (0 markdown issues); #3 59 files / 882 tests passed (app role); #4 SonarQube 0 issues / 0 hotspots; #5 see Close — pre-merge review |
| Hook (not a pick) | turn-end hook: `iteration-freeze.unit`, `iteration-test-report.unit` | rerun by the user's choice ([W-D12](plans/decisions.md)) | — | the hook's runs failed on the database suite lock held by #3 (empty error, no test ran); rerun after #3: 2 files / 12 tests passed |
| A3 fix round (M1, M2, N2) | #1 held-wake, #2 route 154 integration, #3 idle-wake, #4 `pnpm test:global`, #5 `test:rls-role:changed` | #1–#4 | #5 — no query or scope change since its green run on `ae19b81` | #1–#3: 3 files / 56 tests passed; #4: 40 files / 177 tests passed |
| A4 step 8 (frozen `b6df51b`) | #1 held-wake, #2 route 154 integration, #3 route 154 replay, #4 idle-wake + fast-lane service + domain wiring, #5 `pnpm test:global` | #1–#5 | — | #1, #2, #4: 5 files / 78 tests passed; #5: 40 files / 177 passed; #3 replay: see A4 |

## Revisions to upcoming rows

none

## Close — pre-merge review

| Reviewer | Result |
| --- | --- |
| be-rls-reviewer | no findings — the account-wide read keeps its organization and account filters, runs in the caller's `withAppDatabaseContext` scope, binds its optional filters; jobs carry `organizationPublicId` |
| be-idempotency-reviewer | no findings — the wake runs once per freed stop (route 154's per-account lock); deterministic job ids; the claim takes a `waiting` row once |
| be-verifier | PASS — M1 (minor) unrelated `delayed` tickets promoted → fixed; M2 (minor) the test passed for a delayed add → fixed; N1 (nit) null `not_before` ordered last → recorded; N2 (nit) lane-turn jobs left on the test queue → fixed |

## Summary

- Planned, not built (deferred — user OK): `pnpm ci:local --selected`'s 492-file test selection (the user's Close pick).
- Built, not planned: the fix round of the pre-merge review ([W-D11](plans/decisions.md)).
- Follow-ups for the next iteration: N1 — order null `not_before` rows first in `listWaitingFastMessages`
  (`NULLS FIRST`) if a busy account ever has more than 20 due waiting fast DMs; `src/FLOWS.md` (the account-health
  flow) could name the access-on wake.

## Standing deviations

none — Baseline `none`; this iteration adds none.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |

## Commit notes

- `ae19b81` (A1+A2): the first commit attempt stopped at the pre-commit's "OpenAPI / Postman drift" (route 154's
  description changed; the generated specs are gitignored) — `pnpm docs:all`, then the commit passed all 24 steps.
  The hook's own "Architecture policy tests" step ran by itself (not a user pick; reported, not rerun).

# fix-private-reply-person-gap-2026-12-03-bmqz — as built

Baseline: none · KICKOFF.md go (lite) 2026-12-03 — the user's overnight brief gave every approval in advance
([P-D2](plans/decisions.md), [P-D7](plans/decisions.md)) · built in the detached worktree `meepzo-be-wt-reconnect`
on `32ccc28d`

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The regression tests first: the slow lane with a no-hello automation; "try later" on a `message` private reply; the result save's bookkeeping | `instagram-slow-lane.service.db.unit.test.ts`: "an automation with no hello: her first private reply (a "message" step) sent sets her opening time, so her other comment's private reply waits 24 hours (fix-private-reply-person-gap AC-1, TS-24)" — the real bookkeeping wired through `messageServiceOptions`, a second no-hello automation for her other comment's run (one open run per person and automation), `waitingOpening` takes the type `message` and the run's automation. `instagram-outgoing-message.service.unit.test.ts`: "a no-hello first DM sent or unknown as a private reply moves her opening bookkeeping; a plain direct DM never does (… AC-1, AC-3)". `instagram-send-error.util.unit.test.ts`: the "try later" case now asserts the ladder for any private reply and `unknown` for a direct DM | the old "try later" case asserted the bug (`message` private reply → `unknown`); it was rewritten, not kept. Red proof ran with an extra case "gives a no-hello first DM sent as a private reply the same 1 / 5 / 15-minute tries (AC-2)" on the old signature; after R2 removed `messageType` from `decideInstagramSendOutcome` that case folded into the rewritten one | the function no longer reads the type (R2) | P-D1 | the iteration's one commit | Claude (overnight go) |
| R2 | `isInstagramOpeningDirectMessage`; `recordSettledMessage` and `decideTryLater` use the rule; TSDoc | `instagram-outgoing-message.util.ts` › `isInstagramOpeningDirectMessage({ messageType, channel })` = `opening_message` or `private_reply`; `recordSettledMessage` calls it (`sent` / `unknown` as before). `instagram-send-error.util.ts` › `decideTryLater` keys on `channel === 'private_reply'` alone, so `decideInstagramSendOutcome` no longer takes `messageType` (its two callers in `instagram-send-core.service.ts` and the error-util tests dropped it). TSDoc: the util, `recordSettledMessage`, `decideInstagramSendOutcome`, `InstagramOutgoingMessageOpeningPort`, `ContactService.recordContactOpeningMessage`; `instagram-sending.overview.md` › the slow lane | `decideInstagramSendOutcome` lost its `messageType` input | an input nothing reads would be dead (reuse-before-create, principle #3) | P-D1 | the iteration's one commit | Claude (overnight go) |
| R3 | Acceptance and close | `plans/acceptance.md` filled; the gates below; Status `done`, then `frozen` | the full Close (`pnpm ci:local --selected`, `pnpm sonar:scan`, `/be-pre-merge-review`, `iteration:test-report`) not run — the brief's gate list | P-D7 | P-D7 | the iteration's one commit | — |

## Verification

All runs in the worktree's own test lane (`pnpm test:lane`: its own test databases and Redis database 1 — never the
live `meepzo` / `meepzo_ti` databases).

| # | Test | Command | Result |
| --- | --- | --- | --- |
| 1 | Red proof — the new cases on the old code (before R2) | `vitest run --project unit-db --project unit <slow-lane db, send-error, outgoing-message service> -t "fix-private-reply-person-gap\|tries an opening private reply later"` | **red as expected, 3 failed / 1 passed**: the slow lane — `last_opening_message_at` `null` after the private reply was sent; the error class — `unknown` where `waiting` (1 minute) expected; the result save — the opening port never called |
| 2 | The three files with the fix | same files, no filter | **3 files, 57 / 57 passed** (the slow-lane file 14 / 14 after the second turn was made due — `box_start`, `last_sent_at`, `next_run_at` moved back) |
| 3 | Nearby unit: every instagram-sending and instagram-outgoing-message unit file, the contact service | `vitest run --project unit-db --project unit src/domains/app/sub-domains/instagram-sending/__tests__/unit src/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__ contact.service.unit.test.ts` | **52 files, 460 / 460 passed** (slow, fast, reply, broadcast lanes, the send core, the fence, the error class, the outgoing-message service), 555 s |
| 4 | Nearby integration: instagram-sending | `vitest run --project integration src/domains/app/sub-domains/instagram-sending/__tests__/integration` | **4 files, 29 / 29 passed** |
| 5 | Static | `pnpm lint`, `pnpm typecheck` | clean |

## Standing deviations

None. Built behaviour touched: feat-instagram-dm-sending SN4 (the opening bookkeeping) and plan §33.1 ("try later"
for an opening private reply) — both now key on any private reply as well as the hello (P-D1).

## Revisions to upcoming rows

None.

## Summary

A comment's first DM sent as a private reply now counts as her opening DM whatever step sends it: its `sent` /
`unknown` moves `last_opening_message_at`, so the slow lane holds her next opening private reply for 24 hours, and
a "try later" gets the 1 / 5 / 15-minute retries. A hello keeps today's bookkeeping in every channel; a plain direct
DM never moves the time. Findings left open: the waiting estimate and watch queries and the fast lane's "window
closed" fallback are still hello-only (P-D4, P-D5).

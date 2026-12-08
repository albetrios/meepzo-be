# fix-mark-read-reactions-2026-12-07-mvcw — as built

Baseline: none · KICKOFF.md go 2026-12-07 (lite, [M-D11](plans/decisions.md))

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests first (AC-1–AC-4) | `insertInstagramConversationMessage` (conversation test factory) takes `kind` (`text` default, `reaction` → no text, a `reaction` value); route 162 integration case "marks read up to a message — her reactions after it never count as unread" (2 reactions after the cut → 0, then a text after them → 1); db unit case "her text counts as unread, her reaction after it does not" (intake: text + reaction → `unread_count` 1). The existing "marks read — all, or up to a message …" case kept as is | none | — | M-D5 (tests picked: #1 #2 #3; skipped #4 `pnpm test:global` — risk: none for a tests-only row, no commit) | none (staged only, M-D11) | 2026-12-07 · user · working tree (uncommitted) |
| R2 | The fix: shared constant, recount filter, intake reads it (AC-1–AC-4) | `INSTAGRAM_CONVERSATION_UNCOUNTED_MESSAGE_KINDS` (`['reaction']`, typed as message kinds) in `instagram-conversation-message.constants.ts`; `countContactMessagesAfter` (`instagram-conversation.repository.ts`) adds `notInArray(kind, …)`; `recordInboundMessage` reads the list (`isReaction` → `isUncounted`, same four effects); **plus (M-D12)** `uncountedMessageKindsSql()` exported from `instagram-conversation-message.repository.ts`, used by the raw-SQL reply fills `InstagramAnalyticsRepository.rebuildAccountDays` and `AutomationOutcomeRepository.rebuildAccountDays` in place of `m.kind <> 'reaction'`; TSDoc on all three | two more files than planned (the two fills); the SQL helper lives in a repository, not a util | the fills held the same rule (reuse before create); the global scan `no-direct-db-in-services` forbids `drizzle-orm` outside repositories (fix round 1 moved it; precedent `contactChatWindowClosingSql`) | M-D8, M-D9, M-D12 | none (staged only, M-D11) | 2026-12-07 · user · working tree (uncommitted) |
| R3 | Docs where the unread rule is written | `instagram-conversation.overview.md` › Key invariants: "One unread rule"; `instagram-conversation-message.overview.md` › Key invariants: "Uncounted kinds" (the intake's four effects, route 162's recount, the two fills). Grep across `src/`, `docs/`, `agent-os/`: no other doc states the rule (`src/POLICIES.md` holds no message-kind constant; `FLOWS.md` lists reactions as a webhook kind only) | none | — | M-D8, M-D12 | none (staged only) | 2026-12-07 · user · working tree (uncommitted) |
| R4 | Close — gates by M-D5, acceptance, test report, `done`, `frozen` | the user's pick: #1 every static step of `tooling/validate/gates.ts` (33/33), #2 the four changed folders' tests (35 files, 240 tests), #7 `pnpm sonar:scan` (0 / 0); skipped #3–#6, #8 with their risks ([test-report § 7](plans/test-report.md)); `plans/acceptance.md` AC-1–AC-4 pass; `pnpm iteration:test-report` + log row | the full `ci:local --selected` selection (457 files), the application-role tests and the pre-merge review not run | M-D5 — the user picks | M-D5 | none (staged only) | — |

### R1 verification (picked by the user, M-D5)

| # | Test | Command | Result |
| --- | --- | --- | --- |
| 1 | bug test (route 162, reactions) | `pnpm vitest run --project integration src/domains/app/sub-domains/instagram-conversation/__tests__/integration/instagram-conversation.integration.test.ts -t "marks read"` | **red as expected**: `expected 2 to be +0` (2 reactions counted as unread) |
| 2 | existing mark-read case | same run | green |
| 3 | intake reaction case | `pnpm vitest run --project unit-db …/instagram-conversation-message-change.db.unit.test.ts -t "her text counts as unread"` | green (the intake already skips reactions) |
| 4 | `pnpm test:global` | — | skipped by the user |

Note: a first run that passed both files in one `vitest run` (two projects together) failed before any test with
`database "meepzo_be_test_worker_1" does not exist` — a harness setup issue from mixing projects, not a test result;
each project run on its own worked.

### R2 verification (picked by the user, M-D5: #1–#8)

| # | Test | Result |
| --- | --- | --- |
| 1–2, 4 | `pnpm vitest run --project integration …/instagram-conversation.integration.test.ts` (whole file) | 24 / 24 green — the bug test now green (was `expected 2 to be +0`) |
| 3, 5 | `pnpm vitest run --project unit-db …/instagram-conversation-message-change.db.unit.test.ts` (whole file) | 8 / 8 green |
| 6–7 | `pnpm vitest run --project unit-db` the analytics and automation-outcome repository db tests, `-t "rebuilds"` | 2 / 2 green (their data holds no reaction: proves the query runs with the list, not the filter itself) |
| 8 | `pnpm test:global` | first run **1 failed**: `no-direct-db-in-services` — the helper imported `drizzle-orm` in `instagram-conversation-message.util.ts`; fix round 1 moved it into the message repository; rerun (user's pick: #4–#8) 40 / 40 files, 177 / 177 green |
| — | `pnpm typecheck`, `pnpm tsdoc:check` (0 / 0), `pnpm validate` | green (static, not tests) |

## Revisions to upcoming rows

none

## Summary

- Planned, not built: none.
- Built, not planned: the two reply fills (analytics, automation outcome) read the shared list (M-D12, SCOPE, user OK).
- Follow-ups for the next iteration: the two fills' db tests hold no reaction in their data, so they prove the query
  runs with the list, not that a reaction is left out — a reaction row in each would pin it; `unread_count` values
  already stored wrong are fixed by the next read or inbound message (out of scope, M-D7).

## Standing deviations

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |

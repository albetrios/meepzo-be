# fix-automation-leftovers-2026-12-02-xxmg — as built

Baseline: none · KICKOFF.md go 2026-12-02 (lite; the user's go: all rows in one run, reviewed at Close)

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The window's real end for "closing" (L-D5–L-D8) | `contactChatWindowClosingSql` in `contact/contact-chat-window.repository.ts` (open by the rule's range arms, and its end — `greatest` of both — within the lead); `contactChatWindowStartedAt` in `contact-chat-window.util.ts` (the start of the window that ends last, a tie keeps her last DM). The notice's `listClosingWindows({ organizationPublicId, at, limit })` selects both window times and orders by the window's end; the service keys each window by `contactChatWindowStartedAt` and tells `window_ends_at` by `contactChatWindowEndsAt`; route 155's `windowClosing` is `{ at }` through the same SQL condition. `instagramConversationClosingWindowBounds` → `instagramConversationClosingWindowLookback(now)` (now − 7 days) for the first read. `INSTAGRAM_CONVERSATION_WINDOW_CLOSING_HOURS` removed; route 155 reads `INSTAGRAM_CONVERSATION_WINDOW_CLOSING_LEAD_MILLISECONDS`. Overviews (instagram-conversation, contact) and TSDoc updated | none from the plan; the old `isAdWindowNotLonger` filter in both reads is gone (replaced, not kept beside) | reuse before create — one closing condition, one lead | L-D5–L-D8 | (this row's commit) | — |
| R2 | The sweep moves a due, not-connected account forward one cadence (L-D9–L-D11) | `listCommentChecksDue` joins `LIVE_INSTAGRAM_ACCOUNT` (instagram, live organization — `CONNECTED_INSTAGRAM_ACCOUNT` now builds on it) and returns `isConnected`; the duty's per-organization step keeps the one existing claim (`claimCommentChecks`, next check +30 min) for every listed due account, adds a look only for a connected one, returns the connected count as `done`, and logs `app.instagram_webhook.missed_comment_disconnected_moved_on` with the moved count. No migration, no new column, no reconnect hook. Overviews (instagram-media, instagram-webhook) and TSDoc updated | the existing claim is the "move forward" write — no second write path | reuse before create | L-D9–L-D11 | (this row's commit) | — |
| R3 | `idx_health_problems_automation` partial (L-D12) | `health-problem.schema.ts`: `.where(automation_id IS NOT NULL)`; migration `20261202100000_app_health_problems_automation_index_partial.sql` — drop and recreate under the same name, both without `CONCURRENTLY` with `migration-safety` notes (the table exists only on this unmerged branch, empty everywhere) | none | — | L-D12 | (this row's commit) | — |

## Verification

| Row | Command | Result |
| --- | --- | --- |
| R1 | `pnpm vitest run` contact-chat-window util unit · instagram-conversation-notice unit · notice repository db unit · instagram-conversation integration | 4 files, 42 tests passed; `pnpm typecheck`, Biome, `pnpm tsdoc:check` (0/0), markdownlint clean |

| R2 | `pnpm vitest run` missed-comment sweep duty db unit · app query plans db unit (the listing still an Index Scan on `idx_instagram_accounts_next_comment_check`) · missed-comment check processor unit | 3 files, 22 tests passed; typecheck, Biome (one pre-existing complexity warning in the untouched intake processor), `pnpm tsdoc:check` 0/0, markdownlint clean |
| R3 | `pnpm db:migrate` (applied) · `pnpm db:migrate:lint` (0 violations, 211 files) · `pnpm vitest run` index hygiene · tenant composite foreign keys · constraint validation · the health-problem folder (unit, db, integration) | 7 files, 69 tests passed |

## Revisions to upcoming rows

none

## Summary

(written at Close)

## Standing deviations

(written at Close)

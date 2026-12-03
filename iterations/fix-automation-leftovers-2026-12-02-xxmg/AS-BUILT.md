# fix-automation-leftovers-2026-12-02-xxmg — as built

Baseline: none · KICKOFF.md go 2026-12-02 (lite; the user's go: all rows in one run, reviewed at Close)

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The window's real end for "closing" (L-D5–L-D8) | `contactChatWindowClosingSql` in `contact/contact-chat-window.repository.ts` (open by the rule's range arms, and its end — `greatest` of both — within the lead); `contactChatWindowStartedAt` in `contact-chat-window.util.ts` (the start of the window that ends last, a tie keeps her last DM). The notice's `listClosingWindows({ organizationPublicId, at, limit })` selects both window times and orders by the window's end; the service keys each window by `contactChatWindowStartedAt` and tells `window_ends_at` by `contactChatWindowEndsAt`; route 155's `windowClosing` is `{ at }` through the same SQL condition. `instagramConversationClosingWindowBounds` → `instagramConversationClosingWindowLookback(now)` (now − 7 days) for the first read. `INSTAGRAM_CONVERSATION_WINDOW_CLOSING_HOURS` removed; route 155 reads `INSTAGRAM_CONVERSATION_WINDOW_CLOSING_LEAD_MILLISECONDS`. Overviews (instagram-conversation, contact) and TSDoc updated | none from the plan; the old `isAdWindowNotLonger` filter in both reads is gone (replaced, not kept beside) | reuse before create — one closing condition, one lead | L-D5–L-D8 | `970a2f3f` | — |
| R2 | The sweep moves a due, not-connected account forward one cadence (L-D9–L-D11) | `listCommentChecksDue` joins `LIVE_INSTAGRAM_ACCOUNT` (instagram, live organization — `CONNECTED_INSTAGRAM_ACCOUNT` now builds on it) and returns `isConnected`; the duty's per-organization step keeps the one existing claim (`claimCommentChecks`, next check +30 min) for every listed due account, adds a look only for a connected one, returns every claim as `done` (L-D15; was the connected count until the review), and logs `app.instagram_webhook.missed_comment_disconnected_moved_on` with the moved count. No migration, no new column, no reconnect hook. Overviews (instagram-media, instagram-webhook) and TSDoc updated | the existing claim is the "move forward" write — no second write path | reuse before create | L-D9–L-D11 | `7477a5f1` | — |
| R3 | `idx_health_problems_automation` partial (L-D12) | `health-problem.schema.ts`: `.where(automation_id IS NOT NULL)`; migration `20261202100000_app_health_problems_automation_index_partial.sql` — drop and recreate under the same name, both without `CONCURRENTLY` with `migration-safety` notes (the table exists only on this unmerged branch, empty everywhere) | none | — | L-D12 | `cc7343ad` | — |
| R4 | Close: the gates on the reachable tests, the application-role tests, SonarQube, the pre-merge review, acceptance, the test report; done → frozen → one push | The first `pnpm ci:local --selected` stopped at the static "Domain unit matrix" step: seven unit tests missing from the pushed automation-health work. Added four files (L-D14): `automation-outcome.service.unit`, `health-problem.service.unit`, `health-problem.repository.db.unit`, `instagram-account-health.service.unit`. The pre-merge review (SQL design, RLS, production hardening, verifier) found no critical or major; its fixes (L-D15): the sweep's `done` counts every claim, the watched-post subqueries run only for a connected account, the closing condition binds its lead, the open-window comment corrected | four test files not planned — a gate the Close runs; review fixes | the gate fails closed on them; the review's minors were cheap | L-D14, L-D15 | `497416f5` + the Close commit | — |

## Verification

| Row | Command | Result |
| --- | --- | --- |
| R1 | `pnpm vitest run` contact-chat-window util unit · instagram-conversation-notice unit · notice repository db unit · instagram-conversation integration | 4 files, 42 tests passed; `pnpm typecheck`, Biome, `pnpm tsdoc:check` (0/0), markdownlint clean |

| R2 | `pnpm vitest run` missed-comment sweep duty db unit · app query plans db unit (the listing still an Index Scan on `idx_instagram_accounts_next_comment_check`) · missed-comment check processor unit | 3 files, 22 tests passed; typecheck, Biome (one pre-existing complexity warning in the untouched intake processor), `pnpm tsdoc:check` 0/0, markdownlint clean |
| R3 | `pnpm db:migrate` (applied) · `pnpm db:migrate:lint` (0 violations, 211 files) · `pnpm vitest run` index hygiene · tenant composite foreign keys · constraint validation · the health-problem folder (unit, db, integration) | 7 files, 69 tests passed |

## Revisions to upcoming rows

none

## Summary

- Planned, not built (deferred — user OK): none. All three leftovers are built; the month-limit copy was already fixed (L-D1).
- Built, not planned: four unit test files the Close gate's domain unit matrix required of the pushed automation-health work (L-D14); the pre-merge review's small fixes (L-D15).
- Accepted (L-D15): the window check's first read is unordered and cut by its 40 s budget — wider now with the 7-day lookback; a not-connected account is written every 30 minutes.
- Follow-ups for the next iteration ("never silent", user go 2026-12-02): the Conversation Routing guard, the per-comment trace, and catalog v6's F1–F3 (account-insight metric names, the `message_edit` subscription, story metric names); whether the 7-day ad window should read the business's routing setting (1–30 days).
- Carried over: the route 155 service's TSDoc still says "the window-closing bounds from now" (verifier nit) — fixed in the next iteration, so the pushed tree stays the one the Close gate tested.
- Owner tests unchanged: the ad window and webhook silence on a real account; H-D18.

## Standing deviations

The complete list where the code differs from what the brief says (Baseline none; this iteration's own):

| Item | Brief says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
| A reconnected account's next missed-comment check | a reconnect brings it back to now | as it falls — due again within one cadence (30 min); the named method is the webhook-gap pass, not a reconnect | fix-automation-leftovers | [L-D10](plans/decisions.md) |
| The sweep's `done` count | — | every claim, the connected / moved-on split in the log | fix-automation-leftovers | [L-D15](plans/decisions.md) |

Resolved by this iteration: feat-automation-health's "The window-closing notice follows the 7-day window (AW5) — built with 24-hour bounds" (R1).

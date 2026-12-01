# fix-broadcast-quick-reply-taps-2026-12-01-ucob — as built

Baseline: none · KICKOFF.md go given 2026-12-01 (lite) · started 2026-12-01

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Q1 | `readMessage` reads a broadcast quick reply as the postback tap; unit tests; TSDoc | `readMessage` returns the `postback` dispatch when `inboundKind === 'message'` and `quick_reply.payload` parses with `parseBroadcastButtonPayload`; new private helper `broadcastTapDispatch` shared with `readPostback`; `InstagramWebhookEventDispatch` TSDoc updated. Test: "a broadcast quick-reply tap reads as the postback a button tap is" (broadcast → postback; automation / email / none / malformed → message; story reply unchanged) | none | — | Q-D3 | the Q1–Q3 commit | 2026-12-01 · user · the working tree tested by runs 1–10 |
| Q2 | Intake proof, tests only | 2 DB tests + helper `storeBroadcastQuickReplyTap`: processed → message `sent`, taps [77], no reply, start-automation run; switch off → skipped `automation_disabled`, message `sent`, taps [77], no reply, no run. No processor change needed | none | — | Q-D3, WH3 | the Q1–Q3 commit | 2026-12-01 · user · the working tree tested by runs 1–10 |
| Q3 | Docs | `instagram-webhook.overview.md` (dispatch bullet), `broadcast-recipient.overview.md` (button payload bullet: buttons and quick replies). `src/FLOWS.md` unchanged (names "taps" generically) | FLOWS.md not edited | nothing there describes the parse | — | the Q1–Q3 commit | 2026-12-01 · user · the working tree tested by runs 1–10 |

## Test selection (Q-D5 — the user picks every run)

| Run | Offered (#) | Picked by the user | Skipped | Risk of each skip (one line) | Result |
| --- | --- | --- | --- | --- | --- |
| Rows Q1–Q3 (2026-12-01) | 1–10 (table in chat: dispatch unit · intake db · intake unit · inbound-seam policy · conversation-message unit · automation-run db · other-starts e2e · broadcast integration · `pnpm test:global` · full `pnpm test:select --run`) | **all, 1–10** ("all test 1 to 10") | none | — | 1–8: 8 files, 188 passed, 2 skipped (existing skips, not this change), 201 s · the 3 new tests alone: 5 passed (3 new + 2 neighbours matched by name) · 9: 40 files, 177 passed, 34 s · 10 (`pnpm test:select --run`, selection 420 of 1511): ran 403 files / 4419 tests, all passed, exit 0, 2755 s — fast 189 files (1753 passed, 3 skipped), unit-db 18 (149), e2e 19 (146), integration 70 (818), security 101 (1538), performance 6 (15); **not run by that command**: chaos 8 and smoke 9 (their own `pnpm test:chaos` / `pnpm test:smoke`) — offered to the user 2026-12-01, **skipped by the user** — risk: low, the fix touches neither fault handling (chaos) nor domain boot (smoke), but both stay unproven for this tree · the repository's turn-end hook (`be-turn-end-tests.mjs`, not a user pick) reported a failure with an empty `Error:` line while #10 ran; #10's fast lane then passed the same files, so it was the two runs colliding, not a test failure |

## Revisions to upcoming rows

none

## Summary

- Planned, not built (deferred — user OK): …
- Built, not planned: …
- Follow-ups for the next iteration: …

## Standing deviations

The complete list of where the code differs from the drop — empty for an initial iteration (Baseline `none`), plus this
iteration's new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |

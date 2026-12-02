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

| Close (2026-12-01/02) | 1 `pnpm ci:local --selected` · 2 `pnpm test:rls-role:changed` · 3 `pnpm test:smoke` · 4 `pnpm test:chaos` | **1, 2** | 3, 4 — risk low: the fix touches neither fault handling (chaos) nor domain boot (smoke) | 1: exit 0, 2,923 s — static gates + 403 files, the R1 inbox assertion included · 2: 60 files, 880 tests, exit 0, 773 s (a first try hit the agent's own 590 s limit — exit 124, not a failure) · static, not tests: `pnpm validate` exit 0; `pnpm sonar:scan` 0 issues / 0 hotspots, re-scanned on the final tree |

## Close — pre-merge review (be-verifier only; no reviewer's `when` matched the diff)

PASS — 0 critical, 0 major. R1 (minor): no test proved the tap still reaches the team inbox → **fixed**: the first
quick-reply DB test asserts `{ kind: 'text', text: 'Yes please' }` ([Q-D10](plans/decisions.md)). R2 (minor): a broadcast
quick-reply payload inside a referral still counts as a reply → **out of scope** ([Q-D9](plans/decisions.md)). R3 (nit):
an unsent quick reply still counts as a tap, as a button tap does → recorded ([Q-D8](plans/decisions.md)). R4 (nit):
`plans/acceptance.md` filled at Close.

## Revisions to upcoming rows

none

## Summary

- Planned, not built (deferred — user OK): none. AC-6 is now the automated re-test — the quick-reply webhook replayed through the stack, `taps 1, replies 0` — step 8 of the bug-fix process (v4); the real-account re-test is dropped ([Q-D11](plans/decisions.md)).
- Built, not planned: the team-inbox assertion (R1, [Q-D10](plans/decisions.md)) in the Q2 test, after Q1–Q3's commit.
- Follow-ups for the next iteration: step 8's automated re-test (AC-6, [Q-D11](plans/decisions.md)); a broadcast quick-reply payload inside a referral stays a reply ([Q-D9](plans/decisions.md)) — revisit only if Meta ever sends one; the turn-end hook (`be-turn-end-tests.mjs`) can report an empty failure while another test run holds the machine — worth a look in agent-os.

## Standing deviations

The complete list of where the code differs from the drop — empty for an initial iteration (Baseline `none`), plus this
iteration's new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
| A broadcast quick-reply payload carried by a referral's message | (the brief names only message events) | stays a referral and counts as a reply | fix-broadcast-quick-reply-taps-2026-12-01-ucob | [Q-D9](plans/decisions.md) |

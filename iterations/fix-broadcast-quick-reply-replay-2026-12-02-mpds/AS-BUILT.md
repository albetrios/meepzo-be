# fix-broadcast-quick-reply-replay-2026-12-02-mpds — as built

Baseline: none · KICKOFF.md go given 2026-12-02 (lite) · started 2026-12-02

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | One e2e test: a quick-replies broadcast sent over the routes, her tap delivered signed to route 61, real intake; `taps 1, replies 0`, message `sent`, inbox "Yes please"; and automations off | `src/domains/app/__tests__/e2e/instagram-broadcast-quick-reply.e2e.test.ts`, 2 cases. The broadcast is made and sent over routes 71 and 75 and the broadcast lane (Meta by nock); the tap **replays the exact `quick_reply.payload` our send carried**, read from the faked Meta send, and the test checks it equals `<brc_…>::<igm_…>`. Case 1 first sets the sent message back to `unknown` (Meta's answer lost) so her tap's proof is seen: `unknown` → `sent`. Case 2 turns automations off over the settings route (PATCH, as the owner) | (1) Jordan's contact is inserted with the contact factory (open chat, tag `vip`), as the broadcast flow test does — not made over a route · (2) routes 71 and 75 are posted directly (`postAsMember`), not through `sendBroadcastOverRoutes` as KICKOFF P1 and P-D4 name it | (1) no route makes a contact; the flow test's own pattern · (2) `sendBroadcastOverRoutes` sends a text message only; the test needs a quick-replies message (pre-merge review) | P-D4 | `7e57ecc3` | 2026-12-02 · user · the tree tested by runs 1, 3 and the red check |

## Test selection (P-D3 — the user picks every run)

| Run | Offered (#) | Picked by the user | Skipped | Risk of each skip (one line) | Result |
| --- | --- | --- | --- | --- | --- |
| P1 (2026-12-02) | 1 the new e2e file · 2 `instagram-broadcast-flow.e2e.test.ts` · 3 `pnpm test:global` · 4 `pnpm test:select --run` | **1, 3** | 2 — low: no shared helper changed · 4 — low: one new test file only | 1: first run — case 2 passed, case 1 failed in its own setup (the `unknown` update broke `chk_instagram_outgoing_messages_sent`: `sent` ⇔ `sent_at` set); fix 1 of 2: clear `sent_at` too → rerun: 2 passed, 14 s · 3: 40 files, 177 passed, 23 s |
| P1 red check (user picked) | the new e2e file with F2's fix undone (`instagram-webhook-event-dispatch.util.ts` at `ae85482^`, not committed) | **yes** | — | — | both cases **failed** on `{ taps: 1, replies: 0 }` — F2's symptom; the fixed file restored from a backup, `git diff` 0 lines |
| Close (2026-12-02) | 1 `pnpm ci:local --selected` · 2 `pnpm test:rls-role:changed` · 3 the new e2e again (after the review nits) | **1, 2** | 3 — none: test 1's selection reran the e2e | 1: 14 files (13 unit, the new e2e), exit 0, 96 s · 2: 1 file, 2 passed, 16 s · static: `pnpm validate`, `tsdoc:check` 0/0, Sonar 0 issues (re-scanned after the nits) |

## Close — pre-merge review (be-verifier only)

PASS — 0 critical, 0 major. Minor: KICKOFF/P-D4 named `sendBroadcastOverRoutes` though routes 71/75 are posted directly → recorded in the P1 row's Difference; the P1 commit cell → `7e57ecc3`. Nits (user: apply): the inbox check reads the text only; each case checks `taps 0, replies 0` before the tap.

## Revisions to upcoming rows

none

## Summary

- Planned, not built (deferred — user OK): the live replay against the running dev stack ([P-D6](plans/decisions.md)).
- Built, not planned: the red check (F2's fix undone for one run) and the two review nits.
- Follow-ups for the next iteration: none for F2. The freeze check flags `fix-comment-log-run-cancel-2026-12-01-ongy` (another session's F1) for a missing test report — not this iteration's.

## Standing deviations

None — Baseline `none`, and this iteration adds a test only.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |

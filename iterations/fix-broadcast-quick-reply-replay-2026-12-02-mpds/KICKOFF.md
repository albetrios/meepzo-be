# KICKOFF — fix-broadcast-quick-reply-replay-2026-12-02-mpds

## 1. Header

Iteration `fix-broadcast-quick-reply-replay-2026-12-02-mpds` · Process **lite** · Mode initial · Baseline `none` ·
Intake mode `brief` (`intake-files/BRIEF.md`, Intake hash `583d82d3fb75`) · Schema-routes — · 2026-12-02 ·
branch `feat/instagram-automation` @ `53fc17de`.

## 2. Goal and scope

F2's step 8 (bug-fix process v4): one tap on a broadcast's quick reply, replayed through the stack — signed webhook →
receiver → stored event → real intake → real broadcast services — gives `taps 1, replies 0`
(`fix-broadcast-quick-reply-taps-2026-12-01-ucob` › Q-D11, AC-6).

- In scope: one new e2e test file under `src/domains/app/__tests__/e2e/`; nothing else under `src/`.
- Out of scope: product code; the live replay against the running dev stack ([P-D5](plans/decisions.md)); F1, F3–F5.
  No `db-changes.md`, `route-changes.md` or `worker-changes.md` (nothing changes).

## 3. Locked decisions

- A new lite fix; push once after the freeze; the user picks every test run ([P-D1–P-D3](plans/decisions.md)).
- The broadcast is made over the routes with Meta faked by nock ([P-D4](plans/decisions.md)).

## 4. Features and order

P1 the test → P2 Close.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | `instagram-broadcast-quick-reply.e2e.test.ts`: a connected account and a contact; a broadcast with a quick-replies message sent to her over the routes (`sendBroadcastOverRoutes`, the broadcast lane, Meta by nock); then her tap delivered signed to route 61 (`message.quick_reply.payload = <brc_…>::<igm_…>`, text "Yes please") → 200, one stored `message` event → intake (`processInstagramEvents`) → assert from the database: `taps` 1, `replies` 0, the message `sent`, the inbox message "Yes please". Second case: automations off → skipped `automation_disabled`, `taps` 1, `replies` 0. Before any run, the test table to the user (P-D3) | flow | — | `/be-build-requirement` (be-test-generator) | AC-1–AC-5 | Claude | done |
| P2 | Close: `pnpm validate`, `tsdoc:check`, Sonar, the tests the user picks, `/be-pre-merge-review`, `plans/acceptance.md`, `AS-BUILT.md`, `pnpm iteration:test-report` (+ the user's picks), then `done` → `frozen`; F2's AC-6 filled with this evidence; ask before the one push | flow | P1 | be-kickoff-iteration › Close | AC-1–AC-5 | Claude | open |

## 6. Requirements index

`quality.broadcast-quick-reply-replay` — the BRIEF's "What changes" and Rules; acceptance AC-1 to AC-5 in
[`plans/acceptance.md`](plans/acceptance.md).

## 7. Open AMBER items

[P-D4](plans/decisions.md) (broadcast over the routes) and [P-D5](plans/decisions.md) (live replay not here) — confirmed
by the go.

## 8. Standing deviations

n/a — Baseline `none`.

## 9. Definition of done

P1 and P2 `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with the user's test picks and skips; the Close gates
green; `plans/test-report.md` and its log row; F2's `plans/acceptance.md` AC-6 points here.

## 10. Verification

Brief mode: AC-1 to AC-5. Tests picked by the user at P1 and Close (P-D3). Only a test file under
`src/domains/app/` is added — not on the escalation list.

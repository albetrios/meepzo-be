# KICKOFF — fix-private-reply-person-gap-2026-12-03-bmqz

## 1. Header

Iteration `fix-private-reply-person-gap-2026-12-03-bmqz` · Process **lite** · Mode initial · Baseline `none` · Intake
mode `brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `90fa507fb9d1`) · Schema-routes — ·
2026-12-03.

## 2. Goal and scope

A comment's first DM sent as a private reply counts as her opening DM whatever step sends it, so an automation with
no hello step keeps the 24-hour person rule (one opening private reply per person per 24 hours) and gets the
opening private reply's 1 / 5 / 15-minute "try later" retries (fake test TS-24).

- In scope: one pure rule "is this her opening DM" in `instagram-outgoing-message.util.ts` (a hello in any channel,
  or any private reply); the result save's opening bookkeeping (`recordSettledMessage`) and the error class's
  "try later" ladder (`decideTryLater`) use it; TSDoc; the regression tests (red today).
- Out of scope: the slow lane's waiting estimate and watch queries, the fast lane's "window closed" fallback, the
  comment log's `opening_dm_status`, schema, migrations, routes, the frontend ([P-D4](plans/decisions.md),
  [P-D5](plans/decisions.md)).

## 3. Locked decisions

- Fix option B: "opening DM" = hello in any channel **or** any private reply ([P-D1](plans/decisions.md)).
- Lite, backend only, detached worktree `meepzo-be-wt-reconnect` on `32ccc28d` ([P-D2](plans/decisions.md)).
- One local commit, no push, no PR ([P-D3](plans/decisions.md)).

## 4. Features and order

One flow: the result save and the error class. R1 (regression tests, red) → R2 (the fix, green) → R3 (close).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The regression tests first: `instagram-slow-lane.service.db.unit.test.ts` — a no-hello automation, two waiting `message` private replies to one person, the real opening bookkeeping wired: the first `sent` sets `last_opening_message_at`, the second is held 24 h (red today: sent again); `instagram-send-error.util.unit.test.ts` — "try later" on a `message` private reply → put back 1 minute, on a `message` direct → `unknown` (red today); `instagram-outgoing-message.service.unit.test.ts` — the bookkeeping for a `message` private reply, never for a `message` direct DM | flow | — | `/be-build-requirement` (be-test-generator) | AC-1, AC-2, AC-3 | Claude | done |
| R2 | `isInstagramOpeningDirectMessage` in `instagram-outgoing-message.util.ts`; `recordSettledMessage` and `decideTryLater` use the rule; TSDoc of both, the opening port's type and `ContactService.recordContactOpeningMessage` | change | R1 | `/be-build-requirement` (be-tsdoc-export-guard) | AC-1–AC-3 | Claude | done |
| R3 | Acceptance and close — `plans/acceptance.md`, the gates (`pnpm lint`, `pnpm typecheck`, the new and nearby tests), `done`, `frozen` | flow | R1, R2 | — | AC-1–AC-4 | Claude | done |

## 6. Requirements index

`flow.private-reply-is-opening-dm` — the only requirement; each `BRIEF.md` acceptance criterion is one row of
[`plans/acceptance.md`](plans/acceptance.md). No route, table or worker changes (no change files).

## 7. Open AMBER items

P-D4 (estimate and watch queries left hello-only), P-D5 (fast-lane fallback left hello-only) —
[`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`. Touches built behaviour of feat-instagram-dm-sending SN4 (the opening bookkeeping in the
result save) and plan §33.1 ("try later" for an opening private reply): both now key on the private reply as well
as the hello. Recorded in `AS-BUILT.md`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its rows and verification; `pnpm lint`,
`pnpm typecheck` and the selected tests green; Status `done`, then `frozen`; one local commit.

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria (AC-1–AC-4). Touches only `src/domains/app/sub-domains/instagram-sending/`
(the outgoing-message service and util, the error util, tests) and a TSDoc line in `contact.service.ts` — nothing on
the escalation list, so no full suite. Tests: the new cases red on the old code, then green; the whole slow-lane,
fast-lane, send-error, outgoing-message service unit files and the instagram-sending integration file.

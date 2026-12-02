# KICKOFF — fix-broadcast-quick-reply-taps-2026-12-01-ucob

## 1. Header

Iteration `fix-broadcast-quick-reply-taps-2026-12-01-ucob` · Process **lite** · Mode initial · Baseline `none` ·
Intake mode `brief` (`intake-files/BRIEF.md`, Intake hash `615922ea6b96`) · Schema-routes — · 2026-12-01 ·
branch `feat/instagram-automation` @ `fbea7aa`.

## 2. Goal and scope

When a customer taps one of a broadcast's quick replies, the broadcast's `taps` goes up by 1, not its `replies`
(re-test 2026-11-30, Test 13, F2).

**Cause (code read 2026-12-01).** A broadcast's quick replies carry `<brc_…>::<igm_…>`
(`instagram-outgoing-message-compose.util.ts:321`). Instagram returns a quick-reply tap as a `message` event with
`message.quick_reply.payload`. `readMessage` (`instagram-webhook-event-dispatch.util.ts:296`) keeps that only as
`quickReplyPayload`. Only `readPostback` (:348) parses the broadcast code, and `readTapBeforeEngine`
(`instagram-webhook-intake.processor.ts:1170`) returns `null` for any kind but `postback`. So the tap counts as a reply
(`BROADCAST_REPLY_KINDS`, :1134).

- **In scope:** the dispatch reads a `message` whose quick-reply payload parses as a broadcast button
  (`parseBroadcastButtonPayload`) as the same `postback` dispatch a button tap gets ([Q-D3](plans/decisions.md)). After
  that, intake works unchanged: message `sent`, `taps` + 1, start automation, no reply, on the WH3 skipped path too.
  Tests and docs move with the change.
- **Out of scope:** F1, F3, F4, F5 and the re-test's "Not bugs" list. How broadcasts are composed. No schema, route or
  worker-wiring change, so no `db-changes.md`, `route-changes.md` or `worker-changes.md`.

## 3. Locked decisions

- Push once after the freeze; lite; backend only on `feat/instagram-automation` ([Q-D1, Q-D2](plans/decisions.md)).
- Option A, read at parse ([Q-D3](plans/decisions.md)); a stop-word quick reply counts as a tap only ([Q-D4](plans/decisions.md)).
- **Tests: the user picks every run** ([Q-D5](plans/decisions.md)). Before any test, stop with the numbered table
  (`# · test file · type · why picked · rough time`), run only the picked numbers, give a one-line risk per skip, and
  record both in `AS-BUILT.md` and `plans/test-report.md`.

## 4. Features and order

One feature (count the quick-reply tap), in order: Q1 the parse → Q2 the intake proof → Q3 docs → Q4 Close.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Q1 | The parse: in `readMessage`, when `inboundKind === 'message'` and `quick_reply.payload` parses as `<brc_…>::<igm_…>`, return the `postback` dispatch (`button: null`, `messagePublicId`, `broadcastPublicId`), sharing one helper with `readPostback`. Update the `InstagramWebhookEventDispatch` TSDoc. Unit tests: broadcast quick reply → postback; automation / email / plain text / no quick reply → message | flow | — | `/be-build-requirement` (be-test-generator, be-tsdoc-export-guard) | AC-1, AC-2 | Claude | done |
| Q2 | The intake proof (tests only; no processor change expected): a stored `message` event with a broadcast quick reply → `processed`, message `sent`, `taps` [77], `recordContactReply` not called, start automation run created; and the same with automations off (`automation_disabled`) → `taps` [77]. If a processor change turns out to be needed, stop and ask (scope) | flow | Q1 | `/be-build-requirement` (be-test-generator) | AC-3, AC-4, AC-5 | Claude | done |
| Q3 | Docs: `instagram-webhook.overview.md` (a quick-reply tap is read as a tap), `broadcast-recipient.overview.md` § taps, and `src/FLOWS.md` if it describes the tap path (be-change-completeness-guard) | flow | Q1 | be-overview-doc-maintainer, be-system-narrative-maintainer | AC-1 | Claude | done |
| Q4 | Close: the gates (`pnpm validate`, `tsdoc:check`, `ci:local --selected` with the tests the user picks per Q-D5, `sonar:scan`), `/be-pre-merge-review`, `plans/acceptance.md`, `AS-BUILT.md` summary, `pnpm iteration:test-report` (plus the Q-D5 selection and skips), then `done` → `frozen`; ask before the one push | flow | Q1–Q3 | be-kickoff-iteration › Close | AC-1–AC-5, AC-7 | Claude | done |

## 6. Requirements index

`operations.broadcast-quick-reply-tap`: the BRIEF's "What changes" and Rules; acceptance AC-1 to AC-5 in
[`plans/acceptance.md`](plans/acceptance.md). AC-6 is the bug-fix process's step 8, after the freeze. AC-7 is Q-D5.

## 7. Open AMBER items

[Q-D6](plans/decisions.md) (inbox unchanged) and [Q-D7](plans/decisions.md) (the typed-message steps a tap skips). Both
are confirmed by your go.

## 8. Standing deviations

n/a — Baseline `none`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled (AC-6 marked "pending re-test"); `AS-BUILT.md` with each row, its
user-picked tests and skips, and the summary; the Close gates green; `plans/test-report.md` and its log row written,
with the Q-D5 selection.

## 10. Verification

Brief mode: AC-1 to AC-5 and AC-7 (`intake-files/BRIEF.md`). Tests are **picked by the user** at every row and at Close
([Q-D5](plans/decisions.md)), drawn from what the change can reach. The change touches only
`src/domains/app/sub-domains/instagram-webhook/`, which is not on the escalation list, so no full suite is implied.

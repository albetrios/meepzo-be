# Brief — one opening private reply per person per 24 hours, whatever step sends it

## What changes

No screen changes. Background sending only: a comment's first DM that goes out as a private reply
(channel `private_reply`) now counts as her opening DM even when the automation has no hello step
and the DM is a "message" step (`message_type = 'message'`), a follow ask, an email or a phone
question. Its `sent` / `unknown` result moves her `last_opening_message_at`, so the slow lane's
24-hour person rule holds her next opening private reply, and a "try later" answer from Meta gets
the opening private reply's 1 / 5 / 15-minute retries instead of `unknown`.

## Why

Problem (bug fix process step 1). Fake test TS-24 (fake-Instagram copy, meepzo-be on 3100,
database `meepzo_ti`, at `b862732a`) failed "Exactly one opening DM (private reply) for the 3
comments": the same person commented 3 times on a post of an automation with no hello step;
meepzo-be sent 2 private replies 31 s apart. Proof rows: 3 outgoing rows `message` / `slow` /
`private_reply` — row 1 `sent`, row 2 `skipped` · `replaced` (P35: her third comment's run replaced
the second's), row 3 `sent`; her contact activity `last_opening_message_at` NULL.

Cause (step 2, re-read at `32ccc28d`):

- The rule: `instagram-sending.constants.ts:524` `personGapHours: 24`; the slow lane holds a waiting
  private reply until `last_opening_message_at + 24 h` (`instagram-slow-lane.service.ts:311-321`).
- The time is written only when `message_type === 'opening_message'`
  (`instagram-outgoing-message.service.ts:1657-1669`, `recordSettledMessage`).
- An automation with no hello saves its first DM as the step's type (`message`, …) — still a private
  reply in the slow lane: the run's first DM answers the comment (`automation-run.service.ts:2651-2663`,
  `answersEventId`) and the place rule makes it `slow` / `private_reply`
  (`instagram-outgoing-message.util.ts:99-103`). Its send never moves `last_opening_message_at`, so
  the 24-hour check reads `null` and sends again.
- The same mistake in the error class: `instagram-send-error.util.ts:482` gives the 1 / 5 / 15-minute
  retries only to `opening_message` + `private_reply`; a `message` private reply is settled
  `unknown` on the first "try later".
- The comment log's `opening_dm_status: off` is **not** the same cause: that column is the hello
  step's status (`COMMENT_LOG_STEP_OF_RUN_STEP`, `automation-run.service.ts:316-323`; set only by the
  hello's results, `:2042`, `:3155`); with no hello step it stays `off` by design, and the DM shows
  in `messages_status`.

## Affected screens, entities and routes

- Screens: none
- Entities: `app.contact_activities.last_opening_message_at` (rows only — no schema change, no
  migration)
- Routes: none (background sending only)

## Rules

- Her opening DM is a hello (`opening_message`) in any channel, as today, **or** any DM sent as a
  private reply to her comment (channel `private_reply`).
- `sent` or `unknown` moves the time (as today); `failed`, `skipped`, `expired` do not.
- "Try later" (Meta's rate answer) on any private reply: the 1 / 5 / 15-minute ladder, then
  `failed` · `tries_used_up`; with `SEND_FENCE_ENABLED` a 5xx stays `unknown` (as today). Other DMs:
  `unknown` (as today).

## Acceptance criteria

- [ ] A no-hello automation's first DM (`message`, slow lane, private reply) sent: her
      `last_opening_message_at` is set; her second waiting private reply is held until 24 hours
      after it. Red on today's code (sent again, time `null`), green with the fix.
- [ ] A "try later" on a `message` private reply puts it back with the 1-minute retry; a `message`
      sent direct still settles `unknown`. Red today, green with the fix.
- [ ] A hello (`opening_message`) keeps today's bookkeeping in every channel; a plain direct DM
      (`message`, `direct`) never moves the time.
- [ ] The nearby instagram-sending and instagram-outgoing-message tests stay green; lint and
      typecheck pass.

## Out of scope

- The slow lane's waiting estimate and its watch (`instagram-outgoing-message.repository.ts:1397`,
  `:1418`, `instagram-sending-watch.repository.ts:164`) still count only hello rows — an estimate
  only, no send rule; and the fast lane's "window closed" fallback back to the slow lane
  (`instagram-fast-lane.service.ts:181-205`) is still hello-only. Noted as findings.
- The comment log's `opening_dm_status` (the hello's own column), schema, migrations, routes, the
  frontend.

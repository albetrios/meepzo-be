# Brief — a late proof that a timed-out send went out moves its run on, never sends it again, and is matched by the echo's own time

## What changes

No screen changes. Background sending only, three bugs of one area: what happens to a message
and its run after a send times out (`unknown`) and proof that it went out arrives later.

1. **B1 — a late proved `sent` moves the run on.** When a message left `unknown` is later proved
   `sent` (Meta's echo, Meta's id written late, her tap), and its run waits for `any` at that same
   step (D17), the run takes the `sent` result and moves on (the next step, the hello's tap wait,
   the follow wait, a question's wait, or `completed`) — today the result is dropped because the
   run is not `running`.
2. **B2 — her tap on the very message that timed out proves it; it is not sent again.** Her tap
   on a button of an `unknown` message already moves that row to `sent`; it now also tells the run
   (`sent`, in the tap's unit, before the engine takes the tap), so the engine takes the tap as
   the answer to a sent message instead of "her next action → send the pending step again"
   (D17's re-ask), which sent the same row a second time.
3. **B3 — the echo match window is measured from the echo's own time.** The fence-off echo match
   (`INSTAGRAM_ECHO_MATCH_MINUTES`, 10) and the fence-on fingerprint match
   (`INSTAGRAM_ECHO_HOLD_MINUTES`, 15) look back from the echo's own time (Meta's timestamp, the
   event's `occurred_at`), not from when the intake processes it — so a webhook backlog no longer
   turns our own late echo into an "owner typed it in the Instagram app" message.

## Why

Problem (bug fix process step 1). Fake-Instagram test round on the test copy (meepzo-be on 3100,
database `meepzo_ti`), 4 Dec 22:52 UTC (5 Dec IST): the fake froze ~16 s; meepzo-be's sends timed
out after 10 s (`outbound-defaults.ts:56`) → rows `unknown`; the fake delivered some of them.

- **B1** (TB-25, run 97026, contact 189587 / IG 7311005000111480, row 221420, message 1 of 1):
  `unknown` 22:52:22.99 (run → `waiting`/`any`, `last_message_number` empty); its echo
  (event 296577, Meta time 22:52:26.696) proved it `sent` at 22:52:29.939
  (`reportProvedSent` → `recordMessageResult`), but `applyResult`
  (`automation-run.service.ts:2860-2865`) returns unless the run is `running`. The run still sits
  `waiting`/`any` with `messages_status` `unknown` in its comment log.
- **B2** (TB-25, run 97032, contact 189593 / IG 7311005000111484, row 184029, the opening message):
  the slow-lane private reply's call (attempt 209199, 22:52:15.335) timed out → `unknown`, run
  `waiting`/`any` at 22:52:25.640. The fake had delivered it (echo IVV, Meta time 22:52:26.72).
  Her tap on its button (postback IVW, Meta time 22:52:26.58, processed 22:52:28.150) carried
  `igm_h5ro2ahxngdgm5985hqw7`: `markTappedMessageSent` moved the row `unknown` → `sent` (its
  conversation copy 333564 at 22:52:28.150 proves it — so the row WAS `unknown`; it was not in a
  "timed out but not yet unknown" state), and did not tell the run (by design: "the tap is the
  engine's own input"). The engine then took the tap: `tapOurButton` (`automation-run.service.ts:1763`)
  → run `waiting_for` `any` → `sendPendingStepAgain` → the hello saved again → the `sent` row
  reopened (`reopenAsWaiting` takes `sent` or `unknown`, `asks` 1, fast lane) → sent AGAIN at
  22:52:30.651 (IVX). She got the opening DM twice.
- **B3** (TB-29, rows 221419 / 221422, runs 110286 / 110287): both `unknown` at 22:52:22 / 22:52:24;
  their echoes (events 296575 / 296580, Meta time 22:52:26.68 / 22:52:26.708, received
  22:52:26.69 / 22:52:26.98) were processed at 23:15:26 (a 23-minute intake backlog).
  `matchEchoedMessage` (fence off on the test copy: the attempts carry no `call_started_at` /
  fingerprint) looks for rows with `updated_at >= now() - 10 min`
  (`instagram-outgoing-message.service.ts:888`) — the processing time — so it found none and the
  intake stored both echoes as `instagram_app` messages (the owner typed them) and started her
  6-hour quiet time. The rows stay `unknown`, the runs `waiting`/`any`. The fence-on path has the
  same shape (`Date.now() - INSTAGRAM_ECHO_HOLD_MINUTES`, line 959).

## Affected screens, entities and routes

- Screens: none
- Entities: `app.automation_runs`, `app.automation_comment_logs`, `app.instagram_outgoing_messages`
  (values only — no schema change, no migration)
- Routes: none

## Rules

- Only a `sent` result moves a run out of its `any` wait, and only for the step the run waits at
  (`isPendingStep`: the hello at `comment_reply`, the follow at `follow_check`, the email / phone
  ask, list message `last_message_number + 1`). A late `failed` / `skipped` / `unknown`, or a
  result for another step, still does nothing.
- A run already moved on by her next message (D17's re-ask: the row is `waiting` again) is not
  touched: the late proof finds no `unknown` row and reports nothing.
- Her tap tells the run before the engine takes the same tap, in the same unit and lock order
  (contact → automation → run); the tap then answers the sent message as usual (the hello's tap,
  the follow tap). A tap on a button of an earlier message (not the `unknown` one) is unchanged:
  D17 — her next tap may send the pending step once more.
- The echo window's end is the echo's own time (`occurred_at`), never later than now; a caller
  that gives no time keeps "now".

## Acceptance criteria

- [ ] B1: a run whose last list message came back `unknown` (waiting `any`) gets that message's
      late `sent` → `completed`, `last_message_number` 1, `messages_status` `sent`. A late `sent`
      for another step, or a late `failed`, leaves it waiting `any`. Red today, green with the fix.
- [ ] B2: an automation DM proved `sent` by her tap tells its run (`sent`, once); a hello left
      `unknown`, proved by the tap and then tapped, is never saved again — the run goes on to
      message 1. Red today, green with the fix.
- [ ] B3: with the fence off and on, an echo processed 23 minutes late whose own time is within
      the window of its `unknown` message confirms it `sent` (not `none`); an echo whose own time
      is outside the window still finds nothing. The intake passes the event's `occurred_at`.
      Red today, green with the fix.
- [ ] lint, typecheck, the one-options-object rule, and the instagram-sending / outgoing-message /
      automation-run / webhook unit, unit-db and integration suites pass.

## Out of scope

The outbound timeout (10 s); a public reply / hide after a first DM that was `unknown` and proved
late (`direct_message_sent_at` is set by the `unknown` result — a separate finding); a tap while the
row is still `sending` (the early-tap rules P263 / P264 cover the hello and the follow); the held-echo
duty's window; any migration, route or screen.

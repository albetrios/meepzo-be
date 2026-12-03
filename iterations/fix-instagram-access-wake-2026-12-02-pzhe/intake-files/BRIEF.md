# Brief — Wake the account's waiting fast DMs when "Allow access to messages" comes back on

## What changes

When the owner's message-access check (route 154, `POST` check of "Allow access to messages") answers
`on` and that ends an `access_off` stop, the account's waiting fast-lane DMs that are due now get their
fast ticket back at once (a delayed ticket promoted, a lost one added under the same id), as the slow,
reply and broadcast lanes already do. Today they wait for the repair's late-fast-messages duty (WC-13,
every minute): measured 64 s against 2.6 s for the slow lane (re-test 2026-11-30, Test 12, Pass B).

Fix (Option A, chosen): generalize `InstagramSendLaneService.wakeContactHeldMessages` so its contact is
optional — account-wide when absent, due-now rows only, at most `FAST_LANE_SETTINGS.contactHeldWakeMax`
(20) — and call it from `InstagramAccountMessageAccessService.applyStop` on `on` (when a stop was freed)
instead of the plain `wakeLaneTurns`.

## Why

Bug F3 (Instagram automation re-test bugs, 2026-11-30): after a customer-facing pause in message
access, an automation's fast DM (the reply a customer is waiting for) goes out a minute late. Cause:
`applyStop('on')` → `wakeLaneTurns`, which wakes `INSTAGRAM_SLOW_QUEUE_LANES` only (slow, reply,
broadcast); a fast ticket that met the `access_off` stop was dropped (`claimFastTest` → `drop`,
"its end wakes it"), and nothing on that end re-tickets it.

## Affected screens, entities and routes

- Screens: none
- Entities: instagram outgoing message (read only), instagram send lane (unchanged writes)
- Routes: route 154 (message-access check) — behaviour after the answer only; contract unchanged

## Rules

- Only an `on` answer that freed at least one lane wakes anything (a repeat `on` wakes nothing — IA3).
- Account-wide wake: fast messages of this account, `status = waiting`, `not_before` null or ≤ now,
  oldest first, at most 20; the rest stay with the minute repair.
- A paused, suspended or plan-stopped account still sends nothing (every ticket re-reads the account).
- Never throws: wake errors are logged (`app.instagram_send.held_wake_failed`) and swallowed; the
  repair stays the safety net. A duplicate ticket sends nothing twice (the claim takes a `waiting` row once).
- The released-conversation contact wake (SN7) behaves exactly as today.
- No schema, migration, route, env flag or locale change.

## Acceptance criteria

- [ ] Route 154 answering `on` after an `access_off` stop promotes / adds the fast ticket of every
      due waiting fast message of the account (up to 20), and still wakes the slow, reply and broadcast lanes.
- [ ] A repeat `on` that ends no stop adds no fast ticket.
- [ ] A fast message dated later (`not_before` > now) is not ticketed by the access wake.
- [ ] The contact wake (conversation release) still tickets only that contact's fast messages.
- [ ] Step 8 automated re-test: on the running stack, route 154 replay with Meta stubbed to `on` →
      the waiting fast DM leaves in seconds (database shows it `sent`), not after the minute repair.
- [ ] Test selection rule (bug fix process v4): every test run is offered as a numbered table and only
      the user's picks run; picks and skips recorded in AS-BUILT.md and plans/test-report.md.
- [ ] No re-test on the real Instagram account is required (process v4 step 8).

## Out of scope

- F1, F2, F4, F5 and the other re-test notes.
- The plan-change wake (`instagram-plan-change.processor.ts`) and `wakeLaneTurns` itself.
- The repair duty's interval.
- The send core's own access-test pass (it already wakes parked fast messages under `FAIR_SENDING_ENABLED`).

# Brief — the flood count stops at the event being judged, flag on or off

## What changes

No screen changes. Webhook intake only: the inbound flood rule ("more than 20 of her message
events in the last minute are skipped `flood`") counts only her events saved **up to and including
the one being judged** — always, not only with `SCALED_SWEEPS_ENABLED` on — and events saved in the
same instant (one webhook delivery's batch) are ordered by their id. Her first 20 events of a minute
are never `flood`; the 21st and later are.

## Why

Problem (bug fix process step 1). Fake test TS-35 (fake-Instagram copy, meepzo-be on 3100,
database `meepzo_ti`, at `b862732a`) failed "The first 20 are not flood": 26 DMs from one person
in 1.3 s; events 1–3 processed, events 4–26 all skipped `flood`.

Cause (step 2, re-read at `32ccc28d`):

- The rule: `instagram-webhook.constants.ts:65-68` `INSTAGRAM_INBOUND_FLOOD_PER_MINUTE = 20`; the
  intake skips an event when her count is `> 20` (`instagram-webhook-intake.processor.ts:572-584`).
- The count's window has an end (`before: event.created_at + 1 ms`) only when
  `env.SCALED_SWEEPS_ENABLED` is on (`instagram-webhook-intake.processor.ts:578`); the flag
  defaults off (`env-schema.ts:380-381`) and the local `.env.local` does not set it. With no end,
  `countContactMessageEventsSince` (`instagram-webhook-event.repository.ts:590-621`) counts every
  event of hers saved since a minute before — including the ones saved **after** the event being
  judged. The receiver saves faster than intake works, so when event 4 was judged all 26 were
  saved: count 26 > 20 → `flood`, and so on for every later one.
- The test harness turns the flag on (`src/tests/setup.ts:63`), so the existing tests never saw
  the flag-off path.
- With the flag on, `+ 1 ms` still counts events saved in the same millisecond after this one —
  one webhook delivery saves its whole batch in one insert with one `created_at`
  (`instagram-webhook-event.repository.ts:397`, `defaultNow()`), so a batch of 26 would all count
  26.

## Affected screens, entities and routes

- Screens: none (route 62 shows fewer `flood` skips)
- Entities: `app.instagram_webhook_events` (read only — no schema change, no migration, the
  flood index `idx_instagram_webhook_events_flood` still serves the read)
- Routes: none

## Rules

- Her count for an event = her message-group events (echoes and message changes aside, as today)
  saved in the minute before it, up to and including it: saved before its millisecond ends, and
  with an id no greater than its own.
- Flag on or off — one rule; `SCALED_SWEEPS_ENABLED` no longer changes the flood count.
- `> 20` → `flood`, as today.

## Acceptance criteria

- [ ] Flag off: 26 of her DMs saved one after another before the intake runs — events 1–20
      processed, 21–26 skipped `flood`. Red on today's code (all 26 `flood`), green with the fix.
- [ ] Flag on: 26 of her DMs saved in one instant (one delivery's batch, same `created_at`) — the
      same split. Red on today's code (all 26 `flood`), green with the fix.
- [ ] The existing flood case (AC-16.17: 21 earlier events → the next is `flood`) and WH1's late
      event stay green.
- [ ] The nearby instagram-webhook tests stay green; lint and typecheck pass.

## Out of scope

- The flood limit's value, the other `SCALED_SWEEPS_ENABLED` behaviours, comments and Live
  comments (never counted), schema, migrations, the receiver, the frontend.

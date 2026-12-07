# Brief — a broadcast is not marked done while its follow-up messages are queued (B-09)

## What changes

A broadcast with more than one message stays `sending` (or `waiting_for_chats`) until every
broadcast message of it is settled — not only until every recipient's message 1 is settled. The
end duty marks it `done` and sends the "broadcast done" notice only when no recipient is `waiting`
**and** no broadcast message (`app.instagram_outgoing_messages`, `broadcast_id` set) is `waiting`
or `sending`. A message result that arrives for a broadcast that is no longer active (`done`,
`cancelled`) or is deleted saves no next message.

No screen changes: the owner simply sees `sending` for longer, can cancel during the follow-up wait,
and the "done" notice arrives once the last follow-up is settled.

## Why

Bug B-09. `listToEnd`'s `nobodyWaits` and `markDone`'s guard read only
`broadcast_recipients.status = 'waiting'`. A recipient leaves `waiting` when message 1 settles, while
messages 2 and 3 sit as `waiting` outgoing messages, delayed by `wait_minutes`. With 3 messages and a
60-minute wait before message 2, the broadcast becomes `done` and the notice is sent while messages 2
and 3 are queued. Then:

- the broadcast lane's re-check (`instagram-broadcast-lane.service.ts`, `endingOf`) cancels every
  queued follow-up as `broadcast_cancelled` — nobody cancelled, the follow-ups are lost;
- a message 2 already claimed (`sending`) sends, and `recordMessageResult` (guarded only on
  `cancelled`) saves message 3, which the lane then cancels;
- the owner cannot cancel (409 `transition_not_allowed` — `done` is not cancellable), and a delete
  does not stop a late result saving the next message (`findBroadcast` reads deleted broadcasts).

For: every organization that sends a multi-message broadcast with a wait between messages.

## Affected screens, entities and routes

- Screens: none
- Entities: broadcast (`app.broadcasts` — when it becomes `done`), broadcast recipient (message
  results), Instagram outgoing message (read only)
- Routes: none changed; route 76 (cancel) and route 74 (delete) behave correctly again during the
  follow-up wait because the status stays active

## Rules

- "Nobody waits" = no `broadcast_recipients` row `waiting` AND no `instagram_outgoing_messages` row
  of the broadcast in `waiting` or `sending`. One shared SQL condition, used by both `listToEnd`
  (`sending` and `waiting_for_chats` arms) and `markDone` (the guarded update), so the two never
  disagree.
- `unknown` messages do **not** hold the broadcast open (they can stay unknown indefinitely).
- `recordMessageResult` saves message N + 1 only while the broadcast is active (`scheduled`,
  `sending`, `waiting_for_chats`) and not deleted. Message 1's settle and the numbers still apply to
  every broadcast (a result is still counted).
- The cancelled arm of `listToEnd` is unchanged.
- Reads use the existing index `idx_instagram_outgoing_messages_broadcast (organization_id,
  broadcast_id, status)`; no migration.
- The `markDone` row lock (BC2) stays.

## Acceptance criteria

- [ ] A `sending` broadcast whose audience is built, with no recipient `waiting` but a message 2
      `waiting` (not_before in the future), is not listed by `listToEnd` and `markDone` returns `null`.
- [ ] The same with a message 2 in `sending`.
- [ ] Once every broadcast message is settled (`sent`, `skipped`, `failed`, `cancelled`, `expired`,
      `unknown`), `listToEnd` lists it and `markDone` moves it to `done`; the notice is sent once.
- [ ] The `waiting_for_chats` arm behaves the same past `ends_at`.
- [ ] `recordMessageResult` with `sent` for message N of a `done`, `cancelled` or deleted broadcast
      saves no message N + 1; message 1's settle and numbers still apply.
- [ ] A bug test reproduces B-09 (fails before, passes after).
- [ ] Step 8 replay on the running stack: a 2-message broadcast with `wait_minutes` on message 2 —
      after message 1's result and an end-duty run, the broadcast is `sending` and message 2 is
      `waiting`; after message 2 settles and an end-duty run, the broadcast is `done`.

## Out of scope

- The broadcast lane's re-check, the 24-hour gap, the recipient status rule (status = message 1's).
- A channel-neutral port for "pending messages" (option C, rejected).
- Frontend changes; route or schema changes; `unknown` message resolution.

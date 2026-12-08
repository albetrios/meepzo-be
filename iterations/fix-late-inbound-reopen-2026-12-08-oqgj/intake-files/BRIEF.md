# Brief — a late, older inbound message no longer reopens the conversation as waiting_on_us

## What changes

No screen changes. One backend fix in the inbox intake's write of an inbound message
(`InstagramConversationMessageService.recordInboundMessage`):

1. **Only the newest message moves the state.** An inbound (contact) message moves its
   conversation to `waiting_on_us` and clears `snoozed_until` only when it is the conversation's
   newest message — its `sent_at` is not before the conversation's `last_message_at` (equal counts
   as newest, the same guard `newestMessageChange` already uses for the newest-message fields).
2. **A late, older message is still recorded.** It is stored in the thread at its own time, adds
   1 to `unread_count` (nobody on the team has read it), counts as a reply received and as an
   automation reply, and sends the new-message notice — all as today. Only `state` and
   `snoozed_until` stay as they are.

## Why

Problem (bug fix process step 1).

The contact sends message M at 10:00. Its webhook arrives late (Meta delivers it late, or the
stuck-event pick-up processes it again later). Meanwhile at 10:05 a team member replies, so the
conversation is `waiting_on_contact` (or the team closes or snoozes it). When M is processed, the
conversation flips back to `waiting_on_us`, its snooze is cleared, and the inbox counts it as
waiting on the team — although the team already answered after M.

Cause (step 2, read at `6959628`):

- `instagram-conversation-message.service.ts:817-822` (`recordInboundMessage`) — every non-reaction
  inbound message writes `state: 'waiting_on_us'` and `snoozed_until: null`, whatever its time.
- `instagram-conversation-message.service.ts:1844` (`newestMessageChange`) — the newest-message
  fields beside it are already skipped when `sentAt < conversation.last_message_at`; the state and
  the snooze have no such guard.
- `instagram-webhook-intake.processor.ts:1253` — `sentAt` is the event's own time
  (`prepared.occurredAt`), so a late delivery carries its old time.

Proof: no live-account log was attached. The reproducing test (red before the fix) is written in
the kickoff's first row; the final proof is the step 8 automated re-test plus a webhook replay
through the running stack.

Options (step 2) and pick (step 3): **A** — move state/snooze only for the newest message (chosen:
one rule, reuses the existing guard, no migration); B — a new `state_changed_at` column (migration,
every state writer must stamp it); C — compare with `last_team_message_at` only (misses closes and
Instagram-app replies).

## Affected screens, entities and routes

- Screens: none.
- Entities: none — no schema change, no migration. `app.instagram_conversations` is written
  differently (state / snooze kept for a late message).
- Routes: none changed. Route 61's events reach it through the webhook intake worker; the inbox
  list and counts (routes 155–157) read the corrected state. Workers: the webhook intake worker's
  inbound-message write.

## Rules

- Newest = `sent_at >= last_message_at` of the locked conversation row (same transaction, row
  locked by `lockOrCreateForContact`).
- A conversation created by this message is always newest → `waiting_on_us`, as today.
- A reaction moves nothing, as today.
- A late message never changes `state` or `snoozed_until`; it still adds 1 unread.
- The once-per-Meta-id rule is unchanged (a repeat stores nothing).

## Acceptance criteria

- [ ] An inbound message older than the conversation's newest message (a team reply after it)
      leaves the state `waiting_on_contact`, is stored in the thread, and adds 1 unread.
- [ ] An older inbound message leaves a `closed` conversation closed.
- [ ] An older inbound message keeps a snoozed conversation's `snoozed_until`.
- [ ] A newer (or same-time) inbound message still moves the conversation to `waiting_on_us`,
      clears the snooze and adds 1 unread.
- [ ] A first message still creates the conversation as `waiting_on_us`.
- [ ] Step 8: a replayed late webhook event through the running API + worker leaves the database
      at the expected state (`waiting_on_contact`, unread + 1, the message stored).

## Out of scope

- A manual state change made without a message (no `state_changed_at` column — option B).
- The unread count, reply / day counts and the new-message notice for a late message (kept).
- Echoes from the Instagram app (`recordInstagramAppMessage`) and team replies.
- No re-test on the real Instagram account (process v4).

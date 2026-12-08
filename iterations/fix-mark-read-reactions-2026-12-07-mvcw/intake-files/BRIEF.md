# Brief — Mark-read up to a message counts reactions as unread

## What changes

Route 162 (`POST /api/v1/app/social/instagram/conversations/{instagram_conversation_id}/read`) with `up_to_message_id`
recounts the conversation's `unread_count` from the contact's messages sent after that message. Today the recount
counts every contact message, reactions included, while the intake (`recordInboundMessage`) never counts a reaction
as unread. After the fix the recount follows the intake's rule: a reaction never counts. The rule "which message
kinds do not count as unread" lives in one shared constant that both the intake and the recount read.

## Why

The inbox badge must mean the same thing however it was set. Example: after message M the contact sends 1 text and
2 reactions. The intake shows unread 1; marking read up to M answers `unread_count` 3 — the badge goes up after a
read. A team member sees a conversation unread that only holds reactions.

Proof (code, 2026-12-07):

- Intake — `instagram-conversation-message.service.ts` `recordInboundMessage`: `isReaction` → no `unread_count + 1`
  (TSDoc: "a reaction … neither counts as unread nor moves the state").
- Recount — `instagram-conversation.repository.ts` `countContactMessagesAfter`: filters `sender_type = 'contact'`,
  `sent_at > upTo`, not unsent; no filter on `kind`.
- Test gap — `instagram-conversation.integration.test.ts` "marks read — all, or up to a message" uses text messages
  only; the factory `insertInstagramConversationMessage` always writes `kind: 'text'`.

Chosen fix (bug fix process steps 2–3): option B — the `kind <> 'reaction'` filter in the recount, through one shared
constant also used by the intake. Option A (the filter alone) leaves the rule in two places; option C (a stored
`counts_as_unread` column) needs a migration and a backfill on a month-split table.

## Affected screens, entities and routes

- Screens: none (the inbox badge shows the corrected number; no screen change)
- Entities: `instagram_conversations.unread_count` (value only), `instagram_conversation_messages.kind` (read only)
- Routes: route 162 `POST /api/v1/app/social/instagram/conversations/{instagram_conversation_id}/read` (behaviour only — path,
  body, answer shape and statuses unchanged)

## Rules

- A message whose kind is in the shared list (today only `reaction`) never counts as unread — at the intake and at the
  route 162 recount.
- Every other contact message kind counts as today (`text`, `image`, `video`, `audio`, `file`, `story_reply`,
  `story_mention`, `shared_post`, `button_tap`, `referral`).
- Unsent messages still never count; team and automation messages still never count.
- Mark-read without `up_to_message_id` still sets 0. `up_to_message_id` of another conversation still answers `404`
  `instagram_conversation_message_not_found`. A reaction can itself be the `up_to_message_id` (its `sent_at` is the cut).

## Acceptance criteria

- [ ] After M the contact sends 1 text and 2 reactions → route 162 with `up_to_message_id` M answers `unread_count` 1.
- [ ] After M the contact sends only reactions → route 162 with `up_to_message_id` M answers `unread_count` 0.
- [ ] After M the contact sends 2 texts → `unread_count` 2 (unchanged behaviour); mark-read without a body → 0; another
  conversation's message → 404 (unchanged).
- [ ] The intake and the recount read the same constant; an inbound reaction still adds nothing to `unread_count`.
- [ ] Webhook replay (step 8): an inbound text, then a reaction, through the running API and worker → `unread_count` 1;
  route 162 up to a message before both → `unread_count` 1 (database value checked).

## Out of scope

Migrations and schema; the stored `kind` values; the inbox counts query (route 156 reads `unread_count > 0`, already
right once the stored number is right); repairing `unread_count` values already written wrong (the next read fixes
each one); the frontend.

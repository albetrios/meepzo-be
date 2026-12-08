# Brief — Step 8 replay of the mark-read reactions fix

## What changes

Nothing in the product. One end-to-end test is added: the final proof (bug fix process v4, step 8) of
`fix-mark-read-reactions-2026-12-07-mvcw` (frozen 2026-12-07). Three messaging events from one contact are delivered
signed to the Instagram webhook receiver (route 61), as Meta delivers them, and taken in by the real intake over the
app's own services: a text M, then a text T, then her reaction to T. Then a team member marks the conversation read
up to M (route 162, `POST /api/v1/app/social/instagram/conversations/{instagram_conversation_id}/read`), and the
stored `unread_count` is read from the database.

## Why

The frozen fix proved itself with tests that insert messages straight into the database. Step 8 proves the same on
the path a real event takes: signature check, event store, intake, the conversation write, then the route. The running
stack's Meta signing secret is off-limits to the agent (a guardrail), and the frozen iteration cannot be reopened, so
the replay lives in this follow-up iteration — as the earlier `fix-broadcast-quick-reply-replay-2026-12-02-mpds` did.

## Affected screens, entities and routes

- Screens: none
- Entities: `instagram_conversations.unread_count`, `instagram_conversation_messages` (read only)
- Routes: route 61 (the webhook delivery), route 162 (mark read) — used, not changed

## Rules

- No product code changes; the frozen iteration is not edited.
- Meta is reached only through nock (the profile read); nothing leaves the machine.
- The reaction is Meta's `messaging[]` item with `reaction: { mid, action: 'react', reaction, emoji }`.

## Acceptance criteria

- [ ] After the three events, the intake has stored 2 texts and 1 reaction, and `unread_count` is 2 (the reaction adds nothing).
- [ ] Route 162 up to M answers `unread_count` 1, and the database holds 1 (T only — the reaction never counts).
- [ ] The test fails on the code before the fix (route 162 answered 2) — shown by reverting only the recount's filter in the working tree for one run, then restoring it.

## Out of scope

Any product change; the running-stack replay with the real signing secret; the other picked tests of the frozen
iteration.

# Brief — A tap on a broadcast's quick reply counts as a tap, not a reply

## What changes

- **F2 — broadcast taps count.** A broadcast message's quick replies carry our broadcast code
  `<brc_…>::<igm_…>`. Instagram delivers a quick-reply tap as a **message** (`message.quick_reply.payload`),
  not a postback. Intake now reads a message whose quick-reply payload is that code as a **tap on the
  broadcast's button**, exactly like a postback button tap: the broadcast's `taps` + 1, the tapped message
  goes `unknown` → `sent`, and the broadcast's "start automation" starts for her.
- The tap is **not** counted as a reply to the broadcast (`replies` unchanged by the tap).
- Works with automations on or off (the skipped-but-counted path, WH3: `automation_disabled`, `flood`,
  `account_disconnected`).

## Why

Re-test 2026-11-30, Test 13 (Pass A flags off, Pass A flags on, Pass B): every broadcast showed `taps: 0`
and the tap counted as `replies: 1`. The owner sees wrong numbers for every broadcast with quick replies.
Cause: only `readPostback` parses the broadcast code; `readMessage` keeps it as `quickReplyPayload`, and
`readTapBeforeEngine` returns `null` for any kind but `postback`.

## Affected screens, entities and routes

- Screens: none (the broadcast's numbers the existing screens read become right)
- Entities: broadcast (`taps`, `replies`), instagram outgoing message (status)
- Routes: none

## Rules

- Only a quick-reply payload that parses as `<brc_…>::<igm_…>` (`parseBroadcastButtonPayload`) becomes a tap.
  An automation's quick-reply payload, an email or phone quick reply, or plain text stays a message.
- A quick reply whose title is a stop word ("Stop") counts as a tap only, not an opt-out (user decision
  2026-12-01; she can still type "stop").
- The tap event skips the typed-message steps (keyword match, stop word, chat-opened), the same as a
  postback button tap today.
- The inbox still shows her quick-reply text (the inbox reads the raw event, unchanged).
- A broadcast that is gone or another organization's: no tap counted (existing `findBroadcastTap` rule).

## Acceptance criteria

- [ ] A `message` event with `quick_reply.payload = <brc_…>::<igm_…>` dispatches as a `postback` carrying
      `broadcastPublicId` and `messagePublicId`.
- [ ] A `message` with an automation payload, an email/phone payload or no quick reply still dispatches as `message`.
- [ ] Intake of that quick-reply tap: the broadcast's `taps` = 1, `replies` = 0, the message status `sent`.
- [ ] Same with automations off (event skipped `automation_disabled`): `taps` = 1.
- [ ] A broadcast with a start automation: the quick-reply tap starts it (`broadcast_tap` run).
- [ ] Re-test on the real account: Test 13 (Pass A off, Pass A on, Pass B) shows `taps 1, replies 0` per tap.

## Out of scope

- F1, F3, F4, F5 and the "Not bugs" list from the re-test.
- How broadcasts are composed and sent (quick replies stay quick replies).
- Database schema, routes, workers' wiring: no change.

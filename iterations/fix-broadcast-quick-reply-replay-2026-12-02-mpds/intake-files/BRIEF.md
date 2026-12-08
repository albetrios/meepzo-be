# Brief — A broadcast quick-reply tap, replayed end to end through the stack, gives taps 1 and replies 0

## What changes

- **One new e2e test** (no product code change): a broadcast sent to a contact with quick replies; Meta's
  quick-reply tap (`message.quick_reply.payload = <brc_…>::<igm_…>`) delivered **signed** to the Instagram webhook
  receiver; the real intake processes it with the real services — no mocked service.
- It proves, on the stored rows: the broadcast's `taps` = 1 and `replies` = 0; the tapped message `sent`; the
  team inbox holds her "Yes please"; and the same tap with automations off is counted too (event skipped
  `automation_disabled`, `taps` = 1).
- This is step 8 of the bug-fix process (v4) for F2 — the automated re-test that replaces the real-account re-test
  (`fix-broadcast-quick-reply-taps-2026-12-01-ucob`, decision Q-D11, acceptance AC-6).

## Why

F2's own tests replace the broadcast services with recorders; nothing yet proves the whole path — receiver,
signature, stored event, intake, broadcast numbers in the database — on one tap. Process v4 makes this automated
replay the re-test, so it must exist and stay in CI.

## Affected screens, entities and routes

- Screens: none
- Entities: broadcast (`taps`, `replies`), broadcast recipient, instagram outgoing message (status), instagram
  webhook event, instagram conversation message (read only)
- Routes: `POST /api/v1/app/social/channel-connections/meta/webhooks/instagram` (route 61) — exercised, not changed

## Rules

- Test only: no change under `src/` outside `__tests__/`.
- Sign with the test harness's own app secret (`getEnv().META_APP_SECRET`); never a real key.
- Build the broadcast, recipient and message rows through existing services or test factories; a direct insert only
  where no service exists, and only with the operator test connection.
- The test follows the repository's e2e conventions (`createTestApp`, `processInstagramEvents`, the e2e folder).

## Acceptance criteria

- [ ] A signed quick-reply webhook carrying a broadcast's `<brc_…>::<igm_…>` → the receiver answers 200 and stores
      one `message` event.
- [ ] After intake: the broadcast's `taps` = 1 and `replies` = 0 in the database; the tapped message `sent`.
- [ ] Her "Yes please" is in the team inbox.
- [ ] With automations off: the event is skipped `automation_disabled` and the broadcast's `taps` = 1, `replies` = 0.
- [ ] Every test run is picked by the user before it runs (the F2 rule Q-D5, carried over).

## Out of scope

- Any product code change (F2's fix is frozen and pushed).
- A live replay against the running dev stack (needs the real app secret and database login — the agent may not
  read them).
- F1, F3, F4, F5.

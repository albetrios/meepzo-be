# Brief — a broadcast whose conditions name a missing or deleted automation never resolves it to id 0

## What changes

No screen changes. A backend fix in the broadcast send and its audience (bug B-08), three parts:

1. **A — re-check at audience time.** The audience build (each piece of a `sending` broadcast) and
   the "when chat opens" match each check that every automation public id in the broadcast's copied
   conditions resolved to an automation of the account. If one did not, the broadcast is stopped —
   `cancelled` with the reason `automation_gone` — the owner is told in the app and by email, and
   nothing more is built or sent (the end duty settles what already waits, as for every cancel).
2. **B — refuse deleted automations at Send.** Send's completeness check treats an automation that
   is soft-deleted the same as a missing one: `422 broadcast_incomplete` with an `errors[]` item on
   `conditions`.
3. **C — no silent fallback.** The segment query's id lookup throws when a public id is not in the
   resolved map, instead of answering `0`, so no path can ever query automation `0`.

## Why

Bug B-08 (bug fix process step 1). Proof, read on `feat/instagram-automation` on 2026-12-07:

- `broadcast-segment/broadcast-segment.repository.ts:129-131` — `automationIdOf` answers
  `automationIds.get(publicId) ?? 0`.
- `{field: 'automation', state: 'never'}` becomes `NOT EXISTS (run of automation 0)`, true for every
  contact: "never ran X" turns into "everyone". `started`, `finished`, `in_progress`,
  `tapped_hello`, `got_message` and `came_in` match nobody — silently.
- `broadcast-recipient/broadcast-recipient.service.ts:243-257` (`buildAudiencePiece`) and
  `:392-406` (`handleChatOpened`) call `findAccountAutomationIds` and never check that every id
  resolved — unlike every other caller (`broadcast-segment.service.ts:587`, `:697`,
  `broadcast.service.ts:538`).
- `broadcast.service.ts:737-785` (`requireCompleteDraft`) checks messages, files and audience,
  never the automations; `assertConditionAutomationsOwned` (`:853`) runs at draft save only, and
  `findAccountAutomationIds` includes soft-deleted automations by design.
- The matched-count job (`broadcast.service.ts:538`) answers `null` for a missing id, so the screen
  shows no count while the send goes to everyone.

An automation is removed for good 180 days after its deletion
(`AUTOMATION_TOMBSTONE_RETENTION_DAYS`); a scheduled send waits up to 30 days, a when-chat-opens
send up to 7 days, and a stalled audience build resumes later — a purge in between hits the bug.

## Affected screens, entities and routes

- Screens: none (the broadcast already shows `cancelled` and its reason; a new reason value)
- Entities: broadcast (the cancel reason gains `automation_gone`); notification (a new type)
- Routes: route 75 (Send — a new `errors[]` item on `conditions`); routes 70/72 answer the new
  cancel reason value

## Rules

- A stopped broadcast is `cancelled` · `automation_gone` (the existing system-cancel pattern, like
  `plan_feature_off` and `organization_off`); no new status.
- The cancel moves the broadcast only from an active status; the notice is sent once per broadcast
  (keyed by the broadcast), in the same unit of work as the cancel.
- The notice reaches the people who edit automations, in the app and by email (their own
  notification choices still apply).
- Send refuses a soft-deleted automation; a draft keeps whatever conditions it has until Send.

## Acceptance criteria

- [ ] A scheduled broadcast whose automation is purged before it starts ends `cancelled` ·
      `automation_gone` with 0 recipients and no message, and the owner gets one notice.
- [ ] The same for the when-chat-opens match: the contact is not added, the broadcast is cancelled.
- [ ] Send with a soft-deleted automation in the conditions answers `422 broadcast_incomplete`
      naming `conditions`; the broadcast stays a draft.
- [ ] `automationIdOf` throws on a public id missing from the map.
- [ ] Existing broadcast and segment tests stay green.

## Out of scope

The frontend; the automation purge itself; the segment routes (77–82), which already refuse an
unresolved id; the matched-count job's `null` (the broadcast it counts is cancelled by A instead).

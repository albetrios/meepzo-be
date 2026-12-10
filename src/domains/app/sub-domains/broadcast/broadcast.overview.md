`src/domains/app/sub-domains/broadcast/`

# Broadcast

Parent: [App](../../app.overview.md)

## Purpose

Sending 1 to 3 messages to the contacts of one channel account who match an audience — shared by
every channel (P48; Instagram the only one now) — and the audiences themselves (routes-final § 7 of
the DM-sending iteration, routes 70–82). Built one ROUTE row at a time: the saved segments and the
audience count (7.B, routes 77–82) landed with ROUTE row R21; the broadcast at this folder's root
(7.A, `app.broadcasts`, routes 70–76, the send) with R22 — its start and end duties are R47's; the
recipients (7.C, `app.broadcast_recipients`, no routes) with R23. Sending itself is sub-domain 6's
broadcast lane (R45).

## Layout

- `broadcast-segment/` — saved audiences of one account (`app.segments`), the audience count and
  the one condition language every contact filter reads (`broadcast-segment-condition.*`,
  feat-audience R1) — [Broadcast segment](broadcast-segment/broadcast-segment.overview.md)
- the folder root — the broadcast itself: `broadcast.schema.ts` (`app.broadcasts`, prefix `brc_`),
  `broadcast.repository.ts` (the list, the reads, each status move as one guarded `UPDATE`, the
  segment delete's draft step), `broadcast.service.ts` (`BroadcastService` — draft, edit, send,
  cancel, delete), `broadcast-automation-check.service.ts` (`resolveBroadcastAutomationsOrCancel`
  — the conditions' automations, or the `automation_gone` cancel and its notice;
  `cancelBroadcastForInvalidAudience` — the `audience_invalid` cancel), DTOs (the automation's message schema and the segment condition tree reused),
  validator (each message's own automation checks), serializer, controller (the five audit
  actions), routes 70–76, `seed/`
- `broadcast-recipient/` — who a broadcast goes to and what happened (`app.broadcast_recipients`,
  no routes): the audience piece, each message's result through the port, the skips and her reply —
  [Broadcast recipient](broadcast-recipient/broadcast-recipient.overview.md)

## Key invariants

- One account each (BC5): a segment and a broadcast name their channel account at create and keep
  it; their conditions read only that account's contacts; a broadcast's segment and its button
  automation (`start_automation_id`, a live automation) are the account's.
- The automation codes gate every broadcast route (P20): `automation:read` · `create` · `update` ·
  `delete`; the six segment routes use `contact:read` / `contact:update` (feat-audience BS1).
- PRO through the plan's switches (BC3, BC19, P76, P83): segment create, edit and the audience count
  need the `segments` switch; broadcast create and send the `broadcasts` switch; reading, editing a
  draft, cancelling and deleting stay open. The read-only plan refuses the send only.
- The send copies the audience (BC10): a later segment edit never changes a sent broadcast; deleting
  a segment empties `segment_id` on the drafts that use it (BC17, the segment delete's step).
- Soft delete, then purge 90 days later (BC4, P9, P75 — the purge is ROUTE row R50); only a draft,
  done or cancelled broadcast may be deleted (`409 broadcast_active`).
- The messages' link: `app.instagram_outgoing_messages (organization_id, broadcast_id)` → `app.broadcasts`,
  `ON DELETE CASCADE` (SN17) — sub-domain 7 never writes a message itself; it hands them to the
  account's channel's `ChannelSendingPort` (BC18, R23 / R46).

## Lifecycle

The broadcast's status moves by actions only (BC9); anything else is `409 transition_not_allowed`.

```mermaid
stateDiagram-v2
  [*] --> draft: route 71
  draft --> sending: route 75 (now)
  draft --> scheduled: route 75 (scheduled)
  draft --> waiting_for_chats: route 75 (when_chat_opens)
  scheduled --> sending: start duty at scheduled_at (R47)
  sending --> done: end duty, every recipient settled (R47)
  waiting_for_chats --> done: end duty at ends_at (R47)
  draft --> cancelled: route 76
  scheduled --> cancelled: route 76 or plan_feature_off
  sending --> cancelled: route 76, organization_off (R12), automation_gone or audience_invalid
  waiting_for_chats --> cancelled: route 76, plan_feature_off or automation_gone
```

After route 75's commit the send queue (ROUTE row R46, `BroadcastSendQueuePort`, `app.tasks.ts`)
adds the `broadcast-audience` task for `now` (`bcaud-<brc_…>-1`; each piece chains the next and its
last sets `audience_built_at`, the end duty's mark) and the `segment-count` task for a waiting
broadcast's `matched`; a failed add is logged, the send stays committed. A cancelled broadcast's waiting recipients and messages are
settled by the end duty (R47).

An automation named in the conditions must still be there (fix-broadcast-missing-automation, B-08).
Route 75 refuses a draft whose conditions name a deleted automation (`422`, an `errors[]` item
`conditions` · `automation_deleted`). After the send, the one check
`resolveBroadcastAutomationsOrCancel` (`broadcast-automation-check.service.ts`) runs before the
audience piece, the "when her chat opens" match and the waiting broadcast's matched count. When an
automation was purged since the send, the broadcast becomes `cancelled` · `automation_gone`
(`cancelForAudienceProblem`, a guarded `UPDATE` from an active status). Nothing more is built or
matched, and the automation editors get one `broadcast.stopped` notice (`automation_problem` kind,
in-app and email, keyed `broadcast-stopped:<brc_…>`, sent in a savepoint so a failed notice is
logged and never undoes the cancel or the webhook intake around it). The notice carries the caller's
own scope — the job's, or the delete route's request scope when an automation delete ends runs whose
end hook reaches "when her chat opens" — never one the check mints (the principal-scope minting
policy). The segment SQL never reads a missing
automation as id `0`: `automationIdOf` throws.

A custom property named in the conditions takes the same path (feat-audience AU-D30). Its delete is
refused while a live segment or an unfinished broadcast names it (CP8), so only a race reaches a
gone one. Route 75 then refuses the send with an `errors[]` item `conditions` ·
`conditions_invalid`. After the send, `resolveBroadcastAutomationsOrCancel` cancels the broadcast
`cancelled` · `audience_invalid` and sends the same `broadcast.stopped` notice, whose copy
(`broadcastStoppedPropertyGone`) names a deleted custom property. A gone automation keeps
`automation_gone` when both are gone. The background segment count counts nothing.

The broadcast's copy of the conditions is re-read strictly before any SQL (feat-audience BS4, BCC2,
WC-1, WC-8): route 75 refuses a draft whose stored tree no longer reads (`422`, an `errors[]` item
`conditions` · `conditions_invalid`); the audience piece cancels a `sending` broadcast whose copy no
longer reads as `cancelled` · `audience_invalid` (`cancelBroadcastForInvalidAudience`, the same
guarded `UPDATE`, a warning and no notice — the owner sees the reason on the broadcast); the "when
her chat opens" match passes such a broadcast over with a warning (the end duty ends it at its end
time), and the waiting broadcast's matched count answers nothing for it.

`skip_in_automation` (feat-audience R4 — BC1–BC3, BR1–BR4; AU-D10–AU-D12; migration
`20261209104636_app_broadcasts_skip_in_automation.sql`) says whether people in an automation are
skipped. It is `true` for a new broadcast (the migration set every existing non-draft broadcast to
`false`), set on create and edit, and frozen at send — the edit's `409 broadcast_not_draft` guards it.
It acts only at the audience build of a `now` or `scheduled` broadcast: a matched contact who holds an
open run when her piece is built becomes a `skipped` · `in_automation` recipient with no message,
counted in `matched` and `skipped` (so the totals meet the count's `skipped_in_automation`). Someone
who starts a run after her row was made still gets the message — the sending lane is not changed
(BC6). A `when_chat_opens` broadcast ignores it: she always waits until her runs end. "Holds an open
run" has one definition, the contact folder's `contactHoldsOpenRunSql`
(`contact/contact-open-run.repository.ts`), read by the build, the hold, the count and the
`in_automation` condition.

With `RESUME_SWEEPS_ENABLED` (fix-dm-engine-hardening R12, BC1, BC2, BC5) the broadcast row is the
audience build's outbox: each piece commits `audience_cursor` / `audience_piece_at` with its
recipients and starts at the committed cursor (job ids `bcaud-<brc_…>-<cursor|start>`), and
`workers/broadcast-audience-resume.processor.ts` (`repair-broadcast-audience-resume`, WC-11) re-adds
the build of a `sending` broadcast with no `audience_built_at` whose last piece — or start — is
older than 2 minutes. A "chat opened" add holds the broadcast `FOR SHARE` and re-checks `ends_at`;
the end duty's `markDone` locks it `FOR UPDATE` first, so a broadcast never ends while someone is
being added. Both duties resolve the organization first: a suspended, archived or erasing
organization's active broadcasts become `cancelled` · `organization_off` and are settled as
cancelled ones.

With `RESUME_SWEEPS_ENABLED` off the resume duty still recovers a lost first piece
(fix-instagram-automation-test-run SN5, D8): a `sending` broadcast whose audience was never started
(no piece committed, no recipient) gets its first piece re-added from the start after the same 2
minutes. The cursor resume, the organization-first cancel and the bulk-action resume stay behind
the flag.

## Ports for later rows

- `BroadcastSendQueuePort` (R46) — the audience task (WC-40) and the matched count (WC-39).
- Built at R47: `workers/broadcast-start.processor.ts` (WC-28 — due `scheduled` → `sending` with `started_at`, then
  the audience task through `BroadcastSendQueuePort`; without the port nothing starts) and
  `workers/broadcast-end.processor.ts` (WC-29 — a cancelled broadcast's waiting recipients skipped and their waiting
  messages cancelled through the channel port, 500 a piece; a "when her chat opens" one past `ends_at`, or a sending
  one whose audience is built, `done` with the `broadcast.done` notice once nobody waits — no recipient waiting and
  no message of it waiting or sending, so follow-up messages 2–3 go first, B-09), both on `instagram-tasks`;
  `BroadcastRecipientService.handleChatOpened` (BC17 — intake's hook after her chat event, and, since R56, the run
  engine's `runEndedHook` in the commit that ends her run; the oldest matching broadcast only, none while one of hers
  waits). The `broadcast.done` note carries sent, skipped and replies (R56). The "audience built" mark is R46's
  `audience_built_at`; until that column is in, no `sending` broadcast is ended (P319).
- The broadcast lane (R45) sends what the recipients saved; the purge and the recipients' 90-day
  clean-up (R50).
- `BroadcastRecipientService` (R23) for later rows: `buildAudiencePiece` (the `broadcast-audience`
  task chains it, R46), `addChatOpenedRecipient` (intake's `handleChatOpened`, R47),
  `skipBroadcastWaitingRecipients` (the end duty's cancelled settle, R47), `recordContactReply`
  (intake's first reply, R38); `recordMessageResult` is wired to Instagram's result save.

`src/domains/app/sub-domains/broadcast/broadcast-recipient/`

# Broadcast recipient

Parent: [Broadcast](../broadcast.overview.md)

## Purpose

Who a broadcast goes to and what happened to her first message (`app.broadcast_recipients`;
routes-final § 7.C of the DM-sending iteration, ROUTE row R23) — a persistence module with no
routes: it is read only through the broadcast's numbers (`matched`, `sent`, `skipped`, `failed`,
`replies`), never listed. Shared by every channel: it hands each message to the account's channel's
`ChannelSendingPort` and takes the results back (BC18).

## Layout

- `broadcast-recipient.schema.ts` — `app.broadcast_recipients`: composite keys to the broadcast
  (CASCADE) and the contact (RESTRICT), the account copy, `status`, `reason`, `version_number`,
  `sent_at`, `replied_at`; the unique once-per-person key, the status, contact and age indexes; RLS
  with the sweep arm in `USING`
- `broadcast-recipient.repository.ts` — the audience piece's read (the audience expression the
  condition service builds — BC13 — plus "her chat is open now", feat-audience BRC1; each contact
  with `is_in_automation`, feat-audience BRC2), the inserts on conflict (`insertWaiting`,
  `insertSkipped`), `hasOpenRun` (the hold), each status move as one guarded `UPDATE`, and the parent
  broadcast's numbers moved in the same commit. "Holds an open run" is read through the contact
  folder's one definition, `contactHoldsOpenRunSql` (`contact/contact-open-run.repository.ts`, BR4)
- `broadcast-recipient.service.ts` — `BroadcastRecipientService`: the audience piece, the "when her
  chat opens" row, `recordMessageResult`, the skips (her erasure or pause, a cancel's piece) and her
  first reply; the piece and the "chat opens" row first re-read the broadcast's copy of the
  conditions strictly through the condition service (feat-audience BS4, BRC3) — the piece cancels a
  broadcast whose copy no longer reads (`audience_invalid`, WC-1), the "chat opens" row passes it
  over with a warning (WC-8) — then resolve the conditions' automations through
  `resolveBroadcastAutomationsOrCancel` — a purged one cancels the broadcast (`automation_gone`)
  and nothing is added (fix-broadcast-missing-automation)
- `broadcast-recipient-button-payload.util.ts` — `<brc_…>::<igm_…>`, the payload of a broadcast
  message's buttons and quick replies (§ 7.A.10): built by the channel's broadcast lane at send (R45),
  read by intake's tap (`taps` + 1, the "start automation X" run — R38). A quick-reply tap arrives as a
  message and is read as the same tap, never her reply (fix-broadcast-quick-reply-taps).
- `broadcast-recipient.types.ts`, `broadcast-recipient.constants.ts`
- `queues/broadcast-audience.job.schema.ts`, `workers/broadcast-audience.processor.ts` — the
  `broadcast-audience` task (WC-40, R46): one piece per job (`bcaud-<brc_…>-<piece>`), chained from the
  piece's last contact (by public id), the account's lane woken after a piece that made recipients;
  the last piece sets the broadcast's `audience_built_at` (the end duty's mark, 7.A.10). Wrapped as an
  Instagram database-heavy task by the app container (S19), so `broadcast/` imports no channel.

## Key invariants

- Once per person per broadcast (BC16): the unique
  `(organization_id, broadcast_id, contact_id, broadcast_started_at)` key; every insert is
  `ON CONFLICT DO NOTHING`, so a second audience build makes no second row. The table is split by the
  ISO week of its broadcast's start since fix-dm-engine-hardening R16 (BC3, AW4): `broadcast_started_at`
  is a copy of the broadcast's `started_at` (its `created_at` when never started), read once by
  `insertWaiting` in the insert's commit, so every recipient of a broadcast shares one part and the key
  stays unique. FORCE RLS on the partitioned parent; the parts carry no grant.
- A recipient never waits without a message (7.C.10): its first message is saved through the port in
  the same commit; a message the port refuses at once settles the recipient `skipped` with its reason.
- The `in_automation` skip (feat-audience R4 — BR1–BR4, AU-D10, AU-D11): when the broadcast's
  `skip_in_automation` is on, the audience piece of a `now` or `scheduled` broadcast makes a matched
  contact who holds an open run now a `skipped` · `in_automation` recipient (`insertSkipped`, the same
  once-per-person key) with no message; she counts in `matched` and `skipped`, so the totals meet the
  audience count's `skipped_in_automation`. The piece size, the cursor (its last contact of either
  kind), `isLastPiece` and the lane wake (`createdCount > skippedCount` — both count the skipped rows)
  are unchanged. A run she starts after her row was made does not stop her message (no send-time
  check — the lane is not changed). The "when her chat opens" hold (`hasOpenRun`) is a wait, the
  same whatever the flag.
- The status is her first message's result: `waiting` → `sent` (`sent_at`) · `skipped` · `failed`
  (with a reason) · `unknown`, and `unknown` → `sent` when its message is proved sent late
  (fix-instagram-automation-test-run SN4 — a second proof finds her `sent` and changes nothing); a
  `sent` message N saves message N + 1 while the broadcast is active (`scheduled`, `sending`,
  `waiting_for_chats`) and not deleted (B-09). Each move adds to the broadcast's numbers in its own commit.
- One version per person (feat-automation-messages M-D21, AS9): when some message has 2+ versions she
  draws one as she is made (`version_number`; 1 without the plan's `message_versions`), and every
  message sends it — version 1 where a message has fewer. A `no_reply` message skipped `replied` moves
  her on to the next message like `sent` (AS7).
- Only contacts whose chat is open now are made recipients by the audience piece; the sender checks
  again just before each message (AC-9.5, the broadcast lane — ROUTE row R45).
- No channel folder is imported under `broadcast/` (`broadcast-channel-seam.policy.unit.test.ts`).

## Lifecycle

```text
audience piece (R46's task) or her chat opening (R47's hook) ──► waiting + message 1
audience piece, skip_in_automation on, she holds an open run ──► skipped · in_automation, no message
waiting ──► sent · skipped · failed · unknown        (the channel's result save → recordMessageResult)
unknown ──► sent                                     her message proved sent late (echo, id, tap — SN4)
waiting ──► skipped (contact_deleted · contact_excluded · opted_out)   her erasure or pause
waiting ──► skipped (broadcast_cancelled · plan_feature_off)           the end duty's piece (R47)
skipped · owner_chat ──► waiting (same row, once more)                 her next message (R47)
sent ──► replied_at set once, replies + 1                              her first reply (R38)
its week's part + 98 days ──► dropped with the part   partition upkeep (WC-18, SCALED_SWEEPS_ENABLED on)
made + 90 days ──► deleted                       hourly clean-up (WC-53, R50 — SCALED_SWEEPS_ENABLED off)
```

## Events

None, and no audit: the owner's send and cancel are audited on the broadcast (BC6).

## Failure modes

- A broadcast whose channel has no sending port throws — the caller's commit rolls back and its job
  retries.
- A `skipped` or `failed` result without a reason throws (a channel's bug); the CHECKs refuse a
  reason on `waiting` / `sent`, a missing one on `skipped` / `failed`, and `sent_at` without `sent`.

## Policy constants

`BROADCAST_AUDIENCE_PIECE_SIZE` (500), `BROADCAST_RECIPIENT_KEEP_DAYS` (90),
`BROADCAST_RECIPIENT_VERSION_MAX` (3) — in `broadcast-recipient.constants.ts`.

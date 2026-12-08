# Brief — a reopened message no longer keeps its old Meta id, so the repair never marks a stuck re-send sent

## What changes

No screen changes. One backend fix in the Instagram sending engine:

1. **Every reopen clears Meta's old id.** When an automation reaches a run place whose message is
   `sent` or `unknown` (`reuseRunPlace` → `reopenAsWaiting`), the row goes back to `waiting` with
   `instagram_message_id = NULL` whether `SEND_FENCE_ENABLED` is on or off. Today it is cleared only
   with the flag on.
2. **The owner retry is checked.** The owner retry (`failed` → `waiting`,
   `retryAllowedFailedMessages`) is read for a path that can leave a Meta id on a `failed` row; if one
   exists, the retry clears the id the same way. If none exists, nothing changes and the reason is
   recorded.

## Why

Problem (bug fix process step 1).

**Proven — code path** (read at `6959628`, branch `feat/instagram-automation`):

- `instagram-outgoing-message.service.ts:547-556` `reuseRunPlace` reopens a `sent` / `unknown` row with
  `isFenced: env.SEND_FENCE_ENABLED`.
- `instagram-outgoing-message.repository.ts:429` `reopenAsWaiting`:
  `...(isFenced ? { instagram_message_id: null } : {})` — flag off, the old id `X` stays.
- The claim (`repository.ts:527`, `waiting` → `sending`) does not touch the id.
- `instagram-sending-repair.repository.ts:337-366` `listStuckSendingMessages` returns
  `m.instagram_message_id` for a `sending` row past the lease.
- `instagram-sending-repair.service.ts:550-561` `decideStuckSettle`: `metaId = message.instagram_message_id
  ?? …`; any id → `sent`. So a re-send whose worker died is saved `sent` with the **old** id: the new DM
  may never have gone out, and nothing sends it again.
- `env-schema.ts:364`: `SEND_FENCE_ENABLED` defaults to `false`.
- The gap was a recorded choice: `fix-instagram-automation-test-run-2026-11-29-diec` SN2 — "Clearing
  Meta's old id on reopen stays fenced-only". This fix reverses that one line.

With the flag off a Meta id is written only by the result save, which also moves the row out of
`sending` — so any id on a reopened row is stale and nothing needs it.

Whether a hosted environment runs with the flag off is unverified (the `.env.<environment>` files are
off-limits to the agent). No real event or log line was given; the kickoff writes a test that
reproduces the bug.

Options considered (step 2): A — clear on every reopen; B — the repair ignores the message's id when the
flag is off; C — both. Picked (step 3): **A** — it removes the bad data where it is made, so the repair
and every other reader are right with no special case; flag on, nothing changes.

## Affected screens, entities and routes

- Screens: none.
- Entities: `app.instagram_outgoing_messages.instagram_message_id` (value only — no schema change, no
  migration).
- Routes: none. Workers: the repair duty `repair-stuck-sends` (behaviour corrected, code unchanged).

## Rules

- A reopen (`sent` / `unknown` → `waiting`) always sets `instagram_message_id = NULL`, flag on or off.
- Flag on: behaviour unchanged (it already clears).
- The repair's settle rules are unchanged: an id on the row or the current claim's attempt → `sent`;
  flag on and the call never began → `waiting`, counts back; anything else → `unknown · worker_lost`
  (never sent again by itself, D17).
- `asks`, the fast job id `fast-<igm>-r<asks>-<tries>`, `tries`, `sent_at` and the other reopen fields
  are unchanged.
- No migration, no env change, no route change.

## Acceptance criteria

- [ ] Flag off: a `sent` message with Meta id `X` is reopened → its row has `instagram_message_id` NULL.
- [ ] Flag off: that reopened message is claimed, stuck past the lease → the repair settles it
      `unknown · worker_lost`, not `sent` with `X`. (Bug test: fails before the fix, passes after.)
- [ ] Flag on: the existing fence tests still pass (reopen clears; the repair settles by facts).
- [ ] The owner retry: either a test shows a `failed` row can hold an id and the retry now clears it, or
      the reason it cannot is written in `AS-BUILT.md`.
- [ ] Step 8: a webhook replay through the running stack (API + worker) reopens a sent message and the
      database shows the id cleared.

## Out of scope

- The repair's own settle logic (option B).
- Turning `SEND_FENCE_ENABLED` on anywhere.
- Echo matching, net 1–3, the inbox writers.
- Any push, PR or merge (the user asked for none).

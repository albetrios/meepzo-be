# Brief — a refused attachment upload starts the same stop as a refused DM

## What changes

No screen changes. One backend fix in the Instagram send core (`instagram-sending`), on both flag
states (`SEND_FENCE_ENABLED` on or off) — option A of the steps 1–4 note:

- In `InstagramSendCoreService.sendClaimed`, the branch for a file that is not ready
  (`file.kind !== 'ready'`) decides the outcome **once** — `file.outcome ?? await
  this.decideOutcome({ target, message, reading: file.reading, context })` — and passes that same
  outcome to `settle` and to `applyStops`, as `callAndSettle` already does for the DM call. An upload
  Meta refuses with a stop group (too fast, blocked, account flagged, login expired, account not
  shared, access off, app not approved, app limit) then starts that stop: the lane stop with its
  ladder, the connection's or the account's break, or the app limit.

## Why

Problem (bug fix process step 1), found by the pre-merge review of
`fix-never-connected-retry-and-attachment-claim-2026-12-08-ccqm` at `b9f66e8`; it predates that fix.
No runtime log of a real occurrence (unverified in production); the step-6 bug test reproduces it.

`instagram-send-core.service.ts:2143-2153` — `resolveAttachment`'s `upload_failed` case passes a stop
group through as the reading but returns no `outcome`. `:1679-1688` — `sendClaimed` hands
`file.outcome` (undefined) to `settle`, which decides the outcome inside (with its `stop`), and
`file.outcome ?? null` to `applyStops`, which starts a stop only when `outcome?.stop != null`
(`:2324`). So no stop starts, and `decideInstagramSendOutcome` (`instagram-send-error.util.ts:401-402`)
puts the message back with **no wait** (the stop, not the message, is meant to hold the lane): the
next turn uploads again to the same throttled or logged-out account, turn after turn, and an expired
login seen on an upload never marks the connection broken (no reconnect notice).

## Affected screens, entities and routes

- Screens: none.
- Entities: none — no schema change, no migration. The stop writes the existing tables
  (`app.instagram_send_stops`, the lane's stop columns, the connection / account break, the sending
  state's app limit) through the existing `startStop`.
- Routes: none. Workers: the send core behind the lane-turn and fast tickets
  (`InstagramSendCoreService.sendClaimed`).

## Rules

- The stop rules stay in one place: `decideInstagramSendOutcome` / `stopOf`
  (`instagram-send-error.util.ts`) — no copy in `applyStops` or `resolveAttachment`.
- A stop group from an upload starts exactly the stop the same group starts for a DM call; the
  message goes back to `waiting`, no try used, the claim's counts given back (unchanged).
- Unchanged: a plain upload error (group `attachment`: a try used, failed after
  `INSTAGRAM_ATTACHMENT_UPLOAD_MAX_TRIES`, the kept attachment forgotten on the DM call); a "never
  connected" (no stop group, the 5 / 15 / 60 s wait or the flag-on backoff); the other not-ready
  answers (`unusable` → failed, `not_sendable`, `usage_wait`), which already carry their own outcome
  and stay as they are; the DM call's own stops.
- `applyStops` still receives the reading and the call error (the upload's `MetaGraphApiError`), so
  the "in a row" counting and the error description keep working.

## Acceptance criteria

- [ ] An upload refused with "too fast" (Meta code 613) starts the lane stop: an open
      `app.instagram_send_stops` row for the message's lane (and the broadcast lane for the slow /
      fast lane), the message back to `waiting` with `tries` unchanged — red today, green with the fix.
- [ ] An upload refused with "login expired" (Meta code 190) marks the channel connection broken —
      red today, green with the fix.
- [ ] Both hold with the fence on (file prepared before the claim) and off (after the claim).
- [ ] Unchanged: a plain upload error still uses a try (`attachment`) and starts no stop; a "never
      connected" still waits 5 / 15 / 60 s with no stop.
- [ ] Step 8: the bug tests pass, plus a webhook replay through the running stack (API and worker) —
      a DM with a file whose upload Meta refuses with code 613 in-process — that ends with the lane
      stop row in the database.

## Out of scope

- The stop ladders, the app-limit scopes and the break ports themselves.
- The attachment service's own classification of the upload error.
- Any other place an outcome is decided (the DM call, the compose after the claim).

# Brief — a "never connected" retry backs off 5 / 15 / 60 s, and a file error after the claim puts the message back (never `unknown`)

## What changes

No screen changes. Two backend fixes in the Instagram send core (`instagram-sending`), both on the
flags-off path (`FAIR_SENDING_ENABLED` and `SEND_FENCE_ENABLED` default `false`):

1. **Bug 1 — the "never connected" wait grows (option 1A).** With `FAIR_SENDING_ENABLED` off, a sure
   "not sent" (`never_connected`) waits by `ladderStep({ ladder: neverConnectedRetrySeconds,
   stopCount: connectionFailures })` — 5 s, 15 s, 60 s, then 60 s — instead of by `tries`. Every
   `never_connected` outcome (flag on or off) carries `isConnectionFailure: true`, so the message's
   `connection_failures` goes up by one on each, as it already does with the flag on.
2. **Bug 2 — a file error after the claim settles `never_connected` (option 2A).** With
   `SEND_FENCE_ENABLED` off, `sendClaimed` prepares the message's file after the claim. An error
   thrown there (a database read or write, the file lookup, a non-Meta upload error) is caught,
   logged, and the message is settled as `never_connected`: back to `waiting`, no try used, the
   claim's counts and the gate-1 place given back, and it comes back after the Bug 1 wait (or the
   flag-on backoff). Meta was never called, so the message is surely not sent.

## Why

Problem (bug fix process step 1). Found by reading the code at `6959628` (no runtime log; the
step-6 bug tests reproduce both with the flags off). The test harness turns both flags on
(`src/tests/setup.ts:61,64`), which is why no test caught either bug.

**Bug 1.** `instagram-send-error.util.ts:419-426` — with the flag off, the wait is keyed on `tries`,
but the same branch returns `putBack({ isTryUsed: false })`: a "never connected" never uses a try,
so `tries` never moves and the ladder stays on step 0. `isConnectionFailure` is set only in the
flag-on branch (`:417`), so `connection_failures` stays 0 too. During a Meta outage every waiting
message retries every 5 s and never backs off.

**Bug 2.** `instagram-send-core.service.ts:1668-1674` (`sendClaimed`) — with the fence off,
`resolveAttachment` runs after the claim with nothing catching around it. In
`instagram-attachment.service.ts`, `findByKey` (`:106`), `filePort.findUsableMessageFile` (`:114`),
`readSendPace` (`:124`), `insertIfMissing` (`:151`) and a non-Meta upload error (`:138`) can throw.
The message stays `sending` until its lease runs out; `instagram-sending-repair.service.ts:563-571`
(fence off: `call_started_at` is never written) then marks it `unknown` · `worker_lost` — "maybe
sent" to the user, never retried, though Meta was never called.

## Affected screens, entities and routes

- Screens: none.
- Entities: none — no schema change, no migration (`connection_failures` already exists, migration
  `20261127120000_app_instagram_send_facts.sql`).
- Routes: none. Workers: the send core behind the lane-turn and fast tickets
  (`InstagramSendCoreService`, `decideInstagramSendOutcome`).

## Rules

- A "never connected" never uses a try (plan §33.1) — unchanged.
- The flag-on paths keep their behaviour: the jittered backoff already keys on
  `connection_failures`; the fence prepares the file before the claim (`files.attachment-before-claim`).
- The ladder stays `INSTAGRAM_SEND_CORE_SETTINGS.neverConnectedRetrySeconds` (`[5, 15, 60]`).
- `connection_failures` is capped at 32767 by the repository (unchanged).
- The catch in `sendClaimed` covers only the after-claim `resolveAttachment` (when no prepared file is
  passed). The fenced path's "error before the claim propagates" is unchanged.
- The save after the caught error goes through the existing `saveOutcome` (its `untilSaved` retries).
  If it still fails, the repair stays the last net.

## Acceptance criteria

- [ ] Flag off: a message's 1st, 2nd, 3rd and 4th `never_connected` outcomes wait 5 s, 15 s, 60 s and
      60 s, and each carries `isConnectionFailure: true`.
- [ ] Flag off: after a `never_connected` save, the message's `connection_failures` is one more, and
      `tries` is unchanged.
- [ ] Flag on: the backoff outcome is unchanged (jittered from 5 s by `connection_failures`, at most
      10 minutes, never past the deadline).
- [ ] Fence off: an error thrown while the file is prepared after the claim leaves the message
      `waiting` (not `sending`, not `unknown`) with `tries` unchanged, `connection_failures` + 1, an
      attempt with result group `never_connected`, and the claim's counts given back.
- [ ] Fence on: the file is still prepared before the claim, and an error there still propagates with
      nothing claimed (unchanged).
- [ ] Step 8: the bug tests pass, plus a webhook replay through the running stack (API and worker) that
      ends with the expected database values.

## Out of scope

- The flag-on paths (backoff, fenced send) beyond what the rules above keep.
- The repair's `worker_lost` rule for a call that really began.
- Any other after-claim throw (for example, the compose after the claim).
- meepzo-fe (no API or copy change).

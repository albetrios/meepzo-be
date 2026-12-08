# Brief — a lane group's shared stop takes its ladder step from the furthest lane of the group

## What changes

No screen changes. Background sending only: when one send answer stops a GROUP of lanes with one
reason (a slow-lane or fast-lane `too_fast` stops `[lane, broadcast]`; an every-lane stop), the
shared `stop_until` is taken from the ladder step of the HIGHEST `stop_count` among the group's lanes
that already hold this same reason — not from the first lane of the group in `INSTAGRAM_SEND_LANES`
order. The broadcast-own-message ×2 rule and the Retry-After-wins rule stay as they are.

## Why

Problem (bug fix process step 1). Found 4 Dec on the fake-Instagram test copy (meepzo-be on 3100,
database `meepzo_ti`), @fake.test.shop: a fast-lane 429 at 01:19:46Z started stops 26 (`broadcast`)
and 27 (`fast`), `too_fast`, 15 minutes — the broadcast lane's `stop_count` became 1. A slow-lane 429
at 01:30:24Z then started stops 28 (`broadcast`) and 29 (`slow`) with 15 minutes again
(`stop_until` 01:45:24Z). The broadcast lane's own count said step 2 = 30 minutes.

Cause (step 2, read at `b4729fc3`): `InstagramSendCoreService.startStop`
(`instagram-send-core.service.ts:2414-2418`) reads the lanes in `INSTAGRAM_SEND_LANES` order
(`slow, reply, fast, broadcast`, `instagram-sending.constants.ts:115`), takes the FIRST lane of the
group (`slow`, no stop → count 0) and computes the shared `stop_until` from its count. Meanwhile
`InstagramSendLaneRepository.startStop` (`instagram-send-lane.repository.ts:262`) raises each lane's
own `stop_count` by its own rule (same reason → +1). So the broadcast lane went to count 2 while its
stop used step 1's time.

Plan v8: "A 'too fast' stop of the slow or fast lane stops the broadcast lane for the same time too"
(§30.14 rule 3, line 5698); the broadcast's own too fast lasts 2 times longer (`BROADCAST_STOP_FACTOR`,
D68, line 3407 / 1810); `TOO_FAST_STOP_MINUTES` 15 → 360 "one step longer each time" (line 6400).

## Affected screens, entities and routes

- Screens: none
- Entities: `app.instagram_send_lanes` (values only — no schema change, no migration)
- Routes: none

## Rules

- The shared stop's ladder step = the highest `stop_count` among the group's lanes whose
  `stop_reason` is this same reason (0 when none) — every lane of the group then stops at least as
  long as its own ladder says.
- `stop_until` stays shared by the group (same time on every lane, plan §30.14 rule 3).
- The ×2 for a broadcast message's own `too_fast` and Retry-After (×2 for a broadcast message) when
  it is longer stay unchanged.
- The lanes' `stop_count` rule and its reset timing are unchanged (a separate finding).

## Acceptance criteria

- [ ] The broadcast lane holds a `too_fast` stop with `stop_count` 1; a slow-lane 429 stops slow and
      broadcast for 30 minutes (step 2), not 15; broadcast's count 2, slow's 1. Red today, green with
      the fix.
- [ ] A group with no earlier stop of this reason still takes step 1 (15 minutes).
- [ ] lint, typecheck, the one-options-object rule and the nearby instagram-sending tests pass.

## Out of scope

The `stop_count` reset timing; the test send's extended stop; Retry-After handling; the ×2 rule; any
migration, route or screen.

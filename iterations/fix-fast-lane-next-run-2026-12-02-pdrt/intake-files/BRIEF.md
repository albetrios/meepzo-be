# Brief — F4: the fast lane is never "late" after message access comes back

## What changes

- **`endStops` (F4-1).** Ending an error stop sets a non-working fast lane `ready` with `next_run_at = NULL`; the slow,
  reply and broadcast lanes keep `next_run_at = now()`.
- **`wake` (F4-2).** Waking a stopped or sleeping fast lane sets `next_run_at = NULL`; the other lanes keep `now()`.
- Both in `src/domains/app/sub-domains/instagram-sending/instagram-send-lane.repository.ts`.

## Why

The user's live test (real account, deployed app): after Instagram message access goes off and back on, the readiness
watch logs a late lane every 10 s. Cause (user's diagnosis, confirmed in code): `endStops` and `wake` set every
non-working lane `ready` with `next_run_at = now()`, but the fast lane never runs a turn (its messages go through the
`instagram-send-fast` queue), so its `next_run_at` stays at that moment and `countLateLanes` (`ready`/`sleeping` with
`next_run_at` older than the late limit) counts it for ever.

## Affected screens, entities and routes

- Screens: none
- Entities: `app.instagram_send_lanes` (values only, no schema change)
- Routes: none changed (route 10 resume, 11, 12 and the message-access route reach `wake` / `endStops`)

## Rules

- The fast lane's `next_run_at` is `NULL` at rest, as a new lane is; the repair and the slow-queue ticketing already
  skip the fast lane (`l.lane <> 'fast'`, `isSlowQueueLane`), so nothing re-sets it.
- A `working` lane keeps its values (unchanged); an error-stopped lane stays stopped in `wake` (unchanged).
- No migration, no env variable, no route change.

## Acceptance criteria

- [ ] Access off → on: the fast lane's `next_run_at` is `NULL` and `countLateLanes` is 0 (test).
- [ ] `wake` on a stopped account: the fast lane's `next_run_at` is `NULL`; slow, reply and broadcast get `now()` (test).
- [ ] The existing lane, repair and watch tests stay green.
- [ ] This iteration closes with its test report and log row.

## Out of scope

The deployment of the fix (the user's step); F5; any change to the readiness watch's interval or late limit.

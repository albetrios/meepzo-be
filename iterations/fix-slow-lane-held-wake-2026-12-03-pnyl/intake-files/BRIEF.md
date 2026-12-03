# Brief — wake a slow lane asleep on a held opening DM when a new person's DM is saved

## What changes

No screen changes. Background sending only: when an Instagram account's slow lane (comment DMs
sent as private replies) is asleep because its only waiting message is held by the "one opening
DM per person per 24 hours" rule, saving a new person's DM wakes the lane, so that new DM goes out
within seconds instead of at the held message's time (up to 24 hours later). The held message
itself still waits for its own time.

## Why

Today the save-time wake (`markIdleLaneDue` → `markIdleLanesDue`,
`instagram-send-lane.repository.ts:184-219`) only touches a lane with no next run
(`next_run_at IS NULL`). A lane asleep on a held message has `next_run_at` = the held time and
`wait_reason = 'not_before'` (`instagram-slow-lane.service.ts:186-197`), so the wake changes no row
and adds no ticket. The minute repair uses the same idle rule
(`instagram-sending-repair.repository.ts:239`, `:581`), so it misses the lane too. Result: every new
commenter on that account waits until the held time. This hits account owners (their automation
looks broken) and the people who commented (no DM).

## Affected screens, entities and routes

- Screens: none
- Entities: `app.instagram_send_lanes` (rows only — no schema change), `app.instagram_outgoing_messages` (read only)
- Routes: none (route 63's `next_send_at` / `wait_reason` keep their meaning)

## Rules

- One idle rule, shared by the save-time wake and the minute repair (D19 of
  fix-instagram-automation-test-run): it widens to "no next run, **or** asleep on a message's time
  (`state = 'sleeping'`, `wait_reason = 'not_before'`) with a next run later than the new message's
  due time".
- A lane asleep for any other reason (`box`, `gap`, `hour_limit`, `day_limit`, `stop`, `test`), a
  `working` lane, a `stopped` lane and a lane with a stop reason are never touched.
- A wake never moves a lane later: the new next run is `greatest(now(), dueAt)` and only applies when
  it is earlier than the current one.
- A wake starts a new turn number, so the old delayed ticket (turn N) is ignored by the claim.
- The 24-hour opening rule is unchanged: the held message still waits for its own time.
- The rule lives in the lane repositories (SQL), shared by the slow and reply lanes.

## Acceptance criteria

- [ ] With the slow lane asleep on a held opening DM (`wait_reason = 'not_before'`, next run ~22 h
      ahead), saving a new person's DM marks the lane due now and adds one ticket with delay 0.
- [ ] The woken turn sends the new person's DM; the held DM stays `waiting` with its `not_before`
      unchanged and the lane sleeps again until that time.
- [ ] The minute repair wakes a lane asleep on `not_before` whose waiting work is already due.
- [ ] A lane asleep on `gap` (or `box`, `hour_limit`, `day_limit`) is still never woken early
      (the existing test "a sleeping lane is never woken earlier than its next run" stays green).
- [ ] Automated re-test (bug fix process v4 step 8): a signed comment webhook replay with Meta
      mocked shows the new person's DM sent and the held DM still waiting.

## Out of scope

- The 24-hour opening rule itself, the fast and broadcast lanes, route shapes, schema and
  migrations, the frontend.

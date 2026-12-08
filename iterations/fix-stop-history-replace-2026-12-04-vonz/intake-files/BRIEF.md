# Brief — end a lane's open stop history row when a new stop of the same group replaces it

## What changes

No screen changes. Background sending only: when a send lane that already holds an error stop takes
a new stop of the same group (the ladder's next step — for example a `too_fast` stop of 30 minutes
after a failed test at the end of a 15-minute one), the lane's open row in
`app.instagram_send_stops` for that group ends at the moment the new row starts
(`ended_by = 'test'`), in the same commit. The stops history then shows each stop's real end.

The owners' "stop over 1 hour" email (WC-57 `long_stop`) keeps today's timing: back-to-back or
overlapping stop rows of the same account and group count as one stop when it decides.

## Why

Problem (bug fix process step 1). Found 3 Dec on the fake-Instagram test copy (meepzo-be on 3100,
database `meepzo_ti`, at `b862732a`), account id 2 (@fake.test.shop): stops 9 and 10 (`broadcast`,
`fast`, `too_fast`, 15 minutes, started 20:41:21Z) show `ended_at` 21:28:00, `ended_by = 'test'` — but
they were really replaced at 20:57:00 by stops 11 and 12 (`too_fast`, 30 minutes, the ladder's next
step after a failed test). Between 20:57 and 21:28 the history showed two open stops of the same
group on the same lanes.

Cause (step 2, read at `a5b90b33`):

- `InstagramSendLaneService.startLaneStop` (`instagram-send-lane.service.ts:530-548`) updates the
  lane row (`InstagramSendLaneRepository.startStop`, `instagram-send-lane.repository.ts:245-278`: the
  same group again counts up `stop_count` and takes the new `stop_until`), then only inserts new
  history rows (`InstagramSendStopRepository.insertStop`). Nothing ends the lane's older open row.
- The older row is ended only later, with the newer one, when the stop finally ends
  (`endLaneStops` → `endOpenStops`, which ends every open row of the group at once).

## Affected screens, entities and routes

- Screens: none
- Entities: `app.instagram_send_stops` (rows only — no schema change, no CHECK change, no migration)
- Routes: none changed. Route 63 (sending status) already shows the newest open row's
  `started_at`, which stays the same.

## Rules

- Only the lanes that took the new stop, and only open rows of the same group (the lane's
  `stop_count` rule: the same group again is the ladder's next step). A stronger stop of another group
  replacing a weaker one is left as today.
- A lane-`all` row ends only when the new stop took every lane (its history row is then `all`
  again); a new stop on some lanes ends those lanes' own rows and leaves an `all` row open.
- `ended_at` = the moment the new row starts (same commit); `ended_by = 'test'` — the stops'
  allowed values are `time` · `test` · `owner` · `team` (CHECK `chk_instagram_send_stops_ended`);
  the replacement comes from a send's answer, which is what `test` records. No new value.
- Nothing that reads the lane rows changes: the ladder's step (`stop_count`), the test send, the
  repair duties, the active stop, the account's health.
- The owners' `long_stop` email: rows of one account and group that touch or overlap count as one
  stop (each row's end read as the joined stop's end), so a 15 → 30 → 60 ladder is still told once
  it has lasted an hour, as today.

## Acceptance criteria

- [ ] A lane's second stop of the same group ends the first history row at the new row's start
      (`ended_by = 'test'`); the new row is open; the lane's `stop_count` is 2. Red on today's code
      (both rows open), green with the fix.
- [ ] An every-lane stop (`all`) of the same group ends the earlier `all` row and the lanes' own
      rows; a stop of another group on another lane, and a stop on some lanes against an `all` row,
      leave the other open rows alone.
- [ ] The `long_stop` email: a ladder of back-to-back rows of one group (15 + 30 minutes ended, a
      third still on) is told an hour after the first started; a stop that ended before its hour,
      with nothing after it, still sends none.
- [ ] The nearby instagram-sending tests stay green; lint, typecheck and the one-options-object
      rule pass.

## Out of scope

- A new `ended_by` value (`replaced`) — needs a CHECK change.
- Ending a weaker group's open row when a stronger group replaces it on the lane.
- Repairing the rows already written in `meepzo_ti` or any other database.
- Route shapes, schema, migrations, the frontend.

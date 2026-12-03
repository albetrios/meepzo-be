# Brief — wake the send lanes of a revoked account that is picked again

## What changes

No screen changes. Background sending only: when an Instagram account that was disconnected
(revoked — "Disconnect business" or a single-account disconnect) is connected again through the
normal Meta login and the account picker (route 3, the pick), its four send lanes are woken in the
pick's commit — its leftover reconnect stops (`login_expired`, `account_not_shared`,
`wrong_permission`) ended, then every `stopped` / `sleeping` lane with no error stop given a new turn
(`ready`, slow / reply / broadcast due now, fast with no next run). Its waiting DMs then send again
with no manual step.

## Why

Problem (bug fix process step 1). Found 3 Dec on the fake-Instagram test copy (meepzo-be on 3100,
database `meepzo_ti`, at `b862732a`): a revoked channel account connected again through the Meta
login picker kept its 4 lanes (`app.instagram_send_lanes`) in state `stopped`, `wait_reason = 'stop'`,
with no open row in `app.instagram_send_stops`. Its opening DMs stayed `waiting` and nothing was ever
sent. The owner route `POST /api/v1/app/social/channel-accounts/<id>/resume` (which calls
`wakeLanes`) un-sticks it — proof the lanes, not the account, were stuck.

Cause (step 2, re-read at `3bc27095`):

- Disconnect stops the lanes with no turn: `channel-connection.service.ts:1186-1192` →
  `InstagramSendLaneService.stopLanes` → `instagram-send-lane.repository.ts:140-154` (`stopTurns`:
  `stopped`, `wait_reason 'stop'`, no stop reason).
- The pick brings the organization's own revoked row back (`channel-account.service.ts:1670-1721`,
  `connectPickedAccount` → `upsertConnected`, same `channel_accounts.id`) and then only calls
  `createLanesForAccount` (`channel-connection.service.ts:1289-1293`) — an insert with
  `onConflictDoNothing` (`instagram-send-lane.repository.ts:101-120`), so the four stopped rows stay
  as they are. Nothing wakes them.
- The login's own reconnect (`commitLogin`, `channel-connection.service.ts:538-550`) wakes lanes with
  `endLoginStops`, but `reconnectAccounts` skips a revoked account
  (`channel-account.service.ts:1643`), so a revoked account never gets it.
- The minute repair only ends stops that have a stop reason; a `stop`-wait lane with none is not its
  work, so it never heals.

Who it hurts: an owner who disconnects and connects an account again — every automation on it looks
broken, and the people who commented get no DM.

## Affected screens, entities and routes

- Screens: none
- Entities: `app.instagram_send_lanes`, `app.instagram_send_stops` (rows only — no schema change, no
  migration)
- Routes: route 3, the pick (`POST /api/v1/app/social/channel-connections/:id/accounts`) — its answer
  is unchanged; only its commit now also wakes a revived account's lanes

## Rules

- Only an account the pick brings back from `revoked` is woken; a brand-new account keeps its four
  fresh `ready` lanes untouched (the insert alone).
- The wake is the login reconnect's own step (MC6, `endLoginStops`): the reconnect stops ended in
  the lanes and the history (`ended_by = 'owner'`), then `wakeLanes` (a plan stop the account no
  longer holds ended; `stopped` / `sleeping` lanes with no error stop woken).
- Any other error stop (`too_fast`, `meta_down`, … with its own end time) stays — the repair ends it
  at its time, as today (AC-2.3).
- A paused, suspended or plan-stopped account's woken lane still sends nothing: every turn reads the
  account (SN12) — the same rule as route 10's resume.
- In the pick's one commit (under the organization lock), so a failed pick wakes nothing.

## Acceptance criteria

- [ ] An account connected, then disconnected ("Disconnect business"), then picked again through
      the login and the picker has its four lanes `ready` with no wait reason and no stop — slow,
      reply and broadcast due now, fast with no next run — and a new turn number. Red on today's
      code (four `stopped` lanes), green with the fix.
- [ ] The same, when the account held a `login_expired` stop at disconnect: after the pick the stop
      is ended on the lanes and in the history (`ended_by = 'owner'`) and the lanes are `ready`.
- [ ] A brand-new account's pick still leaves four fresh `ready` lanes (turn 0, no next run) — the
      existing pick and disconnect tests stay green.
- [ ] The nearby channel-connection and instagram-sending tests stay green; lint and typecheck pass.

## Out of scope

- The repair jobs (no new duty to wake `stop`-wait lanes without a stop reason), the resume route,
  the token check, route shapes, schema and migrations, the frontend.
- Re-sending DMs that expired while the account was disconnected.

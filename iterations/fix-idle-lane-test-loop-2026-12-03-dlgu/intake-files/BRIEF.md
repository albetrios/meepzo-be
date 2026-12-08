# Brief — An idle lane's restart test hands the test on and never pushes a stop back, whatever FAIR_SENDING_ENABLED is

## What changes

No screen changes. Background sending only (sub-domain `instagram-sending`, the lane turn in
`instagram-send-core.service.ts`).

When a stopped lane takes the account's restart test and has no message to send (an **idle test**), it
now always hands the test on at once (`endTest`) and leaves the stop's end time where it is. Today
this already happens with `FAIR_SENDING_ENABLED` on (fix-dm-engine-hardening D19 / SN10). With the
flag **off**, the default, the lane instead pushes the stop back `idleTurnSeconds` (60 s) for every
lane that holds the same stop reason. That branch and the now-unused `idleTurnSeconds` setting are
removed.

## Why

**The bug:**

1. A 429 (`too_fast`) on the fast or slow lane stops that lane and the broadcast lane
   (`instagram-send-error.util.ts:323-326`).
2. When the stop ends, the repair re-tickets every stopped lane, the empty broadcast lane first.
3. The broadcast lane takes the test, finds nothing to send, and pushes the stop back 60 s. The
   push-back is `extendStop`, which filters by reason only (`instagram-send-lane.repository.ts:613-616`),
   so the fast and slow lanes move too.
4. Their retries 30 s later find the test not due yet. The next minute the same thing happens, so
   sending never resumes.

**Who it hurts:** every account owner whose fast or slow lane hit a 429 while `FAIR_SENDING_ENABLED`
is off. That flag is off by default (`env-schema.ts:388`). The test harness turns it on
(`src/tests/setup.ts:64`), so no test saw the loop.

## Affected screens, entities and routes

- Screens: none
- Entities: `instagram_send_lanes` (no schema change; only the value written to `stop_until` on an
  idle test)
- Routes: none

## Rules

- **Plan §33.4 rule 2:** a lane takes the test only if it has a message that can go now.
- **D19:** a test never extends a stop, and an idle lane taking the test hands it on at once.
- With the flag off, `endTest` keeps today's flag-off behaviour. Any lane may end the test, and no
  held-lane wake is sent; the repair re-tickets held lanes within a minute.
- The flag keeps gating its other behaviours (holder-only end, held-lane wake, admission, jittered
  backoff, organization app-limit stop, per-conversation intake). Only the idle-test push-back stops
  depending on it.
- An unclear test (plan §33.4, `extendTestedStop` with `null` delay, or the all-accounts down probe)
  still extends the stop. Only the idle-test case changes.

## Acceptance criteria

- [ ] With `FAIR_SENDING_ENABLED` off, a 429 stop on slow + broadcast whose time is over: the empty
      broadcast lane takes the test and leaves `stop_until` unchanged on every lane, with
      `testing_lane` null after it.
- [ ] Right after that, the slow lane (with a message) takes the test and sends. A passed test ends the
      stop.
- [ ] With the flag on, the existing D19 test ("an idle lane taking the test never pushes the stop
      back…") still passes.
- [ ] `idleTurnSeconds` is gone from the code, with no dangling reference.
- [ ] Step 8: the running worker, started with the flag off and fed the bug's state, no longer moves
      `stop_until` minute after minute.

## Out of scope

- Turning `FAIR_SENDING_ENABLED` on in production (Option C, a separate rollout).
- A "has work" check before claiming the test (Option B).
- Any change to how a 429 is grouped or which lanes it stops.

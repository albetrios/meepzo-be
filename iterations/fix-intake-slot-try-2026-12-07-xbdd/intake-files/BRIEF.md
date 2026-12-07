# Brief — a database-slot shortage in intake gives the event's try back (never spends it, never fails the event)

## What changes

No screen changes. One backend fix in the Instagram webhook intake worker
(`instagram-webhook-intake.processor.ts`, `settleFailedEvent`):

1. **Slot shortage = outage, not failure.** When a claimed event's work finds no worker database
   slot within the limiter's 2 s wait (`WorkerDatabaseSlotUnavailableError` — contention, the
   database is fine), the claim is given back **with its try** (`releaseEventClaim`, default
   `isAttemptSpent: false` — the attempt count goes back down), exactly like the existing
   "Postgres unreachable" path, and the error is rethrown so the job's backoff retry takes the event
   again.
2. **The give-back runs outside the limiter**, best effort (`.catch` → logged), like the outage
   path — a give-back that waited for a slot under the same contention could find none again and
   leave the try spent.
3. **Its own log line**: `app.instagram_webhook.event_released_for_slot` (ids and counts only, WH6).

## Why

Problem (bug fix process step 1).

**Proof — read in the code at `6959628`** (no production incident log attached; unverified against a
real run — the step 6 test reproduces it):

- A claim adds one try (`attempt_count + 1`, max `INSTAGRAM_WEBHOOK_EVENT_MAX_PROCESSING_ATTEMPTS` = 5).
- `takeInClaimedEvent` (line 2151) runs the account read, the prepare and the event transaction each
  through `context.runInDatabaseSlot`; any of them throws `WorkerDatabaseSlotUnavailableError` when
  the process's Instagram limiter (default 3 slots) stays full for 2 s.
- `settleFailedEvent` (line 1558) gives the try back only for `isDatabaseUnavailableError`
  (line 1566). The slot error falls through:
  - tries 1–4 → `releaseEventClaim({ isAttemptSpent: true })` (line 1591) — **the try is spent**;
  - try 5 (`isLastAttempt`) → `markEventFailed` (line 1575) — **the event is failed**, picked up again
    only an hour later;
  - if that release / mark itself finds no slot, the error escapes, the 5-minute lease stays, the
    try stays spent, and the next claim of a 5-try row fails it (`exhausted`).
- The job loop already treats the slot error as "not this conversation's fault"
  (`isConversationFailure`, line 2292) — `settleFailedEvent` does not.
- Today's logs for it: `app.instagram_webhook.event_retry_scheduled` / `event_failed` with
  `errorMessage` "no database slot of … within 2000 ms".

Effect: five bursts of contention (a busy worker, a send burst holding the slots) can fail a healthy
event — a DM, comment or Live event whose automation then does not run.

Checked, not affected: the tag-event intake (no try counter on tag events); send tickets (already
`runWithDatabaseSlotTicketReturn`, P91).

Options (steps 2–3): **A (chosen)** — treat the slot error like the outage path, release outside the
limiter; B — release inside a `result`-priority slot (can find no slot again → bug stays under the
very load that causes it); C — spend the try only on a real failure (claim SQL + crash recovery
change, too large for a fix). A+ (the BullMQ job's own attempts) was not chosen.

## Affected screens, entities and routes

- Screens: none.
- Entities: none — no schema change, no migration (`app.instagram_webhook_events.attempt_count` is
  only decremented through the existing `releaseClaim`).
- Routes: none. Workers: the `instagram-webhook` queue's intake jobs (`intake-messages`,
  `intake-live`, `intake-comments`) — their per-event failure handling only.

## Rules

- Only `WorkerDatabaseSlotUnavailableError` (and the existing database-unavailable errors) give the
  try back; a real processing error, a permanent refusal and the 5th real failure behave as today.
- The give-back happens on **every** try, the 5th included: a slot shortage never fails an event.
- The give-back is best effort: if it fails, the lease ends on its own after 5 minutes (as the
  outage path today).
- The error is rethrown, so the job ends as today for a slot error (not a per-conversation hold-back,
  WH2) and BullMQ's backoff retries it.
- The release runs outside the limiter: one short query per affected event, bounded by the intake
  job places — the same trade the outage path already makes.

## Acceptance criteria

- [ ] AC-1: an event whose take-in throws `WorkerDatabaseSlotUnavailableError` on try 1–4 is given
      back with its try (attempt count back to what it was before the claim, lease ended, status
      still waiting) — red on today's code, green with the fix.
- [ ] AC-2: the same on the 5th try: the event is **not** failed, its try goes back — red today,
      green with the fix.
- [ ] AC-3: webhook replay (step 8): a signed, real-looking event fed through the running API +
      worker ends `processed` with `attempt_count` 1 — the normal path is unchanged by the fix. (A
      slot shortage cannot be forced from outside the worker process; AC-1 / AC-2 prove that path on
      a real database.)
- [ ] AC-4: a real processing error still spends the try (tries 1–4) and fails the event on the 5th;
      Postgres unreachable still gives the try back; the instagram-webhook intake unit and unit-db
      suites stay green.
- [ ] AC-5: `pnpm lint`, `pnpm typecheck`, `pnpm tsdoc:check` and the tests the user picks pass.

## Out of scope

- The BullMQ job's own attempts on a slot error (option A+), the slot limiter, its size and wait,
  the send / tag-event / file-copy workers, the claim SQL, any schema, route or frontend change.

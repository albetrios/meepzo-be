`src/domains/app/sub-domains/instagram-sending/`

# Instagram sending

Parent: [App](../../app.overview.md)

## Purpose

The paced sender of Instagram messages (routes-final § 6 of `iterations/feat-instagram-dm-sending-2026-11-23-oxak/`,
SN1–SN24). Intake saves `waiting` messages; this sub-domain sends them through four lanes per account (slow, reply,
fast, broadcast), two gates and the month's add in the claim's commit (counted, never limited — change-flowdm-no-limits
K6), one shared result save, the Instagram error
groups and stops, and repair duties that never send. ROUTE row R18 built the **folder root** (§ 6.A): the lane, stop,
minute, month and day count tables, the global sending row, routes 63–64, the sending switch and environment id, the
month meter's Redis copy and the lane steps of the connection, the channel account and route 12. ROUTE row R19 built
the nested [Instagram messages](instagram-outgoing-message/instagram-outgoing-message.overview.md) (6.B — the messages and attempts,
Instagram's `ChannelSendingPort`, the claim, the one result save, the failed-message summary and retry). ROUTE row
R20 built the nested [Instagram attachments](instagram-attachment/instagram-attachment.overview.md) (6.C — one Meta
upload per account and file) and `InstagramSendAccessService`, the one read before every Meta call (the pace from the
connection's usage, SN23). ROUTE row R42 built the **send core** (below), R43 the slow and reply lanes' rules, R44 the fast lane's, R45 the broadcast lane's; the repair duties are R47's (below, the **repair duties**) and the watches R48's (below), all on the repair queue `instagram-sending-repair`. ROUTE
row R37 built the **queues, their workers and the database limiter** (SN2, SN24, P91) — the workers hand each ticket
to work the later rows build. No table here has a public id; route 63 takes the account's `cha_` id.

## Routes (under `/api/v1/app`)

| # | Method | Path | Gate | Idem |
| --- | --- | --- | --- | --- |
| 63 | GET | `/social/instagram/accounts/{channel_account_id}/sending-status` | `instagram-account:read` | — |
| 64 | GET | `/usage` | `organization:read` | — |

Team organizations only: a personal one reads `404 team_organization_required`. Route 63 answers `404
instagram_not_connected` for another organization's, a revoked or a non-Instagram account.

## Layout

- **Repair duties (R47, SN6, P94)** — `instagram-sending-repair.service.ts` (`InstagramSendingRepairService`: WC-13 lost
  turns, WC-14 stuck sends, WC-15 the 7-day expiry, WC-17 closed windows, WC-18 the reply trim, WC-19 the paused cancel,
  WC-20 the send counts) over `instagram-sending-repair.repository.ts` (the cross-organization reads under the
  `app.global_retention_cleanup` arm, each organization's writes in its job scope); `workers/instagram-send-repair-duties.processor.ts`
  routes the nineteen every-minute jobs on the repair queue `instagram-sending-repair` — each at its own second of the minute, its index × 3 s (`instagramSendRepairDutyCron`, fix-instagram-pipeline-tuning T2, P-D6), so they do not all ask for the database slots at second 0 — (these seven, 7's broadcast start
  and end, 3.B's tag-event pick-up and 4.B's open-run key repair; feat-instagram-inbox R11's inbox upkeep
  `repair-inbox-upkeep`; fix-dm-engine-hardening R5's tag-count fold, R11's bulk-action resume, R12's broadcast audience
  resume, R13's 7-day run expiry `repair-run-wait-expiry` and R14's missed-comment sweep `repair-missed-comment-sweep`;
  change-instagram-ux-polish R3's mention text repair `repair-mention-text-reread` and R4's reply settle
  `repair-comment-reply-settle` — handed over by `runInstagramSendingRepairDuty`) through
  `runRepairDutyRound` (`src/infrastructure/queue/worker-runtime/repair-duty.util.ts`: the `mayTakeTickets` gate, the 40 s
  budget, pieces of 500, `repair_duty_round_seconds` / `repair_duty_backlog`). Lost tickets are re-added in one `addBulk`
  per piece by `addMissingInstagramSendLaneTurns` / `addMissingInstagramSendFastMessages` (a ticket still on its way is
  only counted). Waiting messages end through `InstagramOutgoingMessageService.settleWaitingMessages` (the result save's
  bookkeeping, the engine told); a stuck send through `saveSendResult`. With `SEND_FENCE_ENABLED` (fix-dm-engine-hardening
  R8) WC-14 settles a stuck send by its attempt's facts (SNM6 / WC-8: Meta's id → `sent`; a claim whose call never
  began → `waiting`, its counts back; a call begun without an id → `unknown` · `worker_lost`), and the same
  `repair-stuck-sends` round matches the held echoes again and drops them after 15 minutes (WC-9,
  `settleHeldEcho`). With the flag off a stuck send's own row holds no id of this send (only the result save
  writes one, ending `sending`), so an id there — an earlier send's, kept by a reopen — is never taken as proof: a
  stuck send settles `unknown` · `worker_lost`, a follow check `waiting` (fix-reopen-stale-meta-id P-D9); only the stuck claim's own attempt id still proves `sent` — one a fenced claim wrote before a crash and the fence being turned off (P-D11).

- `instagram-sending.constants.ts` — the **sending settings file** (P4): the settings-file limits an empty owner value
  falls back to (route 12 and the lanes read one source), `STOP_WORDS`, the untested Meta features, ways to start and
  message kinds (P36 — since feat-automation-triggers T-D24 only `live_comment` and `mention` remain), the lanes, wait reasons and stop groups with their strength, the count groups, the plan stops'
  held lanes (`plan_limit` lets the reply lane go on, D62 — kept for release 1 only, nothing writes it any more,
  change-flowdm-no-limits IS8), `SENDING_SETTINGS_VERSION` and
  `SENDING_MINIMUM_COMPATIBLE_SETTINGS_VERSION` (P95).
- `instagram-send-lane.schema.ts` / `.repository.ts` / `.service.ts` / `.util.ts` — `app.instagram_send_lanes`: four
  rows per account made at the pick; the turn, lease, box, the slow lane's day count and test claim and stored
  estimate (S29), the fast lane's `sending_count`, and the lane's **error stop** only. Guarded updates: a stronger stop
  wins; a turn is claimed only while the lane is not `working` and the ticket's turn is the lane's (never two turns);
  a release only by its own turn. A wake or an ended stop marks the slow, reply and broadcast lanes due now but leaves
  the fast lane with no `next_run_at` — it never takes a turn, so a `now()` there would read as a late lane for ever
  (fix-fast-lane-next-run F4). `InstagramSendLaneService` is the lane port of the connection (create, end login
  stops, stop), the channel account (stop, wake, active stop, the break's stop) and route 12 (wake).
  `wakeContactHeldMessages` (fix-instagram-automation-test-run SN7) wakes one contact's held messages after her
  conversation is released — or, with no contact (fix-instagram-access-wake F3), the account's due waiting fast
  messages (`not_before` null or ≤ now, oldest first, at most 20) after route 154's `on` ends a stop: the waiting fast
  tickets (`listWaitingFastMessages`) — for a contact, promoted out of `delayed` (`promoteInstagramSendFastMessages`,
  which answers the ones it did not promote) and only those re-added under their id; with no contact, none promoted
  (a `delayed` one waits for a hold or a limit and keeps its wait) and the lost or finished ones re-added under their
  id (`addMissingInstagramSendFastMessages`) — then the account's lane turns
  (`wakeLaneTurns`); it logs and never throws. A caller's `runInDatabaseSlot` wraps each database unit, never a
  queue call. Its callers (R14): route 161 and route 159's unassign / close (an after-commit task, run after the
  response) and the inbox upkeep's 24-hour idle release (outside its slot, with the release unit's scope). Route
  154's `on` answer that ended a stop calls it with no contact (IA3, F3).
  `markIdleLaneDue` (fix-instagram-automation-test-run SN1, D19) is the one "mark an idle lane due" write
  (`markIdleLanesDue`: only `ready` / `sleeping` with no stop and either no next run or asleep on a later message's
  time — `wait_reason` `not_before`, the 24-hour opening rule's held DM, fix-slow-lane-held-wake P-D1 — the repair's
  idle rule): after the
  commit of a slow or reply message due now the lane gets a new turn now and its ticket; a message dated later
  marks nothing (D28 — its own far `next_run_at` would hold back a message due now saved after it; the turn's
  `findEarliestWaitingNotBefore` or the repair takes it); a lane asleep on its box, gap, hour or day limit, `working`
  or `stopped` is never touched, so nothing is woken earlier than its turn; it logs and never throws.
  `wakeLaneTurns` marks every idle slow-queue lane due now with the same write before its wake (D18).
- `instagram-send-stop.schema.ts` / `.repository.ts` — `app.instagram_send_stops`: every stop that starts (lane or
  `all`; a stop group or a plan stop), its end and by what. 90 days (WC-53). The next stop of the same group on a
  lane (the ladder's next step) ends that lane's open row the moment its own row starts (`test`), so a lane holds at
  most one open row per group; the owners' `long_stop` email reads touching rows of one group as one stop
  (fix-stop-history-replace).
- `instagram-send-minute-count.schema.ts` / `.repository.ts` — gate 2's minute counts per account and group.
- `message-month-count.schema.ts` / `.repository.ts` / `.service.ts` / `.cache.ts` — `app.message_month_counts`
  (shared, P43): per organization, month of its time zone and 16 slots — with `BILLING_PERIOD_COUNTERS_ENABLED`,
  billing's quota period instead (`readQuotaPeriod`, keyed by its start's UTC date, D41). A new period's first read
  or add carries in once what its key's `carry` names (`carryPreviousPeriodInto`; the service picks it from billing's
  `source` and `hadSubscription`, the repository decides nothing about billing):
  - **`previous_period`** — a **subscription** period (the cutover, a trial converting to paid, Free → subscribing, an
    anchor change) takes the slots of the stored period in force just before — the one counted into last (latest
    `updated_at`), not the latest-starting one, so a re-subscribe after a cancel at once takes the Free window's count,
    never the cancelled paid one (BP3, D24) — unless a full period (one month from its start)
    has passed since that previous period began — then it starts at 0.
  - **`calendar_month`** — the Free signup window of an organization that **never subscribed** (a checkout that
    expired unpaid, `INCOMPLETE_EXPIRED`, never subscribed — D70) takes only the
    pre-switch calendar-month row (the 1st of the month the window starts in), once: the switch-on cutover (D8). It stops
    for good once any period row off the 1st exists, so a later window never takes a calendar row.
  - **`none`** — the Free window an **ended** subscription (`CANCELED`, `PAUSED`) falls back to
    takes nothing (D68): cancelled at period end it starts at 0, cancelled at once it keeps the Free rows it had before
    subscribing, never the paid count.

  A plain roll-forward never carries; a give-back still lands in its claim's period (D42). The service is the month's
  period read, the month add (tombstones the copy after commit; TTL-only with `BILLING_PERIOD_COUNTERS_ENABLED`, R6) and route 64's read through the 10-second
  Redis copy `app:message_month_count:<organization>`.
  The month is counted, never limited (change-flowdm-no-limits K6, IS1–IS4): no plan limit is read, the claim takes no
  month lock and answers no `month_limit` / `month_busy`, nothing starts `plan_limit` and there are no 80 % / 100 %
  notices. `workers/message-month-notice-check.constants.ts` keeps only the old backup check's job name, so the intake
  worker answers a job left from the removed scheduler `{ skipped: true }` (release 1 only, NT3, D34).
- `workers/instagram-owner-problem-email.*` — the owners' problem emails (WC-57, R53): every minute on the intake
  queue, the stops that came due (a block, a connection, message access, plan ended or switched off at once; any
  other stop after an hour) told once per account and kind in 6 hours (`automation.stopped`, `data.problem`), and
  one team email grouping them by kind.
- `instagram-send-day-count.schema.ts` / `.repository.ts` — one account's results of its organization's day (S8):
  route 63's "today" line.
- `sending-state.schema.ts` / `.repository.ts` / `.service.ts` — `app.sending_states`, the one tenantless row (P16):
  the environment id, the settings versions, the all-accounts stop and Meta's app-level usage (S13); the app-limit
  sighting keeps its organization (`app_limit_organization_id`, fix-dm-engine-hardening R17, SN9). Readable and
  writable only under `MAINTENANCE_SCOPE.SENDING_STATE`. `checkSending` / `mayTakeTickets` answer whether this server
  may send; `prepareDatabase` creates the row through `pnpm ops:sending-state`.
- `instagram-sending.{service,controller,routes,serializer,types}.ts` — routes 63–64. Route 63's later parts (waiting
  counts, chat-closed lines, last broadcast / past comments / retry) come through `InstagramSendingStatusSources`.
- `instagram-send-access.service.ts` — `InstagramSendAccessService` (SN22, SN23; R20): the account's send access (its
  keys, Instagram user id, the connection's usage key and business id, the encrypted token, whether a call may go),
  the pace before a Meta call from the connection's usage (`readConnectionUsage` over the account's and the
  business's entries — a business-wide 95 % holds every account of the connection, S13) and the connection's usage
  recorder for the call. The lanes keep no usage of their own.
- `instagram-attachment/` — the nested [Instagram attachments](instagram-attachment/instagram-attachment.overview.md).
- `queues/` — `instagram-send-slow` (one ticket per lane turn of `slow`, `reply`, `broadcast`; job id
  `<lane>-<cha_…>-<turn>`, a broadcast turn at priority 10) and `instagram-send-fast` (one ticket per fast message,
  `fast-<igm_…>-<tries>`, a reopened one's `fast-<igm_…>-r<asks>-<tries>` whatever the flags), and `instagram-tasks` (the jobs around sending, each owner's job name — the account's set-up,
  subscription check and starter-question sync since R40, `../instagram-account/`; `enqueueInstagramTask` takes an
  optional delay for a retry or a spread), all family `instagram` — run in the existing `worker` service, no service of
  their own (P140). Ids only, one attempt per ticket, no rate limiter, never paused by the
  Instagram circuit.
- `workers/` — one plain worker per queue (`isEnabled: env.SENDING_ENABLED`) and `instagram-send-ticket.processor.ts`:
  every ticket asks `mayTakeTickets` first (a task only when it calls Meta) and goes back a minute later, no try used,
  when the server may not send; every unit of work runs in a slot of the process's **Instagram database limiter**
  (`WORKER_INSTAGRAM_DATABASE_SLOTS`, the budget counts it once per process); a ticket with no slot within 2 s goes
  back, no try used (AC-17.20). The work is `appDomain.instagramSendWork` (`InstagramLaneTurnWork`,
  `InstagramFastMessageWork`, `InstagramTaskHandler`s): the send core for the two send queues (R42), the task
  handlers from R40, R41, R46 — a ticket for missing work is logged and finished, no row touched.
- **The task split (S19, R46):** the Meta-calling tasks ride `instagram-tasks` (behind the sending gate,
  `WORKER_CONCURRENCY_INSTAGRAM_TASKS`, at most `INSTAGRAM_TASKS_PER_ORGANIZATION_MAX` of one organization per
  process); the database-heavy ones — `contact-bulk-action`, `segment-count`, `broadcast-audience`,
  `retry-failed` — ride `instagram-database-tasks` (`queues/instagram-database-tasks.queue.ts`, its job input may
  carry a list of ids or a filter; `WORKER_CONCURRENCY_INSTAGRAM_DATABASE_TASKS`, at most
  `INSTAGRAM_DATABASE_TASKS_PER_ORGANIZATION_MAX` per organization, on with sending off). A handler on the queue of
  the other kind is dead-lettered; an organization at its cap gets its ticket back 2 s later, no try used. The
  handlers are wired in `app.tasks.ts` (contacts and broadcasts are channel-neutral, so their processors live in
  their own `workers/` and are wrapped there); this folder's own are `workers/instagram-retry-failed.processor.ts`
  and `workers/instagram-attachment-upload.processor.ts`.
- `instagram-send-core.service.ts` — `InstagramSendCoreService` (R42, SNC3, SNC4, SNC7): the work behind the
  lane-turn and fast tickets — the turn's claim (or, with its stop over, a test turn under the account's one test
  claim), the account's holds and the all-accounts stop, the pace (95 % → no call, 80 % → boxes doubled), gate 1, the
  claim, the file, the Meta call outside any unit, the group, Meta's id commit and the one result save retried inside
  the send (a deadlock or lock timeout 3 times for the save; a lost database — a dropped connection or the database
  context's cause-less `ServiceUnavailableError` — after 1, 2, 4, 8 s for both, R21; then the message stays `sending`
  for the repair, D17),
  the stops (lanes by ladder — a group of lanes stopped by one answer shares one time, at the step of the group's
  highest `stop_count` of that reason, fix-too-fast-group-ladder —, the connection's break on 190, the account's break, the app limit, "in a row" from the
  attempts — and an automation's 5 refused texts in a row, `bad_text`, stop it through `automationStopPort` and tell
  its owners, R54), the test's end and half speed, the next tickets. Each lane's own rules plug in through
  `InstagramSendLaneRules` (R43–R45; the fast lane's `checkFastMessage` before its claim, R44); a lane without rules
  sends nothing. A test that says nothing about the
  account (that person, that text) tests again up to 3 turns (`testMaxTurns`), then the stop waits its time again.
  **The fence** (fix-dm-engine-hardening R8, § 6.A SNM1–SNM7, behind `SEND_FENCE_ENABLED`): duplicate net 3 first
  (`settleProvenResend` — an earlier call's held echo proves the message `sent`, never sent again); the lane's
  composition (its reads) and the file's upload **before** the claim, so no lease runs while they wait; a message that
  can never go is skipped from `waiting`; then one leased claim (`runLeasedClaim`,
  `src/infrastructure/queue/worker-runtime/leased-claim.util.ts`) whose commit also runs the composition's
  `claimStep` (her erasure, the automation or broadcast gone, the reply lane's line and `waiting_count`) and writes
  the attempt with `call_started_at` and the payload fingerprint; the lease is checked right before the call (run out
  → no call, back to `waiting`); Meta's id is written first in its own unfenced commit
  (`recordProviderMessageId`, duplicate net 1), and the result save is fenced by the attempt's start. **The deploy
  drain** (R9, K6, SNM8): a worker whose shutdown began takes no ticket (back at once) and no claim (`draining`); the
  call and its save run as started work (`startWorkUnlessDraining`,
  `src/infrastructure/queue/worker-runtime/worker-drain.util.ts`) that the shutdown awaits before its pools close,
  and a claim whose call had not started when the shutdown began goes back to `waiting`, its counts given back — so a
  deploy leaves no `unknown` for a call that never started (AC-7). With the flag
  off the old order stands (claim, compose, the claim step in its own unit, upload, call, one save); an error
  thrown while that upload step prepares the file (a database read or write, the file lookup, a non-Meta upload
  error) is a sure "not sent" — the message is settled `never_connected` at once, back to `waiting` with its counts
  given back, never left `sending` for the repair to call `unknown` (fix-never-connected-retry-and-attachment-claim).
  Either way, an upload Meta refuses with a stop answer (613 `too_fast`, 190 `login_expired`, …) starts the same stop
  a refused DM starts: the outcome is decided once and its stop applied, the message back to `waiting` with no try used;
  an upload that never reached Meta (`never_connected`) waits as a sure "not sent", no try; any other refusal is
  `attachment`, a used try of 3 (fix-attachment-upload-stop).
- **Sending fairness** (fix-dm-engine-hardening R17 § 6 SN6–SN10, SN13, R18 K5, K8; all behind
  `FAIR_SENDING_ENABLED`, read at call time; numbers in `FAIR_SENDING_SETTINGS`): **admission before enqueue** — a fast
  ticket refused for want of a place (`fast_busy`) finishes and leaves its message `waiting` (parked, no 500 ms loop);
  each fast send that settles wakes the organization's 2 oldest parked messages (`listParkedFastMessages`,
  `addMissingInstagramSendFastMessages`); her other message (`person_busy`) waits a
  full-jitter ≤ 2 s. **Gate 1** is the atomic semaphore: its refusal is a hint, so the claim goes on and Postgres's
  gate 2 decides; a refused claim or a give-back removes its place. **A sure "not sent"** (`never_connected`) adds to
  `connection_failures` and waits `computeBackoffDelayMilliseconds` (5 s doubling, full jitter, ≤ 10 min), never past her
  chat window less 15 minutes (a private reply: its comment's 7 days less 30 minutes) — past it, the lane's fallback
  applies at once. With the flag off it waits 5 · 15 · 60 s by the same `connection_failures` (counted either
  way; `tries` never moves for it — fix-never-connected-retry-and-attachment-claim). **The app limit is the
  organization's** (K7): Meta's code 4 stops every lane of that organization's
  accounts as `too_fast` for the 15 · 30 · 60-minute ladder (`startOrganizationLaneStop`); a second, different
  organization within 5 minutes starts the all-accounts stop. **One owned account test** (D18, D19): only the lane
  holding `testing_lane` ends it; an idle lane taking it hands it on at once, never pushing the stop back — this one
  rule holds whatever the flag (fix-idle-lane-test-loop: the old flag-off 60 s push back let an empty broadcast lane
  hold a fast or slow lane's too fast stop forever); a lane meeting
  another's test parks (no 30 s poll); every test end wakes the account's held lanes that have work, and
  `repair-lost-turns` wakes them too once the test is free (WC-15) — a stopped lane is no longer re-ticketed just
  because its stop ended, and this too holds whatever the flag (fix-idle-lane-test-loop: with the flag off the
  repair's late-lane pass brings it back once a minute, never an at-once re-ticket loop). **Organization first** (K12): a deleted, suspended or erased organization's lanes are held
  stopped and no duty wakes them. **Database slots by class** (K5): a step after the claim takes the `result` class,
  the repair duties `repair`, claims `claim`, intake `intake`. **A Meta circuit per class** (K8): sends, reads and
  token calls trip apart.
- `instagram-slow-lane.service.ts` — `InstagramSlowLaneRules` (R43, WC-5): opening DMs as private replies, one per
  box (3600 ÷ the opening hour limit — 600, ≤ 700, 150 for a new account's 7 days; doubled at half speed or Meta's
  80 %) at a random millisecond, at least 1.5 s apart (`box_start`, `last_sent_at`, `pick_count` written in the
  release); the pick mixes new (under 60 min, newest first) and old (oldest first) comments 4 : 1 (3 : 2 under 12 h
  left), checks each again (expired, erased, opted out, excluded → ended with the engine told; window open → moved to
  the fast lane with its ticket; an opening to her in the last 24 h → `not_before` + 24 h, D8). Her opening is a
  hello or any private reply — a no-hello run's first step too (`isInstagramOpeningDirectMessage`,
  fix-private-reply-person-gap).
- `instagram-reply-lane.service.ts` — `InstagramReplyLaneRules` (R43, WC-6): hides and "Reply like a person" OFF
  replies at once (a hide only after its reply ended), ON replies at their automation's hashed box second (10–100 an
  hour) and 20 s after the account's last ON reply — an hour limit of `0` ("no cap", change-automation-lifecycle AL7)
  has no box: the 20 s gap alone, 40 s at half speed or Meta's 80 %; the line never the last one (only the first without
  `multiple_public_reply_lines` — its own port `canUseMultiplePublicReplyLines`, so Free rotates its lines while its
  replies go as OFF, change-flowdm-no-limits IS10; `reply_like_person` decides the pacing only, D57),
  `@username` first; the reply state's box, line and waiting count; a sent reply's text goes with its result to the
  run's comment log (`sentText`, fix-instagram-automation-test-run AR2). The 500 trim is the repair's (R47).
- `instagram-fast-lane.service.ts` — `InstagramFastLaneRules` (R44, WC-7): every message after the opening, one
  ticket `fast-<igm_…>-<tries>` per message at its `not_before` (the message service adds it after the save's commit:
  a random 500–2,000 ms, the PRO extra delay on her event's first answer cut at 25 s, at once after a follow check).
  Before the claim: gone / opted out / excluded → `skipped`; a Live private reply over 240 min → `expired` ·
  `live_ended`; a nudge she answered → `cancelled` · `answered`; her window closed (24 h − 15 min) → a comment's DM
  back to the slow lane, a Live comment's DM to a private reply, anything else `skipped` · `window_closed`. The
  claim takes her contact `NO KEY UPDATE SKIP LOCKED` and one of hers `sending` at a time (else back in 1 s), the
  account's 20 `sending` (`sending_count`, − 1 in the result save), 5 audio and the organization's 25 (S21; else back
  in 500 ms). The follow check reads `is_user_follow_business` (2 tries, the second after 2–5 s, then "following").
  Buttons carry `<aut_…>::<run_…>::<igm_…>`; `InstagramOutgoingMessageService.markTappedMessageSent` proves an `unknown`
  message `sent` (the intake calls it, R38) — and, like every late proof, reports it to its run, the broadcast
  recipient, her thread and `dms_sent` once (fix-instagram-automation-test-run SN4). A run waiting for `any` at that
  step moves on, so her tap is never taken as a reason to send it again (fix-late-send-proof B1, B2). An echo is
  matched within its window counted back from the echo's own time, not when the intake takes it (B3). A late echo of a step her next action re-opened to `waiting` settles that row `sent` — the re-ask is not sent and the echo is never an owner message (fix-unknown-question-reask B5). "Seen" after a reply is not sent (P36 keeps `mark_seen` off, P412).
- `instagram-broadcast-lane.service.ts` — `InstagramBroadcastLaneRules` (R45, WC-8): broadcast messages (PRO) one per
  box of the broadcast hour limit (600, ≤ 2,000; 3600 ÷ limit, a random second, ≥ 1.5 s apart, ×2 at half speed or
  Meta's 80 %), her window closing soonest first across the account's broadcasts, at most 5 picks a turn. Checks
  again before each send: the broadcast no longer active → message `cancelled`, recipient `skipped`, both
  `broadcast_cancelled`; gone / opted out / excluded / window closed → `skipped`; message 1 within 24 h of her last
  broadcast → `recent_broadcast`; her hour full → `not_before` + 5 min. The claim takes her contact skip locked; gate 2
  counts the `broadcast` group, the month counts it as a DM (P3; counted, never limited — change-flowdm-no-limits). The result
  save moves her `last_broadcast_at` (`sent` or `unknown`), the recipient and message N + 1. Too fast here stops only
  this lane for twice the time (Meta's too); the slow or fast lane's too fast holds it too. Buttons carry
  `<brc_…>::<igm_…>` (`broadcast-recipient-button-payload.util.ts`, read by intake R38).
- `instagram-send-compose.service.ts` — a run DM's Meta call composed at the last moment
  (`instagram-outgoing-message/instagram-outgoing-message-compose.util.ts`: the hello, follow ask, email / phone questions as plain text
  (Meta disabled its email / phone buttons on 5 Oct 2026 — fix-meta-unified-login F2) and default texts, each list kind, `{name}`); `callWithCommentCheck` reads a maybe-gone comment
  once before `deleted_comment` (§33.7). The follow ask's profile button opens the **sending account's** stored
  Instagram `username` as stored (its `app.instagram_accounts` row, read in the same unit), never its display name
  `@<username>` (fix-profile-button-link R2, R5). The fast lane (R44) composes its DMs here too; `composeBroadcastMessage` the
  broadcast lane's (R45: the broadcast's message N as a list message, a normal DM to her id, no tag). A card's
  picture goes as Meta's generic template `image_url`: the upload domain's `findUsableMessageFile` presigned GET
  (15 min), read at send time by both compose paths; an upload no longer usable or not an image logs
  `instagram_send.card_image_unusable` and the card goes without it (feat-automation-messages AS5, M-D22).
  `card_images` stays on `APP_UNTESTED_META_FEATURES` until the owner's real send (M-D11).
  Owner-typed `http(s)` URLs (text buttons, the hello's link buttons, card links — never the profile button) go out as
  `<LINK_REDIRECT_BASE_URL>/l/<code>` while that variable is set: the links are upserted per (message, slot) before the
  call, so a retry keeps its codes (A4 TL4, TL5 — `tracked-link/`). The composer also hands over what the message
  sends beyond its text — the buttons, quick replies or cards with the drawn version and the owner's original URLs
  (never `/l/…`) — as the composition's `content`; the result save writes it to the inbox message's `sent_content`
  (A4 IX1, IX2 — the outgoing row still keeps no text, D53)
- `instagram-send-pace.util.ts` — the boxes, the mix, the reply box second and the line pick (pure).
- `instagram-send-gate.service.ts` — gate 1 (an advisory Redis sorted set per account and count group, 100 ms, skipped
  30 s after 3 timeouts; with `FAIR_SENDING_ENABLED` an atomic semaphore on its own key `app:instagram_send_gate_slot:…`
  through `redis-semaphore.util.ts` — `claimGateOne` / `giveBackGateOne`, fix-dm-engine-hardening SN7) and the claim's
  **one commit**: the lane row locked, gate 2 over the 61 minute rows, her hour,
  the adds (the month's one of 16 slots — counted only, never checked against a limit, change-flowdm-no-limits IS1),
  `sending`, the attempt.
- `instagram-send-error.util.ts` — Meta's answer → its one group (the code table `INSTAGRAM_SEND_ERROR_CODE_GROUPS` in
  the settings file) → the message's outcome and the stop it starts. Meta's 100 / 2534037 (another app or its
  Business Agent owns her chat) is its own group and skipped reason `conversation_owned_elsewhere` (feat-never-silent
  RG1); the send core then moves the account's `routing_owned_elsewhere_at` through its `routingPort` (RG3).
- **The plan change and the month wake** (R52, WC-37, WC-38): `events/instagram-plan-change.event-handlers.ts` turns
  billing's `subscription.plan_state_changed` into one `plan-change` task on `instagram-database-tasks` (job id
  `plan-change-<org>-<change>-<key>` — the plan-state check's findings carry their key, so a repeat is dropped);
  `workers/instagram-plan-change.processor.ts` (also the `month-wake` job) puts the accounts' plan stops in line with
  the plan through `ChannelAccountService.applyOrganizationPlanStops` (every live account takes the organization's own
  stop — `plan_ended`, else none; no account is held over a count and no `plan_limit` is derived, so a stored
  `plan_downgrade` or `plan_limit` ends — change-flowdm-no-limits CA3, IS3; the job's `keptChannelAccountPublicIds`
  stays in its schema one release, written `null` and ignored, IS9), on a move down or a trial end cancels the scheduled and waiting
  broadcasts and fails the unfinished past-comment reads (`plan_feature_off`) when the new plan lacks the switch, tells
  the billing people once "Moved to Free: email and phone steps are off in N automations" when the new plan lacks
  either ask (`subscription.updated`, key `plan-moved-down:<plan>:<day>`; R58, AC-23.8), then
  wakes the accounts whose stop ended (a stop holds, none does not — change-flowdm-no-limits IS7), spread over 5 minutes. `workers/instagram-sending-repair.*` — the repair
  queue `instagram-sending-repair` (SN6, one repeat job per duty; the nineteen every-minute repairs — R47's twelve with feat-instagram-inbox R11's inbox upkeep, fix-dm-engine-hardening's five and change-instagram-ux-polish R3's mention text repair and R4's reply settle, spread over seconds 0–54 at 3 s apart (fix-instagram-pipeline-tuning T2) — and R48's watches beside them): `repair-month-wake` every minute
  (release 1 only: every organization still holding `plan_limit`, any day of the month — it drains the stops nothing
  writes any more, change-flowdm-no-limits IS6) and `repair-plan-stops` every
  15 minutes (organizations still holding `plan_ended`, then — release 1 only — those still held by the old account
  cap's `plan_downgrade`, each reason its own keyset pages in one budget; change-flowdm-no-limits IS12, D27), each
  adding one task per organization. The queue runs
  `INSTAGRAM_SENDING_REPAIR_CONCURRENCY` (25 — one place per duty, so a 40 s round never holds another back) duties
  at once, every database unit of a duty in a slot of the `instagram-database` limiter (R48 — so the queue adds no
  Postgres demand of its own).
- **The watches (ROUTE row R48)** — `workers/instagram-sending-watch.*` on the repair queue, over
  `InstagramSendingWatchService` and `InstagramSendingWatchRepository` (the cross-organization reads, retention
  context): `outage-check` every 10 s (`everyMilliseconds`, WC-22 — 30 % bad of ≥ 50 calls in 30 s, or 30 % of the
  active accounts in a down stop → the all-accounts `instagram_down` stop 5 · 10 · 20 · 40 min on `app.sending_states`;
  the all-stop count back to 0 after 24 quiet hours; the late-lane gauge for readiness), `live-check` every minute
  (WC-16 — `GET /<account>/live_media`, then the waiting Live replies of a Live off air or older than 240 min end
  `expired` · `live_ended` and the Live's `live_ended_at` is saved) and `waiting-estimate` every 10 min (WC-24, S29 —
  `computeInstagramWaitingEstimate`, plan §12.3, written to the slow lane's `estimate_*`). A down stop is tested with a
  read-only profile read first (`probeAccount`, plan §33.5 rule 2) — on the fast lane too since R62. After an
  all-accounts stop (R62, plan §33.6 rules 2–3) the first lane or fast message that wakes takes the one test
  (`SendingStateService.claimAllAccountsTest`, `testing_lane` on the row; an `instagram_down` stop reads the profile
  first); a good test sets `all_release_started_at` and each lane goes back at its own place in the next 5 minutes
  (`allAccountsReleaseAt`) at half speed for an hour; a bad test starts the stop again one step longer, an unclear one
  the same step. Two watches run in each worker process, not on the
  schedule (worker-changes note 6): the clock against Postgres every minute (`worker-clock-watch.ts` — over 2 s and
  `mayTakeTickets` refuses, WC-23) and the "Redis lost" watch every 10 s (`worker-redis-watch.ts` — schedules
  re-registered and gate 1 rebuilt from the minute counts under one lock, WC-21). Readiness's `sending` part adds the
  clock skew, the repair queue's last round and the late lanes (SNC9).
- **The synthetic DM canary (fix-dm-engine-hardening R8b, D36, WC-2)** — `instagram-canary.util.ts` holds the one
  dry-run decision: `isInstagramCanaryOrganization` (the message's organization is
  `INSTAGRAM_CANARY_ORGANIZATION_PUBLIC_ID`), asked by the send core before every Meta call (`callMeta` answers a
  synthetic `mid.canary.<uuid>` and records no Meta usage) and every file upload (text only). `InstagramCanaryService`
  (`instagram-canary.service.ts`, reads in `instagram-canary.repository.ts`) runs as `canary-pass` on the repair queue
  every 10 minutes while `BACKLOG_ALERTS_ENABLED` is on (the canary organization is resolved inside the pass's job-scoped
  read — `findTarget` joins `tenancy.organizations` — never by a context-free lookup): the previous pass's message `sent` with a `mid.canary.` id on
  the message and its attempt → `instagram_canary_last_pass_timestamp_seconds`; then a synthetic DM on the canary
  contact (`recordInboundContactEvent`, as intake) and the engine's `handleDirectMessage` start the next run, whose
  message goes the normal way (port → fast ticket → claim → send → save). The run-through-expiry check waits for ROUTE
  row R13's `endRun()` (deferred; it never blocks a pass). Setup and the alert: the observability runbook.
- `seed/` — four lanes per seeded account, an ended stop, this minute's and this month's counts.

## Rules

- **Postgres decides** (P32): every count and stop is a row; Redis holds only the meter's 10-second copy. Route 63 has
  no copy (P306): its writers are too many to tombstone, and the day-count row makes it a few indexed rows.
- **The pause, the suspend and the plan stop are the channel account's** (P99): the lanes carry no copy; a turn reads
  them. A plan stop on the account and an error stop on a lane both hold, and both must end.
- **Sending is off unless switched on and matched** (SN7, D20): `SENDING_ENABLED` (default `false`) and
  `SENDING_ENVIRONMENT_ID` equal to the row's `environment_id`; a server older than the row's minimum compatible
  settings version takes no tickets, an older but compatible one does (P95). The fenced send is an incompatible
  release (R10, SN12): with `SEND_FENCE_ENABLED` a server's versions are both `SEND_FENCE_SETTINGS_VERSION` (2), off
  they stay 1 (`readSendingSettingsVersions`) — so once a fenced server wrote its version, a server without the fence
  takes no tickets until the minimum is lowered (`docs/deployment/runbooks/rollback-deploy.md` › Rolling back across
  the send fence).
- **A lane step joins its caller's unit of work** (the pick, the disconnect, the swap commit with it); a wake runs after
  commit.
- **Meta's usage is the connection's** (P51, SN23): every Meta call of this sub-domain reads its pace through
  `InstagramSendAccessService` first and passes the connection's recorder; `wait` means no call before `waitUntil`.
- **No piece sends twice** (D17): only the claim moves a message to `sending`; a timeout or a cut call saves `unknown`,
  never sent again by itself; a stop never fails a DM — it goes back to `waiting`, no try used, its counts given back.

`src/domains/app/sub-domains/instagram-webhook/`

# Instagram webhook

Parent: [App](../../app.overview.md)

## Purpose

Meta's Instagram webhook for the app domain (feat-instagram-dm-sending routes-final § 5, WH1): Meta
checks the subscription (route 60) and delivers the eight subscribed fields — comments, Live comments,
messages, postbacks, referrals, reactions (route 61) — at the Instagram object's own Meta webhook
path, `/social/channel-connections/meta/webhooks/instagram` (P53); the receiver **saves only**: each
event once, before Meta gets its answer (keys first, then the events of only the new keys, the 8-day
replay guard — through 5.B's store function). Intake then turns the saved events into contact
updates, automation runs and waiting messages; the team reads what arrived and what happened to each
(route 62).

Flow: receiver → keys → events → intake per kind (ROUTE row R38): three jobs per account by kind
group — `intake-messages`, `intake-live`, `intake-comments` — plus the tag-event job, deciding and
saving only through the inbound seam (WH27: contacts' `recordInboundContactEvent`, the run engine's
entry points with normalized kinds) → sub-domain 6 sends.

Built: the nested `instagram-webhook-event/` — the day-split events and their key table, route 62
(R16) — and, at this folder root, the receiver (routes 60–61, R17; launch R13), intake per kind and
the tag intake (R38) with the stuck-event pick-up — its 1-minute pass and the hourly retry of a
`failed` event (R39) — and the missed-comment look: a 30-minute sweep, one look per watched account
and the full pass after an outage (R39, WH17); with `SCALED_SWEEPS_ENABLED` the every-minute due-date
sweep `repair-missed-comment-sweep` instead (fix-dm-engine-hardening R14, WC-14: every account by its
`next_comment_check_at`, no 5,000 cap, a webhook gap bringing a busy account forward, the look held to
20 % of the connection's calls). A watched post Meta says no longer exists (code 100 / subcode 33) is marked
gone (`app.instagram_media.unavailable_at`, the health evaluation's `post_unavailable` fact) and read again
only every 6 hours (`INSTAGRAM_GONE_POST_RECHECK_HOURS`); a good read clears it and returns it to the 30-minute
round (feat-instagram-collabs-and-media WK1, WK2). The root holds no table of its own and writes the events only through the nested sub-domain's
service.

## Layout

- `instagram-webhook.routes.ts` — the routes plugin mounted by `app.routes.ts`: route 60
  (`GET /social/channel-connections/meta/webhooks/instagram`), route 61 (`POST` on the same path, in
  its own encapsulated context with the signature hook and JSON-only parsing, no per-IP cap of its
  own and `overloadShedLast`) and the nested `instagram-webhook-event.routes.ts` (route 62)
- `instagram-webhook.controller.ts` — the two handlers; both answer `200 text/plain` (the echoed
  challenge, `OK`) with `raw_response`
- `instagram-webhook.service.ts` — the subscription check (WH4) and the save of a delivery (WH9):
  the store unit capped at 3 s (`INSTAGRAM_WEBHOOK_STORE_TIMEOUT_MS`, WH2), a read receipt without its
  message id and our own echoes dropped (the `InstagramOwnSentMessageLookup` port — sub-domain 6's
  `InstagramOutgoingMessageService.findOwnSentMessageIds`, wired since ROUTE row R19 — a Postgres lookup of
  the echo's `mid` in `app.instagram_outgoing_messages`, P62), the rest handed to `InstagramWebhookEventService.recordReceivedEvents`
- `instagram-webhook-ingress.plugin.ts` — `X-Hub-Signature-256` over the raw body with the Meta app
  secret (channel-connection's `readMetaWebhookSettings`, WHC3) before anything is parsed (WH4): a
  request without the header is refused before its body is read, and the verified bytes are parsed
  only after the check (D53); each refused signature is counted against the per-IP cap of unsigned
  traffic (`instagramWebhookUnsignedRateLimit`, 1,200 a minute, S9) — a validly signed one never;
  mirrors the Stripe receiver's plugin
- `instagram-webhook-event-classifier.util.ts` — the one pure classifier: each item's kind, key,
  skip reason, contact and time, `null` for a read receipt without the message id it read (WH8, the table
  in 5.A.10); a read receipt is `seen`, an unsend `unsent` and an edit `edit`, all `received` for the team
  inbox (feat-instagram-inbox R11)
- `instagram-webhook-event-dispatch.util.ts` — the inbound seam's map (WH27,
  `INSTAGRAM_INBOUND_EVENT_KIND_OF`: each saved kind → its `ChannelInboundEventKind`; `edit` and
  `unknown` never cross) and the one pure reader of a saved event (the person and the item's ids
  for contacts and the run engine); an unreadable payload is `InstagramWebhookEventPermanentError`.
  A message whose quick reply carries a broadcast button's `<brc_…>::<igm_…>` is read as the
  postback a button tap is — her broadcast's `taps`, never her reply (fix-broadcast-quick-reply-taps).
  `readInstagramTapPayload` is the one parser of our tap payloads (an automation's button, a broadcast's, a
  starter question) — the dispatch and the team inbox's typed `tap` share it (A4 IX5)
- `instagram-webhook-conversation-message.util.ts` — the intake's reading of a saved event into a team-inbox
  message; a button, starter or quick-reply tap keeps its raw payload (`tapPayload`, at most 1,000 characters —
  A4 IXC3)
- `instagram-webhook.dto.ts` — route 60's `hub.*` query and the delivery / entry shapes the service
  parses after the signature passed; `instagram-webhook.types.ts` (with
  `InstagramWebhookEventPermanentError`), `instagram-webhook.constants.ts`,
  `instagram-webhook-error.util.ts` (the three reasons, and the store-timeout `503`)
- `queues/instagram-webhook.queue.ts` (+ `.job.schema.ts`) — the intake queue: `intake-messages`,
  `intake-live`, `intake-comments` (`organizationPublicId`, `channelAccountPublicId`, `intakeKind`;
  deduplicated `intake-<kind>-<cha_…>` with `keepLastIfActive`, comments up to four slots — S11;
  priorities 1 · 1 · 5, 10 while over 500 comments wait) and `intake-tag-events`
  (`contactPublicIds`, 1–500; one contact at 5, deduplicated `intake-tag-events-<con_…>`, a bulk piece
  at 10); 5 attempts, exponential from 5 s with jitter
- `workers/instagram-webhook.worker.ts` — a **plain** worker (never provider-pausable, WH25), family
  `instagram`, `WORKER_CONCURRENCY_INSTAGRAM` job places, every unit of work in a slot of the
  process's Instagram database limiter (`instagram-database`, SN24), on while `isMetaConfigured()`;
  routes on `job.name`: `workers/instagram-webhook-intake.processor.ts` (a kind group's events,
  WH11–WH16), `workers/instagram-tag-event-intake.processor.ts` (WH15) and
  `workers/instagram-webhook-reclaim.processor.ts` (+ `.constants.ts`; the every-minute stuck-event
  pick-up: a waiting event over 1 minute old and not leased → its intake job; a `failed` event whose
  `next_attempt_at` is due → back to `received` with its tries from 0 while its trigger is under
  7 days old, else its retry time emptied — WH17, WH21; then every waiting `intake-comments` job
  at the comments' normal priority 5 added over `INSTAGRAM_COMMENT_INTAKE_AGE_MINUTES` (2) ago is
  raised to the messages' priority 1 at the head of its priority (`raiseAgedInstagramCommentIntakeJobs`
  in the queue file, BullMQ `changePriority` with `lifo`, P-D11 — raised jobs share priority 1's head
  score, so among themselves they order by job id, accepted), so a steady stream of DM and Live
  intake (priority 1) cannot starve comments; only the priority-5 band of the prioritized set is read
  (`ZRANGEBYSCORE` 5·2^32 to 6·2^32, add order), up to the first job younger than the cut-off; a
  flooded account's comment jobs (priority 10) wait `INSTAGRAM_FLOODED_COMMENT_INTAKE_AGE_MINUTES`
  (10), then go to the tail of priority 1, behind the DM jobs already waiting (fix-webhook-intake-load
  P-D7–P-D9, narrowing P-D12, under which they waited without end); `intake-tag-events` jobs are
  raised by the same bands and ages (a one-contact job at 5 after 2 minutes, a bulk change's piece at
  10 after 10), always to the tail of priority 1 (fix-tag-intake-ageing P-D2, P-D6 — TB-18: never
  raised before, a bulk change's tag events waited without end); a raise is logged by job id, a
  failed one logged and skipped, and a job that vanished or a worker took before its raise is a skip
  (debug), never a failure or a raise (P-D13) — fix-instagram-pipeline-tuning T3, P-D7, WC-2) and
  `workers/instagram-missed-comment-check.processor.ts` (+ `.constants.ts`; the 30-minute sweep
  `sweep-instagram-missed-comments`, WC-26 — off with `SCALED_SWEEPS_ENABLED`, when
  `runInstagramMissedCommentSweepDuty` runs as the repair duty `repair-missed-comment-sweep` on
  `instagram-sending-repair`: the gap pass, then the due-date queue over `app.instagram_accounts`
  claimed and moved on 30 minutes, each look added at once — fix-dm-engine-hardening R14, IA1–IA2; a
  not-connected account is claimed and moved on too but gets no look, so it no longer sits at the front of
  every run — fix-automation-leftovers L-D9)
- `workers/instagram-missed-comment-check.processor.ts` — also the `missed-comment-check` task on
  `instagram-tasks` (one account's look: its watched posts — the due ones for the round, every one
  for the full pass after two missed rounds — at most 25, comments of the last 7 days, newest first
  back to the last seen minus 10 minutes, one call a second, stopped at 80 % (round) / 60 % (full
  pass) Meta usage; saved through `recordReceivedEvents` with key `comment:<id>`; then one
  `intake-comments` job), `lookForMissedComments` (the full pass the subscription check asks for,
  R40's port) and intake's late comment time read (`createInstagramLateCommentTimeReader`, 3 s)
- `workers/instagram-past-comment-read.processor.ts` — the `automation-backfill-read` task on
  `instagram-tasks` (WC-41, R41): an automation's past-comments read — its post(s) (one post, a
  linked "next post", a `between` window's posts, the newest 50 with comments for "any post", an ad's
  post), each post's comments of the last 1–7 days (never older than 7 days minus 30 minutes) saved
  through `recordReceivedEvents` and handed to `intake-comments` at the low priority; 1 call a
  second, a 15-minute wait at 80 % Meta usage, Meta retried after 1, 5, 15, 60 minutes; the read's
  row through `AutomationBackfillService` (one read at a time per account); also the read queue
  `INSTAGRAM_PAST_COMMENT_READ_QUEUE` route 38 and the watch wake it with
- `workers/instagram-next-post-linking.processor.ts` — the `next-post-linking` task (WC-43, R41):
  one account's posts since its oldest waiting go-live, stored and offered to its waiting "my next
  post" automations oldest first, a linked post's missed-comment watch started; the enqueue the
  automations' 15-minute sweep calls
- `workers/instagram-contact-profile-read.processor.ts` — the `contact-profile` task on
  `instagram-tasks` (S11): a new contact's Instagram profile, read off intake at the lowest priority;
  her follow answer too when Meta said it (`is_user_follow_business` true / false, saved with
  `follow_checked_at`; nothing when Meta said nothing — fix-instagram-automation-test-run CT1)
- [`instagram-webhook-event/`](instagram-webhook-event/instagram-webhook-event.overview.md) — the
  saved events and their keys, route 62 (`instagram-webhook-event.routes.ts`), the clean-up
- `__tests__/` — `integration/` (routes 60–62 over HTTP, the Stripe receiver still verifying) and
  `unit/` (the classifier, the DTOs, the plugin, the service, the dispatch, the queue, intake and tag
  intake — with fakes and against the database through the real run engine, two groups' jobs racing
  on one contact — the pick-up, the inbound-seam policy, and `events/worker/` for the worker)

## Key invariants

- **Signature first** (WH4, D53): route 61 declares no `schema.body`; a request without
  `x-hub-signature-256` is refused in a `preParsing` hook, before its body is read; for one that
  carries it the content-type parser only keeps the raw bytes (the shared raw-body registry, WH2,
  asked with the route that matched) and parses nothing. Nothing is parsed, looked up or stored
  before the HMAC passes — a wrongly signed 5 MB body costs one HMAC.
- **The per-IP cap counts unsigned traffic only** (S9, P97, AC-16.6): the route opts out of the
  global limiter (`INSTAGRAM_WEBHOOK_RATE_LIMIT` is `rateLimit: false`); the plugin counts each
  missing or wrong signature against `INSTAGRAM_WEBHOOK_UNSIGNED_RATE_LIMIT_OPTIONS` (`429` past
  1,200 a minute per IP), so a validly signed burst from Meta is never refused.
- **The UI sheds first** (S10, P97): route 61 is `overloadShedLast` — the overload guard sheds it
  only at twice each threshold (`OVERLOAD_SHED_LAST_FACTOR`). No pool of its own (WH2): the API and
  the workers already run in separate processes.
- **Saved once, before the answer; saved only** (WH9, P32): one account's entries of a delivery in
  batches of up to 250 events (`INSTAGRAM_WEBHOOK_STORE_BATCH_EVENTS`, fix-webhook-intake-load — one
  organization lookup, one unit and one multi-row key and event insert per batch, so a 1,000-entry
  delivery of one account answers in about a second, not a minute; a batch that fails with a data
  error is stored again entry by entry, P-D4); per batch one unit of work in the
  organization's `PRINCIPAL_SCOPE.VERIFIED` scope whose first statement caps each statement at 3 s
  (`statement_timeout`); the account's state; every item classified; a read receipt without its
  message id and our own echoes dropped; then 5.B's store function — the 8-day replay guard, the keys
  (`app.instagram_webhook_event_keys`, `ON CONFLICT DO NOTHING`), then only the new keys' events. A
  repeat delivery saves nothing; nothing is kept in Redis (no buffer, P32).
- **A messaging item marks the account** (P358): an entry with a messaging kind
  (`INSTAGRAM_MESSAGING_EVENT_KINDS` — messages, our own echoes included, postbacks, reactions, …; never a
  comment) writes the account's `messages_webhook_seen_at` in the same unit — at most hourly, and at once when the
  subscription check had flagged missing messaging webhooks, which it clears
  (`app.instagram_account.messages_webhook_restored`).
- **A hand-off notice marks the account** (feat-never-silent RG3): a Meta Business Agent notice (`admin_text`,
  `handoff_reason`) is still saved skipped `unsupported`, and in the same unit moves the account's
  `routing_owned_elsewhere_at` to its time and keeps its `last_handoff_reason` (an unknown value is `other`).
- **One lock order: the event keys, then the account row** (fix-store-lock-order): both marks above are written
  after the store function — its key locks (the key inserts' waits without `SCALED_SWEEPS_ENABLED`) and, when it
  stored a row, the account's last-event stamp — never before. Written
  first, a delivery holding the account row waited for a key another delivery of the same account held, while
  that one waited for the row at its last-event stamp: a deadlock (`40P01`) the in-request retry only hid.
- **One key order in every unit** (fix-lock-order-upkeep-keys): `insertNewKeys` inserts its rows sorted by key,
  then day (the comparator `lockEventKeys` sorts with), so with `SCALED_SWEEPS_ENABLED` off too, two units with
  the same keys — two deliveries, or a delivery and the missed-comment look — never insert them in opposite
  orders. One multi-row insert takes its rows in order and waits on another unit's uncommitted key.
- **The partition upkeep never holds a store unit up to its deadlock check** (fix-lock-order-upkeep-keys): it takes
  every lock up front against one deadline per try (a quarter of `deadlock_timeout`, 250 ms by default) and gives
  them all back past it, so a store unit that has read `tenancy.organizations` and then inserts into a time-split
  parent waits for it at most that long, and is never the one a deadlock check cancels.
- **A slow or absent Postgres is a failure Meta retries** (WH2, AC-16.5): a statement or lock wait
  cancelled by the unit's time is a `503` (`toInstagramWebhookStoreFailure`), a lost or refused
  connection the error handler's `503`, any other failure a `500` — never a `200`, so Meta delivers
  again and the next delivery saves normally.
- **A deadlock is tried once more, then a `503`** (fix-webhook-deadlock-answer, TB-27): a store batch
  (its organization lookup and its unit) that Postgres kills as a deadlock victim (`40P01`) or for a
  serialization failure (`40001`) — e.g. against the hourly partition upkeep — is run once more after
  100–199 ms (`INSTAGRAM_WEBHOOK_STORE_LOCK_RETRY_DELAY_MS`, the warn line
  `instagram.webhook.entry_store_lock_retry`); stored, the delivery answers `200`. Failing again, it is
  a `503` with `Retry-After: 1` (`instagram_webhook_store_lock_conflict`) — never the error handler's
  `409`, which tells Meta "conflict", not "try later".
- **One bad entry never costs the others theirs** (WH9, D53): every string of an entry — object keys
  and the event key included — is cleaned once, after the signature, of what Postgres refuses (NUL,
  lone surrogates: `cleanStorableJson`); an entry that still cannot be saved is logged
  (`instagram.webhook.entry_store_failed`), the delivery's other entries are saved, and then the
  first failure is thrown.
- **An entry the database refuses is given up, not retried forever** (fix-webhook-poison-entry): an
  entry whose own unit (a one-entry batch, or the per-entry retry) fails with SQLSTATE class `22`
  (data exception) or `23` (integrity constraint violation) would fail the same way on every
  redelivery, and about an hour of failed deliveries ends with Meta unsubscribing the account. It is
  given up — one `instagram.webhook.entry_store_refused` error line (place, Instagram user id, item
  count, SQLSTATE; never the payload), the `instagram_webhook_entry_store_refused_total` metric,
  `refusedEntryCount` — and never fails the delivery. Any other failure (a timeout, a full store, a
  lock conflict after its retry, Postgres down, a code bug) still fails it; with both, the other
  failure decides the answer.
- **The folder root owns no table** (WH1): every event and key row is written through
  `InstagramWebhookEventService`; the root never holds their SQL.
- **Finding the organization opens no other organization's data** (WH9, K5): the receiver resolves
  the account through instagram-account's SECURITY DEFINER resolver, then reads the account's state
  and saves under that organization's `PRINCIPAL_SCOPE.VERIFIED` scope (ledgered); intake runs
  under the job's organization scope; the cross-organization sweeps read ids only.
- **Which accounts' events are saved** (WH3): an account no team holds, or a revoked one — nothing
  (one log line and the `instagram_webhook_unknown_account_entries_total` metric); an `error`
  account's events are saved `received` (they wait in its stopped lanes); the automation switch off
  saves them `skipped` `automation_disabled`.
- **Kinds and keys** (WH8, 5.A.10): keys are per account; the account's own comment or Live comment
  is `skipped` `own_comment`; a hand-typed echo and a reaction are saved `received`; an edit, an unsend
  (`unsent`) and a read receipt (`seen`) are saved `received` and intake hands them to the team inbox only
  — never to contacts or an automation (feat-instagram-inbox R11); anything unknown is `skipped` `unsupported`; a click without `mid` keys on
  sender, time and a payload hash.
- **No audit entry, no `*_by_user_id`** — nobody signed in acts here (WH6, K6, K9); logs carry ids,
  kinds, keys, statuses and counts, never a payload or message text.
- **The intake hook** (WH5, S25): the app container wires `enqueueInstagramWebhookIntake` into
  `InstagramWebhookService`; after each batch's commit one intake job per kind group that got
  `received` events is added; the rows stay `received` (no `queued` update); a failed add is only
  logged (the stuck-event pick-up takes over).
- **Intake decides and saves, never sends** (WH12, AC-16.7): each event's writes are **one
  transaction** whose first statement locks her live contact `FOR UPDATE`, then marks the event
  final while it still waits (0 rows → another job did it: stop; an erase that held her went first,
  and the event starts her afresh, CT9); its messages are saved `waiting` through the engine and `ChannelSendingPort`.
- **Why an event started nothing** (fix-instagram-automation-test-run WH1, R10): when the engine (or
  the mention start) hands back an `ignoredReason`, the same transaction writes it as the event's
  `ignored_reason` after the engine (`recordEventIgnoredReason`) — the event stays `processed`,
  e.g. `once_per_day` for a keyword DM the same day, `once_per_story` for a second story reply,
  `once_per_post` for a second comment; route 62 shows it.
- **A mention Meta gave no text for** (fix-instagram-automation-test-run WH4, R15): the mention
  readers answer `null` when Meta's answer lacks `mentioned_media` / `mentioned_comment`, so the
  mention is stored `is_text_read: false` with no text (no username, so no contact and no run; the
  event stays `processed` with no `ignored_reason`).
- **Webhook hygiene** (fix-dm-engine-hardening R15, behind `SCALED_SWEEPS_ENABLED`): the flood
  count's window is closed — only her events received up to this one count (WH1); a done event
  keeps its masked payload 72 h (`payload_expires_at`; cleared by the hourly app clean-up, WC-17),
  and `pnpm ops:instagram-webhook:replay` (`workers/instagram-webhook-event-replay.processor.ts`,
  audited) sends the window's **skipped** events (except `erased` / `unsent` — those skips are final)
  still holding it, and its **failed** events (their body is kept, WH22), back to intake (WH4) — never a **processed** one (owner decision: the run
  engine's "already handled" check matches only a run's last event key, so a second pass could send
  a DM twice; its masked payload stays readable through route 62 for the 72 h); her unsend (`is_deleted`, kind
  `unsend`, key `unsend:<mid>`) ends the open runs her message last moved (`cancelled · unsent`,
  their waiting replies `cancelled · unsent`) — and when the unsend came first, its key keeps the
  message from starting anything for 24 h (`skipped unsent`, WH5); under her contact's lock an event
  whose Meta time is before her erasure (the `erased:<id>` key the erase writes) is `skipped erased`
  and never recreates her (WH6) — a mention whose writer Meta names too, with no mention row stored
  (change-instagram-ux-polish U-D21, U-D24); the store function takes a transaction-scoped advisory lock per
  key before its nearby-day look (WH7) and reads the received time from the database (WH9); the
  pick-up reads each group's oldest waiting event by an index skip scan and exports its age,
  `instagram_webhook_intake_oldest_waiting_seconds` (WH10).
- **Per conversation, and a fair store** (fix-dm-engine-hardening R19, behind `FAIR_SENDING_ENABLED`,
  read at each claim and each delivery): DM intake claims one head per **conversation** (account,
  contact; events without a contact are one conversation) instead of one per account — the oldest
  waiting message that no older waiting message of hers precedes and no run holds
  (`conversation_head`, probed through `idx_instagram_webhook_events_waiting_conversation`), so a
  stuck head holds back only her conversation and hers stay in order (WH2, WC-22). Her temporary
  failure releases her head as before, the job holds her conversation back for the rest of its run,
  takes the account's other conversations, then fails for its backoff retry (no follow-up beside
  it); the pick-up looks past a leased message head to another conversation waiting over a minute.
  Comments and Live are as before. The store (WH3, D20) resolves the organization first — the
  lookup in a slot of its own process-wide limiter (`instagram-webhook-organization-lookup`, as many
  slots as the store, no per-organization cap), so lookups waiting for store slots never hold more
  connections than that — then each store unit takes a slot of the process's store limiter — 8, at
  most a quarter of the HTTP pool (`DATABASE_POOL_MAX / 4`), **at most 2 per organization**
  (`INSTAGRAM_WEBHOOK_STORE_ORGANIZATION_SLOTS`), organizations in turn; a lookup or a unit still
  without its slot after 2 s is a `503` with `Retry-After` (Meta delivers again).
- **One lock order in every intake path** (WH26, P47 F5): her contact (`recordInboundContactEvent`'s
  upsert) → the automation → the runs — the comment, message, Live and tag paths alike; two groups'
  jobs racing on one contact never deadlock (the DB test races them).
- **Per kind group** (WH11): a failing comment holds back only the comment group; messages and Live
  keep strict order (the head, never skipped — messages per conversation with `FAIR_SENDING_ENABLED`,
  WH2); comments claim the oldest free row `SKIP LOCKED`, up to
  four jobs per account (S11). After 25 events a follow-up job.
- **Before the transaction, no lock held** (WH12 step 2): the account again (gone or `revoked` →
  `skipped account_disconnected`, the switch off → `skipped automation_disabled`; an `error` account
  is taken in, WH3), the flood count (more than 20 of her message events a minute → `skipped flood`,
  WH16; a stop word still opts her out), the owner's quiet time (an echo of hers in 6 hours that is
  not ours, WH10 — read inside a flood too), a commented post not stored yet (fail-open Meta read — its publish time for `between` and
  "next post", its row for the missed-comment watch; kept at R41, P315 — stored with its collab partners when the
  connection holds `pages_read_engagement`, read again without them if Meta refuses the expansion; it never marks a
  post gone, feat-instagram-collabs-and-media WK3), a late comment's time (R39's reader, failing open). A new contact's profile is a
  `contact-profile` task after the commit (S11).
- **A skipped event of hers still counts for her broadcast** (fix-instagram-automation-test-run WH3,
  D6): skipped `automation_disabled` or `flood` (and `account_disconnected`, should one reach the
  transaction), her tap's proof (`unknown` → `sent`), the broadcast's `taps`, her reply and her chat
  opening are recorded in the event's unit as for a processed event; no run starts and the event
  stays `skipped` with its reason. Skipped `erased`, `unsent` or `own_comment`, nothing is recorded.
- **Failures** (WH12): a deadlock or lock timeout retries the transaction 3 times; Postgres
  unreachable, or no worker database slot within the limiter's 2 s (contention, never the event's
  fault — fix-intake-slot-try), gives the claim back without a try, the 5th try included
  (`event_released_for_database` / `event_released_for_slot`); a refusal fails the event at once (no
  `next_attempt_at`); the 5th failed try fails it with `next_attempt_at` an hour later (the pick-up
  tries it again, R39); an earlier failure keeps the try and the group's job retries with backoff.
  Never paused by an Instagram outage (WH25).

## Lifecycle

```mermaid
stateDiagram-v2
    [*] --> verified: route 61 — X-Hub-Signature-256 over the raw body (400 / 429 / 503 otherwise)
    verified --> ignored: not JSON, object not instagram, unknown or revoked account, a read receipt without its message id, our own echo, over 8 days old — 200, nothing saved
    verified --> failed_answer: the store unit over 3 s or Postgres down — 503 / 500, nothing saved, Meta delivers again
    verified --> stored: each entry cleaned, its new keys, then each event once per account and key — received, or skipped with its reason
    stored --> handled: its kind group's intake job — claimed, checked, one transaction, marked processed / skipped
    stored --> stored: a failure before the 5th try — the lease ends, the job retries; Postgres down or no database slot — the claim goes back with its try, the job retries; or waiting over 1 minute and not leased — the pick-up adds the job again
    stored --> failed: the 5th failed try (next_attempt_at +1 h) or a refusal (none)
    failed --> stored: next_attempt_at due, while under 7 days — the pick-up's hourly retry (R39)
    [*] --> stored: a missed comment the look found — the same store function and key (R39)
    stored --> listed: route 62 — masked, newest first
    handled --> listed: route 62
    failed --> listed: route 62
    listed --> [*]: its day part dropped after 8 days (the partition upkeep, R49)
```

## Failure modes

- Route 60: a missing `hub.*` part or a challenge over 256 characters → `400 invalid_field`; a mode
  other than `subscribe` or a wrong token → `400 invalid_webhook_verify_token`; the setting unset →
  `503 instagram_webhook_not_configured`.
- Route 61: the Meta app secret unset → `503 instagram_webhook_not_configured`; the signature
  missing, malformed or wrong → `400 invalid_webhook_signature` (missing: before the body is read),
  or `429` once that address sent over 1,200 such requests a minute (validly signed ones are never
  counted); over 5 MB → `413`; not `application/json` → `415`; an entry whose store unit ran past
  3 s → `503`; an entry that found no store slot within 2 s (the store full, or with
  `FAIR_SENDING_ENABLED` its organization holding its 2 or the organization lookups' limiter full)
  → `503`; Postgres down → `503`; any other
  store failure → `500` — each after the other entries are saved (Meta delivers again).
- Route 62's are in the nested overview.
- Intake: a deadlock or lock timeout retries the transaction (3 times); Postgres unreachable, or no
  worker database slot within the limiter's 2 s (fix-intake-slot-try), gives the claim back without
  a try, the 5th try included; any other failure is retried by the group's job (5 attempts, from
  5 s) while only that group of that account waits; the 5th failure marks the event `failed` with
  `next_attempt_at`, a refusal at once without (a code, never payload text); an Instagram outage
  never pauses it; a lost job is re-added by the every-minute pick-up, which also raises a comment
  intake job at priority 5 waiting over 2 minutes to priority 1 (a flooded account's priority-10 job
  after 10 minutes, to the tail — fix-webhook-intake-load; a tag-intake job at 5 or 10 after the same
  times, always to the tail — fix-tag-intake-ageing) (a raise Redis refuses keeps the job's priority
  until the next minute). Nobody is told about a failed event — it shows
  in route 62 (D13).

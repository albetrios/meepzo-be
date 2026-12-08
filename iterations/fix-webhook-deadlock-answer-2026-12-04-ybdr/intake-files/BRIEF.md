# Brief — a webhook delivery that meets a deadlock is stored on a second try, else answered 503 (never 409)

## What changes

No screen changes. One backend fix in the Instagram webhook receiver (route 61):

1. **One quick retry.** A store batch (its organization lookup and its store unit) that Postgres
   kills as a deadlock victim (SQLSTATE `40P01`) or for a serialization failure (`40001`) is tried
   once more inside the same request, after a short random wait (100–200 ms). The whole unit rolled
   back, and the store is idempotent by event key, so the retry saves each event once. If it
   succeeds, the delivery answers `200` as usual.
2. **503, not 409.** If the retry meets the same error again, the delivery answers `503` with
   `Retry-After: 1` — the same answer as a store unit over its time (`57014` / `55P03`) — so Meta
   (and any sender) delivers it again. Never `409`.

## Why

Problem (bug fix process step 1).

**Proven — fake test TB-27** (fake-Instagram copy, meepzo-be on 3100, database `meepzo_ti`): at
00:37 UTC on 2026-12-04 the hourly partition upkeep (the first after midnight:
`app-partition-upkeep.completed`, `createdParts` 3, `droppedParts` 3) ran
`app.fn_manage_time_partitions`. Postgres log 00:37:01–02 UTC: 4 deadlocks (`40P01`) — the upkeep
(process 345444) held a lock on `app.instagram_webhook_events` and waited for an
`AccessExclusiveLock` on `tenancy.organizations` / `app.channel_accounts`, while the webhook store
held those and waited for the events table (the insert) or read them
(`app.resolve_organization_public_id_for_instagram_user`). Postgres killed the webhook side. Three
webhook POSTs answered **409** in that second (request ids `660ccd87-…`, `ae834729-…`,
`48c3cbc1-eaef-45a9-bc32-1d437a8cad22`); the last one logged `failedEntryCount` 1,
`storedEventCount` 0, `statusCode` 409 (`overnight-run/logs/test-copy-3100.log`, epoch ms
1796344622889). One real comment is lost when the sender does not retry, and a `409` tells Meta
"conflict", not "try again later".

Cause (step 2, read at `068cf836`):

- `instagram-webhook-error.util.ts:9` — `STORE_TIMEOUT_SQLSTATES` holds only `57014` and `55P03`;
  `toInstagramWebhookStoreFailure` (line 27) returns any other error unchanged.
- `shared/middlewares/core/error-handler.middleware.ts:631-632` — the error handler answers
  `40P01` / `40001` as `409 resourceBusy` (right for a team member's request, wrong for Meta).
- `instagram-webhook.service.ts:556-580` (`storeBatch`) — no retry for a deadlock: a one-entry batch
  fails at once; a bigger batch was retried entry by entry only because the deadlock looked like a
  data error (`isBatchRetriedPerEntry`).
- The lock order cannot change on the app side without touching the SQL function: the upkeep
  takes the parent, then the referenced tables (a dropped part's foreign keys need an
  `AccessExclusiveLock` on `tenancy.organizations`), while the store reads the organization first
  (the lookup, then row-level security) and writes the events after.

Worker side (checked): the intake and tag-intake processors already retry a deadlock 3 times
(`app.instagram_webhook.event_lock_retry` seen at 00:37:01.947 and the job finished); the send
core retries its save on `40P01`; `repair-stuck-sends` is a repeatable job — one run failed and the
next tick repeats it. Nothing else lost.

## Affected screens, entities and routes

- Screens: none.
- Entities: none — no schema change, no migration, no SQL function changed.
- Routes: route 61 (`POST /social/channel-connections/meta/webhooks/instagram`) — its answer for a
  deadlock or serialization failure: `200` after the retry, else `503` + `Retry-After` (was `409`).
  Workers: none.

## Rules

- Retried once, only for `40P01` / `40001` (on the error or its `cause` chain); a timeout (`57014`,
  `55P03`), a full store, Postgres down or a data error are not retried in the request (as today).
- The wait is outside the store slot (no slot held while waiting); 100–200 ms, random.
- Every event stored before `200` (the receiver contract) holds; the batch store of
  fix-webhook-intake-load (one lookup and one unit per batch of up to 250 events) is unchanged.
- A batch whose retry also fails is a `503` for the whole delivery — not retried entry by entry.
- Other routes keep the error handler's `409` for a deadlock.

## Acceptance criteria

- [ ] AC-1: a store that fails once with `40P01` (or `40001`) is retried once and the delivery
      answers `200` with the event stored once — red on today's code, green with the fix.
- [ ] AC-2: a store that fails with `40P01` twice answers `503` with `Retry-After: 1`, never `409`,
      nothing stored; Meta's next delivery stores it once — red today (409), green with the fix.
- [ ] AC-3: a deadlock in the organization lookup is retried the same way.
- [ ] AC-4: timeouts are still a `503` without an in-request retry; a data error in a batch is still
      retried entry by entry; the instagram-webhook unit, unit-db and integration suites stay green.
- [ ] AC-5: `pnpm lint`, `pnpm typecheck`, the object-params global test pass.

## Out of scope

- The SQL function `app.fn_manage_time_partitions`, its schedule, migrations, any schema change.
- The error handler's `409` for a deadlock on other routes (e.g. `go-live` got one 409 at
  00:59 UTC), the worker-side retries, the frontend.

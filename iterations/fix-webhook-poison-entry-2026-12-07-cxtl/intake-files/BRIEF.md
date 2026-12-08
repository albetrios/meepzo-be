# Brief — a webhook entry the database always refuses is given up, so the delivery answers 200

## What changes

No screen changes. One backend fix in the Instagram webhook receiver (route 61):

1. **A refused entry is given up.** After the store's existing path (the batch, the one lock retry, then
   each entry on its own), an entry whose store the **database refused for its data** is given up.
   "Refused for its data" means SQLSTATE class `22` (data exception) or `23` (integrity constraint violation), found on the
   error or its `cause` chain. The entry gets one error log line `instagram.webhook.entry_store_refused`
   (the request id, the entry's place, the SQLSTATE, the error name and its event keys, never the payload text) and one tick of a new counter
   `instagram_webhook_entry_store_refused_total`. The delivery result gains `refusedEntryCount`.
2. **The delivery answers 200** when its only failures are refused entries. The other entries'
   events are stored as today.
3. **Everything else is unchanged.** A timeout (`57014` / `55P03`), a full store, a lock conflict
   after its retry, Postgres unreachable, or any other error (a code bug, an unknown error) still
   fails the delivery as today (`503` / `500`), so Meta delivers it again.

## Why

Problem (bug fix process step 1). A delivery holding one entry that always fails to store never gets a `200`.
`receiveDelivery` stores the other entries, then rethrows the first failure
(`instagram-webhook.service.ts`, `throw firstFailure.failure`). Meta redelivers the same body, it
fails the same way, and Meta's docs say about 1 hour of failed deliveries ends in a "Webhooks
Disabled" alert and the app being **unsubscribed from that Instagram account**. From then on, every event
for that account is lost, not only the bad one. Proof in the code: `instagram-webhook.service.unit.test.ts`
"a failing entry never stops the others; the delivery still fails, so Meta delivers it again
(D53)". No production occurrence is known (unverified). This is a latent bug.

Options (step 2): A, give up on a lasting failure (chosen by the user on 2026-12-07); B, count
redeliveries in Redis and give up after 3; C, A plus a park table for replay (a later `feat` if the
counter is ever above 0).

## Affected screens, entities and routes

- Screens: none.
- Entities: none. No schema change, no migration.
- Routes: route 61 (`POST /social/channel-connections/meta/webhooks/instagram`). Its answer for a delivery
  whose only failures are database-refused entries changes from `500` to `200`.
  Workers: none.

## Rules

- Only an entry's **own** store failure in a unit of its own counts as refused. A multi-entry batch that fails
  with a data error is still retried entry by entry first (P-D4), and only the entries that fail again
  on their own are refused.
- A lasting failure that is not a database refusal (no SQLSTATE: a code bug, an unknown error) still
  fails the delivery. A broken deploy must not answer `200` and drop every event.
- When a delivery has both a refused entry and another failure, the other failure decides the answer, as today
  (the first non-refused failure in delivery order).
- The log line carries no payload text (D53 privacy test). The metric has no labels.

## Acceptance criteria

- [ ] A delivery with one entry the database refuses (`22P05`) and two good entries answers `200`; the good
      entries' events are stored; `refusedEntryCount` 1, `failedEntryCount` 0.
- [ ] The refused entry gives one `instagram.webhook.entry_store_refused` error line (no payload
      text) and one tick of `instagram_webhook_entry_store_refused_total`.
- [ ] A redelivery of the same body answers `200` again. No loop.
- [ ] A timeout, a full store, a lock conflict after its retry, Postgres unreachable, and an error with no
      SQLSTATE each still fail the delivery (unchanged).
- [ ] A refused entry plus a timed-out entry: the delivery answers `503`.
- [ ] Webhook replay through the running stack (API and worker) with an entry the database refuses: HTTP `200`, the
      good events in `app.instagram_webhook_events`, the refused entry absent.

## Out of scope

Parking the refused entry for replay (option C). Counting redeliveries (option B). Any change to
the error handler, the intake workers or the frontend.

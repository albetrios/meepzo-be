# Brief — the webhook store takes an account's event keys before its account row, so two deliveries of one account cannot deadlock

## What changes

No screen changes. There is one backend change, in the Instagram webhook receiver's store unit
(route 61, `InstagramWebhookService.storeEntryEvents`).

The two account writes that run first today move to the end of the unit. They are the messaging
webhooks' seen mark (`recordMessagesWebhookSeen`) and the hand-off notice's routing fact
(`recordHandoffNotices`). After the move they run after the store function (`recordReceivedEvents`:
key locks, keys, events, and the account's last-event stamp). Every delivery then locks in one order:
**its event keys, then its account row**.

## Why

Problem (bug fix process step 1). The store unit takes two locks in two different orders:

| Step | What | Lock |
| --- | --- | --- |
| ① | `recordMessagesWebhookSeen` (at most hourly, when the entry has a messaging item) + `recordHandoffNotices` (a hand-off notice) | `UPDATE app.instagram_accounts` (the account's row) |
| ② | `recordReceivedEvents`: `lockEventKeys` (sorted advisory transaction lock per key, `SCALED_SWEEPS_ENABLED`), insert keys `ON CONFLICT DO NOTHING`, insert events | the key locks |
| ③ | `recordEventReceived` (an event was inserted, webhook delivery) | `UPDATE app.instagram_accounts`, the same row |

Delivery A runs ①, so it holds the account row, then waits in ② for key K. Delivery B already holds
key K and waits in ③ for the account row. Neither can move, so Postgres kills one of them (`40P01`).
Since fix-webhook-deadlock-answer the killed delivery is retried once and then answered `503`. That
works around the symptom, but the cycle itself is still in the code.

Cause (step 2, read at `6959628`):

- `instagram-webhook.service.ts:849-850`: ① runs before the store function (line 861).
- `instagram-webhook-event.service.ts:266-288`: ② key locks, then ③ updates the same account row.
- `instagram-account.repository.ts:506, 536, 652`: all three are `UPDATE app.instagram_accounts`
  on the account's row. The account-state read at the start (`findLiveByInstagramUserId`) is a plain
  `SELECT … LIMIT 1` with no row lock, so it is not part of the cycle.
- The other callers of the store function already take keys before the account row, or never touch
  it. The past-comments read takes keys and then ③. The missed-comment check takes keys only
  (`isWebhookDelivery: false`).

Options (step 2) and pick (step 3): **U, move ① after the store function**, the user's pick. Rejected:
lock the account row first in every delivery, because that serialises all of one account's
deliveries, and keeping only the retry, because that fixes the symptom and not the cause.

## Affected screens, entities and routes

- Screens: none.
- Entities: none. No schema change, no migration.
- Routes: route 61 (`POST /social/channel-connections/meta/webhooks/instagram`). Only the order of its
  store unit changes. Its answers do not change. Workers: none.

## Rules

- One lock order in the store unit: the event keys (②), then the account row (③, then the seen mark
  and the hand-off fact).
- Same unit, same commit, same inputs. The seen mark and the hand-off fact still read the classified
  events and the account state read at the unit's start. When the store function throws, the unit
  rolls back whole, as it does today.
- An entry whose events are all replays, repeats or empty still records the seen mark and the hand-off
  fact (as today: they do not depend on storing anything).
- fix-webhook-deadlock-answer's retry and `503` stay, as the safety net for other lock conflicts.

## Acceptance criteria

- [ ] AC-1: the store unit's account writes run after the store function, so the lock order is keys
      and then the account row. A unit test checks the call order. It is red on today's code and green
      with the fix.
- [ ] AC-2: two concurrent deliveries of one account sharing a key do not deadlock. The first takes
      the account row (seen mark due) and the second holds the key. Both answer `200` and the event is
      stored once. A db-level test, red (40P01 or retry) on today's code, green with the fix.
- [ ] AC-3: the seen mark, the messages-webhook restore and the hand-off routing fact behave as today,
      including an entry with no new event. The existing instagram-webhook unit, unit-db and
      integration suites stay green.
- [ ] AC-4: step 8 webhook replay. A messaging delivery replayed through the running API stores the
      event, and the database shows the seen mark moved and one event row.
- [ ] AC-5: `pnpm lint`, `pnpm typecheck` and `pnpm test:global` pass.

## Out of scope

- The partition upkeep's lock inversion with the store (DETACH then DROP, `app.fn_manage_time_partitions`).
  It gets its own fix iteration afterwards, as the user chose.
- The error handler's `409` for deadlocks on other routes, the worker-side retries, the frontend.

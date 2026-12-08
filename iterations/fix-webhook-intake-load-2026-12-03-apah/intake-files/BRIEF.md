# Brief — webhook intake under load: a big delivery answers fast, a flooded account's comments never wait without end

## What changes

No screen changes. Two backend fixes in the Instagram webhook area:

1. **The receiver stores one account's entries of a delivery in batches.** One Meta delivery can
   carry up to 1,000 entries. Today one account's entries are stored one after another, one
   organization lookup and one database unit each, and OK is answered only after the last one.
   After the fix, one account's entries (in delivery order) are stored in batches of up to 250
   events: one organization lookup and one unit per batch, its keys and events each in one
   multi-row insert (the key insert keeps `ON CONFLICT DO NOTHING`, so every event is still stored
   once, and still before OK).
2. **A flooded account's comment intake jobs age too.** A comment intake job at the lowest
   priority (10 — the account has more than 500 waiting comments) that waited more than 10 minutes
   is raised to priority 1 by the every-minute pick-up, at the **tail** of priority 1 (behind the
   DM jobs already waiting, never ahead of them). The normal comments' raise (priority 5 after
   2 minutes, to the head of 1) is unchanged.

## Why

Problem (bug fix process step 1).

**Problem 1 — proven.** Fake test TB-28 (fake-Instagram copy, meepzo-be on 3100, database
`meepzo_ti`): one signed Meta delivery with 1,000 entries (`many_entries`, one account: 500
comments + 500 DMs). meepzo-be stored all 1,000 but answered only after about 60 s — api log
requestId `e6cb5622`: first `instagram.webhook.entry_stored` 16:10:13.746, then
`instagram.webhook.delivery_received` 16:11:13.748. Meta waits about 20 s, then delivers again (and
Meta batches up to 1,000 updates in one delivery), so under load every big delivery is sent twice
or more.

Cause (step 2, read at `4a8b66be`):

- `instagram-webhook.service.ts:199-228` `storeEntriesByAccount` puts one account's entries in one
  queue and runs `for (const entry of queue) await storeOne(entry)` (line 223): each entry is its own
  organization lookup (`resolveOrganizationPublicIdForInstagramUser`) and its own unit of work
  (`storeEntryEvents`, lines 526-602: the statement cap, the account state, the own-echo lookup,
  `recordReceivedEvents` with its replay guard, key lock, nearby-key read, key insert and event
  insert, the account's last-event stamp) — about ten round trips per entry, 1,000 times in a row.
- The 8-way concurrency (`INSTAGRAM_WEBHOOK_ENTRY_STORE_CONCURRENCY`,
  `shared/constants/instagram.constants.ts:164`) helps only across accounts; one account's entries
  are always serial (they must keep their order).
- Route 61's contract (`instagram-webhook.routes.ts:88`) says "Only then is OK answered" — the
  store must finish before OK, so the time adds up into the answer.
- The store function itself already takes many events at once (`recordReceivedEvents`, one
  multi-row key insert `ON CONFLICT DO NOTHING` and one multi-row event insert), so a batch needs no
  new SQL and no migration.

**Problem 2 — verified now (read-only, 3 Dec 22:09 IST / 16:39 UTC).** Redis
`meepzo:fake-ig:bull:instagram-webhook:prioritized`: 26 waiting jobs — 16 `intake-comments` jobs
at priority 10 for fifth.shop, sixth.shop, ninth.shop and tenth.shop, added 1,024 – 1,549 s
(17 – 26 min) before, never started (no attempt); 9 jobs at priority 5 about 2 min old; 1 DM job at
priority 1. Postgres `meepzo_ti`: those four accounts hold 1,975 / 1,869 / 977 / 975 `received`
comments, oldest saved 16:10 – 16:19 UTC; in the same 5 minutes intake processed 1,708 message
events and 174 comments (of the other accounts), while second / seventh / eighth.shop hold 2,000 –
4,500 waiting DMs. So under steady DM load priority-10 comment jobs wait without end.

Cause:

- BullMQ takes the lowest priority number first, always: while priority-1 (DM) jobs keep coming,
  a priority-10 job is never taken.
- The every-minute raise (`queues/instagram-webhook.queue.ts:377`, fix-instagram-pipeline-tuning
  T3) reads only the priority-5 band; priority 10 is "never raised" (`instagram-webhook.constants.ts:33-39`,
  decision P-D12 of fix-instagram-pipeline-tuning).
- The stuck-event pick-up's re-add (`workers/instagram-webhook-reclaim.processor.ts`) cannot help:
  it adds at priority 5 under the same deduplication id, and while the priority-10 job waits a
  further add is dropped (`keepLastIfActive`).
- P-D12 (`iterations/fix-instagram-pipeline-tuning-2026-12-01-gdjo/plans/decisions.md:19`) is an
  AMBER safe default whose reason is "priority 10 is the flood protection that keeps one busy
  account from crowding out the others". It accepted a lower priority, not an endless wait; nothing
  records that a flooded account's comments may wait for ever or miss Meta's 7-day private-reply
  window. So it is not an accepted trade-off for starvation, and this iteration narrows it.

## Affected screens, entities and routes

- Screens: none.
- Entities: `app.instagram_webhook_events`, `app.instagram_webhook_event_keys` (written as today —
  no schema change, no migration, no index).
- Routes: route 61 (the receiver) — same contract, answers sooner; its description gains that one
  account's entries are saved in batches. Workers: the intake queue's every-minute pick-up raise.

## Rules

- Every event of a delivery is still saved before OK; a repeat delivery saves nothing new (the key
  insert's `ON CONFLICT DO NOTHING`); one account's events keep their delivery order (a batch's
  multi-row insert takes its ids in order; batches of one account run one after another).
- A batch holds one account's consecutive entries, up to 250 events (counted from each entry's
  `changes` + `messaging` items); a larger entry is a batch alone.
- One organization lookup, one store unit (one store slot, its 3 s statement cap), one
  `entry_stored` log line and one intake add per kind group per batch.
- A batch whose unit fails with a data error (not a timeout or a full store) is stored again entry
  by entry, so one bad entry never costs the account's other entries their events (D53); a timeout
  or a full store fails every entry of the batch (503, Meta delivers again).
- A comment intake job at priority 10 waiting more than 10 minutes → priority 1 at the tail
  (`lifo: false`); at priority 5 more than 2 minutes → priority 1 at the head (`lifo: true`, as today).

## Acceptance criteria

- [ ] AC-1: one signed delivery with 1,000 entries of one account (500 comments, 500 DMs) answers
      200 and stores all 1,000 events once, in delivery order, in at most 4 store units (4 event
      inserts) — red on today's code (1,000), green with the fix; the time is recorded.
- [ ] AC-2: the same delivery again stores nothing new and answers 200.
- [ ] AC-3: a batch with one entry the database refuses stores the account's other entries and
      the delivery is not answered 200 (D53 kept); the existing receiver tests stay green (updated
      only where they pinned one unit per entry).
- [ ] AC-4: a priority-10 comment intake job waiting over 10 minutes is raised to priority 1 behind
      the priority-1 jobs already waiting; a priority-10 job of 9 minutes is not — red on today's
      code, green with the fix. The priority-5 raise is unchanged.
- [ ] AC-5: lint and typecheck pass; the instagram-webhook unit, unit-db and integration suites green.

## Out of scope

- The priority values, the 500 soft limit, the DM flood rule, the 8-account concurrency, the store
  slots, schema, migrations, indexes, the frontend. The DM backlog itself (second / seventh /
  eighth.shop) — intake throughput is a separate question.

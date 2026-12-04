# Brief — tag-intake jobs age like comment jobs, so tag-added automations run under a DM stream

## What changes

No screen changes. One backend fix in the Instagram webhook intake queue:

1. **The every-minute raise also takes tag-intake jobs.** A tag-intake job (`intake-tag-events`)
   waiting at the lowest priority (10 — a bulk change's piece of up to 500 contacts, from the tag
   step's hand-over or the tag events' pick-up) more than 10 minutes, or at priority 5 (one
   contact) more than 2 minutes, is raised to priority 1 at the **tail** (behind the DM jobs
   already waiting, never ahead of them). The comment raise is unchanged (priority 5 → head of 1
   after 2 minutes; priority 10 → tail of 1 after 10 minutes).

## Why

Problem (bug fix process step 1).

**Proven — fake test TB-18** (fake-Instagram copy, meepzo-be on 3100, database `meepzo_ti`): a
team bulk action added a tag to 1,000 contacts (answered 200, `is_queued` true). Postgres: 1,000
`app.contact_tag_events` rows created 23:30:38Z, `queued_at` set (23:30:38Z), `done_at` NULL for
all of them — still none done at 00:03Z (33 min later); no `app.automation_runs` row for the live
`tag_added` automation (id 106). Redis `meepzo:fake-ig:bull:instagram-webhook:prioritized`: two
jobs `intake-tag-events-con_…` at priority 10 (scores 42949673530 / 42949673531), added
23:30:42Z (`timestamp` 1796340642143 / …288), never started (no `processedOn`, no attempt), while
priority 1 / 5 webhook intake jobs keep flowing (about 12k webhook events waiting under load).

Cause (step 2, read at `eaac7a30`):

- `queues/instagram-webhook.queue.ts:219-227` `enqueueInstagramTagEventIntake` gives a bulk piece
  (more than one contact) `INSTAGRAM_INTAKE_LOW_PRIORITY` (10, `instagram-webhook.constants.ts:59`)
  and a one-contact job `INSTAGRAM_TAG_EVENT_INTAKE_PRIORITY` (5, line 62).
- BullMQ always takes the lowest priority number first: while priority-1 jobs keep coming, a job
  at 5 or 10 is never taken.
- The every-minute raise (`raiseAgedInstagramCommentIntakeJobs`, queue.ts:419, run by the
  stuck-event pick-up) raises comment jobs only: the id filter `intake-comments-` (queue.ts:454,
  503) and `if (job.name !== INSTAGRAM_WEBHOOK_INTAKE_JOB_NAMES.comments) return 'skipped'`
  (queue.ts:349). An existing test even pins a 30-minute tag job at priority 5 as not raised.
- The tag events' pick-up (`contact-tag-event-pickup.processor.ts`, hourly re-hand of events
  handed over and not done) re-adds through the same `enqueueInstagramTagEventIntake` — at 10 again
  (no deduplication for a bulk piece), so each hour only adds one more starving job; events over a
  day old are not re-handed at all.
- No decision records tag events as an accepted starvation: the priority-10 piece is flood
  protection (a big bulk change never crowds out DMs), the same reason as the flooded comments of
  fix-webhook-intake-load P-D7, which ruled that a lower priority is not an endless wait.

## Affected screens, entities and routes

- Screens: none.
- Entities: none (`app.contact_tag_events` read by intake as today — no schema change, no
  migration).
- Routes: none. Workers: the intake queue's every-minute pick-up raise (`instagram-webhook`).

## Rules

- A tag-intake job at priority 10 waiting more than 10 minutes → priority 1 at the tail
  (`lifo: false`); at priority 5 more than 2 minutes → priority 1 at the tail.
- Never ahead of a DM job already waiting; ahead of any added later (bounded wait).
- The comment raise (both bands, head / tail) is unchanged; the priorities' values, the bulk piece
  size (500) and the pick-up's timing are unchanged.
- The raise keeps its rules: each band read in add order up to the first raisable job younger than
  the band's cut-off; a job taken or gone between the read and its raise is a skip; a failed raise
  is logged and counted.

## Acceptance criteria

- [ ] AC-1: a bulk tag-intake job (priority 10, from `enqueueInstagramTagEventIntake` with 2+
      contacts) older than 10 minutes is raised to priority 1 behind the waiting DM job; one of
      9 minutes is not — red on today's code, green with the fix.
- [ ] AC-2: a one-contact tag-intake job (priority 5) older than 2 minutes is raised to the tail
      of priority 1 (behind waiting DMs, unlike comments which take the head).
- [ ] AC-3: under a stream of priority-1 jobs, a priority-10 tag-intake job is never taken before
      the pick-up and is taken once the pick-up raised it, after the DMs already waiting — red
      today, green with the fix.
- [ ] AC-4: the comment raise tests and the instagram-webhook unit, unit-db and integration
      suites stay green; the contact tag-event tests green.
- [ ] AC-5: `pnpm lint`, `pnpm typecheck`, the object-params global test pass.

## Out of scope

- Priorities' values, the bulk piece size, the pick-up's timing and its one-day window, the DM
  backlog's throughput, other priority-10 jobs on other queues, schema, migrations, the frontend.

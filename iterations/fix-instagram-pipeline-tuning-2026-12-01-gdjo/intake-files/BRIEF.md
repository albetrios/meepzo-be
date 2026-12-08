# Brief — Meepzo's Instagram pipeline shows where work waits and stops the avoidable waits

## What changes

- **T1 — see the waits.** The worker reports, per queue, how long the oldest waiting job has waited; per database-slot
  limiter and class, how long units waited for a slot and how many jobs were given back for lack of one; and per
  connection, the Meta usage percent. The runbook gets alerts on the first two.
- **T2 — repair duties spread across the minute.** The 19 every-minute repair duties no longer all start at second 0;
  each gets its own offset inside the minute, so they stop competing for the database slots at the same moment. Each
  still runs once a minute.
- **T3 — comments keep moving under a DM flood.** A comment intake job that has waited longer than a set time is
  raised to the messages' priority, so a steady stream of DMs (priority 1) cannot leave comments (priority 5) waiting
  for minutes.
- **T4 — one public reply at a time per comment.** Two team members replying to the same comment at the same moment
  with different idempotency keys can no longer both post: the second waits for or is refused by the first.
- **T5 — a stable query-plan test.** The A6 test (the 7-day run expiry reads waiting runs through its index) stops
  failing under load.

## Why

The pipeline works, but a few things make it slower or riskier than it needs to be at scale: every Instagram queue in
a worker process shares 3 Postgres slots, the 19 repair duties all ask for them at second 0 at a class above DM sends
and intake, comments can starve behind DMs, two simultaneous replies can double-post, and one flaky test can fail CI.
The evidence and options are in `2026-11-30_instagram-pipeline-optimization_v1.md` (§§ 1–4).

## Affected screens, entities and routes

- Screens: none — backend only
- Entities: none new; no table changes (T4 uses a lock, not a column)
- Routes: route 176 (`POST /social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/replies`) —
  its behaviour when two replies race; `/metrics` gains the new series (T1)

## Rules

- No new table, route or env variable unless the plan shows one is needed; behaviour for a single request is unchanged.
- T2: every duty still runs every minute; offsets are deterministic (same duty, same second), and the scheduler test
  pins them.
- T3: only comment jobs are raised; DMs keep going first under normal load; the ageing time is a named constant.
- T4: the lock is per comment and short-lived (held only for the Meta call), never blocks other comments, and never
  changes route 176's idempotency replay.
- T1: metric labels carry no organization names, usernames or text; connection ids are public ids at most.
- Metrics follow the existing Prometheus naming (`bullmq_*`, `worker_*`) and stay off when metrics are disabled.

## Acceptance criteria

- [ ] `/metrics` exposes the oldest-waiting age per queue, the slot wait histogram and give-back counter per limiter and
      class, and the Meta usage percent per connection; the runbook documents the two alerts.
- [ ] The 19 repair duties each have a distinct, stable start offset within the minute, and each still runs every minute.
- [ ] Under a stream of DM intake jobs, a comment intake job that has waited past the ageing time is taken next.
- [ ] Two route-176 replies to one comment with different keys at the same moment make exactly one Meta call.
- [ ] The A6 test passes 10 runs in a row under a loaded parallel run.

## Out of scope

T6 (splitting the worker service) — decided after a week of T1's numbers. Publishing, AI, real-time inbox push, the
owner tests (EO1, NO1, I1, I2, CMQ1, O1, O6).

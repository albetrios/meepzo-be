# Brief — Fix the confirmed Instagram loose ends: four bugs, the early follow / any tap, and the small debt

## What changes

No screen changes. The backend fixes six confirmed problems and clears small debt:

1. **P414** — `app.instagram_send_day_counts` is never deleted, though its TSDoc says it is; the hourly clean-up gains it.
2. **D-1** — the inbox's direct team reply (route 165) refused by Meta with 100 / 2534037 records the account's routing fact,
   as the automation and broadcast sends already do (feat-never-silent RG3).
3. **D-2** — an optional webhook field Meta refuses (`message_edit`, `story_insights`) is no longer re-asked every 10 minutes.
4. **P120** — `account_type` and `is_private` on the Instagram account answer are always null / false: read them from Meta where
   it serves them for our login, else say so in the API docs instead of returning a value that looks real.
5. **P264** — a follow or "any" button tap that arrives before its own message's send result is saved is kept and applied
   once, like the hello's early tap; today it is ignored and she gets no next step.
6. **Small debt** — the 5 Biome warnings left by fix-selection-and-debt; N1 (null `not_before` rows ordered first in
   `listWaitingFastMessages`); P202 (drop the `lav` → `lavender` expand-phase triggers and their function).

## Why

Bugs found by the deferred-items sweep on 2026-12-03: a table that grows forever with a false doc, a blind spot in the
never-silent routing guard, up to 144 wasted Meta calls per account per day, two answer fields that look real but never are,
and a lost tap that leaves a person with no next step. The debt keeps `pnpm validate` warning-free.

## Affected screens, entities and routes

- Screens: none
- Entities: InstagramAccount (`account_type`, `is_private`), the send day counts, automation runs / run events (taps), roles and
  memberships (`tone` triggers only)
- Routes: route 165 (`POST …/conversations/{instagram_conversation_id}/messages`) — behaviour on refusal only, same answer;
  the Instagram account answer (`account_type`, `is_private`) — docs or values, no shape change

## Rules

- No API shape change and no new route; no new table. A migration only for P202 (drop triggers and function).
- RLS: the day-count table already carries the `app.global_retention_cleanup` arm; the delete runs under the maintenance scope.
- The routing fact is best effort: a failure to record it never changes route 165's answer.
- A refused optional field still never counts as a lost subscription; the eight core fields are checked as today.
- An early tap is applied exactly once, whichever of the tap and the send result arrives first.
- Tests: only the tests each change reaches (the user's rule for this branch).

## Acceptance criteria

- [ ] The hourly clean-up deletes day-count rows older than the keep time; the repository TSDoc matches.
- [ ] A route 165 reply refused with 100 / 2534037 moves the account's `routing_owned_elsewhere_at`; the answer is unchanged.
- [ ] A refused optional webhook field is re-asked at most once per back-off period, not every 10 minutes.
- [ ] `account_type` / `is_private` are either read from Meta or documented as not served; no value that looks real but is not.
- [ ] A follow or "any" tap that overtakes its send result is applied once; a test drives the tap before the result.
- [ ] `pnpm validate` shows none of the 5 warnings; N1 ordering holds in a test; the `lav` triggers and function are gone.

## Out of scope

Everything else in the 2026-12-03 backlog: owner tests, the AC-4 k6 seed, DM history import, outbound webhooks, the human-agent
tag and all competitor features — recorded in this iteration's `plans/pending-and-deferred.md`. meepzo-fe (backend only).

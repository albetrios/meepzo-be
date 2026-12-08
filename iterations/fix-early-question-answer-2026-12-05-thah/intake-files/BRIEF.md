# Brief — an email or phone answer that overtakes its question's send result is kept, then applied once

## What changes

No screen changes. Background engine only: her email or phone answer that the intake takes in
while her run is still `running` at that question (the question is out or being sent, its send
result not yet saved) is no longer dropped. It is taken as her answer at once — checked and saved
on her contact by the usual path — and kept on the run; the question's send result then moves the
run on from it, once, instead of waiting for an answer that already came. The same idea as the
early hello and follow taps (P263, P264).

## Why

Problem (bug fix process step 1). Fake-Instagram test round on the test copy (meepzo-be on 3100,
database `meepzo_ti`), TB-38, account 9 (@ninth.shop), automation 110, run 114858 (contact
232276, user @bulk_5107), 4 Dec UTC under load:

- 23:57:43.192 the email question (row 240505) is saved; the run is `running` at `email_collect`.
- 23:57:44.441 the fake shows her the question; 23:57:44.592 she answers (message event 314475,
  her email by quick reply / typed).
- 23:57:45.711 meepzo-be processes her answer: `answerWaitingRun`
  (`automation-run.service.ts:1949-1953`) looks only at runs `waiting` for `email` / `phone` /
  `opening_message_button` / `any`; the run is still `running`, so the answer is not taken; no
  automation matches → `nothing_matched`. No run event, her contact keeps no email.
- 23:57:46.742 the question's `sent` result lands (2.3 s late under load): the run goes `waiting`
  for `email` — and waits for an email she already sent, until it expires.

Proof (read only, `meepzo_ti`): run 114858 `waiting`/`email_collect`/`email`, `waiting_since_at`
23:57:46.805, `last_instagram_event_key` the follow tap's postback (not her message); its events end
`status_changed:waiting` 23:57:46.742 with no `email_received`; contact 232276 `email` empty.

The early hello tap and follow tap already survive this race (`tapOurButton` →
`keepEarlyHelloTap` / `keepEarlyFollowTap`, `automation-run.service.ts:1752-1753`); an early email
or phone answer has no such path.

## Options (bug fix process step 2)

- **A — keep the answer, move on at the result (picked).** When no waiting run takes her message
  and her run of this account is `running` at `email_collect` / `phone_collect`, her message is
  read as that question's answer with the usual check (`saveQuestionAnswer` →
  `recordContactEmail` / `recordContactPhone`). A valid answer is saved now (her contact, the
  `email_received` / `phone_received` event, the day count, the comment log) and the run keeps the
  ask it answers (`version_numbers` `email_answered_ask` / `phone_answered_ask`, as
  `follow_tapped_ask`). The question's result then goes on to the next stage instead of waiting
  (`sent`; an `unknown` too — her answer proves the question reached her, as a kept tap does).
  Good: same check and save as today, one small path like P263 / P264, no table or migration, no
  timing guess. Bad: a new run key and one more lock query per message that no waiting run took.
- **B — let the intake retry the message later.** The engine answers "not yet" while the run is
  `running` at the question; the intake processes the event again after its back-off. Good: no new
  run state. Bad: depends on the retry timing under load (the same load that made the result late),
  uses up attempts, a message is left unanswered until then; nothing guarantees the run is waiting
  by the next try.
- **C — apply the answer at once and move the run on now.** Treat the answer as the question's
  proof and go on immediately; the question's own result arrives later and is dropped as stale.
  Bad: the result's own work is skipped (first DM time, public reply / hide when the question is
  the first DM, `failed` / `skipped` handling), and the next step is saved while the question is
  still being sent.

## Pick (step 3)

**A** — it is the P263 / P264 pattern for the third blocking step that takes her input: the input
is never lost, the result still owns moving the run (so it is applied exactly once and the
result's own work stays), and validation is the same code.

## Before / after (step 4)

| Moment | Before | After |
| --- | --- | --- |
| Her valid email arrives while the run is `running` at `email_collect` | not taken (`nothing_matched`); nothing saved | taken: saved on her contact, `email_received`, log `email_status` `done`; run keeps `email_answered_ask` (`answer_kept`) |
| The question's `sent` result lands after it | run waits for `email` — forever | run goes on to the next stage at once (phone ask / list / `completed`) |
| The question's `unknown` result after a kept answer | (n/a) | goes on as `sent` (her answer proves it reached her) |
| Her answer arrives after the result (run `waiting` `email`) | taken (unchanged) | taken (unchanged) |
| Invalid text while the question is still being sent | not taken | not taken (unchanged — no extra ask for text that may predate the question) |
| Invalid answer while the run waits | asked again, up to `AUTOMATION_RUN_ASK_MAX_COUNT` | unchanged |
| A second early message for the same ask | not taken | not taken (the kept one stays; never applied twice) |
| The question `failed` / `skipped` | run fails / cancelled | unchanged (the saved email stays on her contact) |

## Affected screens, entities and routes

- Screens: none
- Entities: `app.automation_runs` (`version_numbers` keys — values only), `app.automation_run_events`,
  `app.automation_comment_logs`, `app.contacts` — no schema change, no migration
- Routes: none

## Rules

- Only a run `running` at `email_collect` / `phone_collect` of the same account keeps an answer;
  a run that waits takes it as today (that path is unchanged).
- Only an answer that passes the usual check is kept; invalid text is not kept and the message goes
  on as today. The re-ask rules and `AUTOMATION_RUN_ASK_MAX_COUNT` are unchanged.
- One kept answer per ask (`email_asks` / `phone_asks`): a second early message is not kept; a new
  ask (after an invalid answer) starts afresh.
- The question's result applies the kept answer once (`isPendingStep` already guards a repeat); a
  retried message event is `already_handled` (the run is stamped with it).
- Lock order unchanged: her contact, then the runs, then the automations' reads.

## Acceptance criteria

- [ ] An email answer that arrives between the question's send and its saved result is applied
      exactly once: `answer_kept`, her contact's email saved, one `email_received`; the `sent`
      result moves the run on (no wait for `email`, no second ask). Red today, green with the fix.
- [ ] The same for a phone answer; an `unknown` result with a kept answer goes on as `sent`.
- [ ] Invalid early text is not kept (the run then waits for `email` as today); a second early
      message for the same ask is not applied again.
- [ ] lint, typecheck, the one-options-object rule, the new tests and the automation-run unit /
      unit-db / integration and instagram-sending outgoing-message tests pass.

## Out of scope

Early `any` / hello text answers; a row-status read of the question (queued vs being sent); any
data repair of run 114858; any migration, route or screen.

# Brief — after an `unknown` question, her answer is taken and our own late echo is never an owner takeover

## What changes

No screen changes. Background engine and echo match only, two related bugs found by one
fake-Instagram test:

- **B6** — her valid email or phone answer, arriving while her run waits for `any` after the
  question's send ended `unknown`, is taken as her answer (her answer proves the question reached
  her). The question is no longer asked again and her answer is no longer lost.
- **B5** — the late echo of a question whose row her next action already re-opened to `waiting`
  (the D17 re-ask) is matched as our own message: the row settles `sent` with the echo's id (the
  re-ask is not sent again) instead of being stored as a message the owner typed in the Instagram
  app — which took over her conversation for 24 hours.

## Why

Problem (bug fix process step 1). Fake-Instagram bulk test TB-39 on the test copy (meepzo-be on
3100, database `meepzo_ti`), account @eighth.shop, user 7311007000115777, contact 268386, run
129788, 5 Dec UTC, fence off (`SEND_FENCE_ENABLED` off):

- 04:21:55.7 she sends a valid email → `email_received`; the phone question row 288424 is saved.
- 04:21:58.7 send attempt 270039 starts; the fake froze 10.4 s, so at 04:22:08.7 meepzo-be times
  out: `no_answer`, row → `unknown`, run waits for `any` (D17).
- 04:22:09.27 the fake delivers the phone question after all; then sends her phone ANSWER
  (04:22:10.263) and only then the ECHO of our DM (04:22:10.286). Meta does not promise order.
- 04:22:12.34 her answer (event 397312) is processed first: the run waits for `any`, so
  `answerWaitingRun` (`automation-run.service.ts`, `case 'any'`) calls `sendPendingStepAgain`,
  which asks the phone question AGAIN: row 288424 back to `waiting`, `asks` 1; her answer is lost
  (`phone_asks` 2, no `phone_received`).
- 04:22:13.73 the echo (event 397315) is processed: `matchEchoedMessage` (fence off) lists only her
  rows `sending` / `unknown` / `sent` without Meta's id (`listUnconfirmedDirectMessagesSince`);
  the re-opened `waiting` row is not one, so the answer is `none` → `takeInOwnerEcho` →
  `recordInstagramAppMessage` → the conversation is `taken_by = 'instagram_app'`. From then the
  waiting question is refused `conversation_taken` every 5 minutes for 24 hours.

Proof (read only, `meepzo_ti`): row 288424 `waiting`, `asks` 1, no Meta id, updated 04:22:12.340;
run 129788 `running` / `phone_collect`, `phone_asks` 2; run events end `status_changed:waiting`
04:22:08.95, `status_changed:running` 04:22:12.34, no `phone_received`.

Rules broken: the sending overview's fix-late-send-proof B3 rule (a backlog "must not turn our own
late echo into a message the owner typed"); outgoing-message SN4 (an `unknown` is proved sent by an
echo, fence on or off); the automation-run overview "her answer proves its message reached her …
never a wait for `any` with an input she already gave" (fix-early-question-answer covers only an
answer that arrives before the result). fix-late-send-proof (917af806) covers the echo only while
the row is still `unknown`.

## Options (bug fix process step 2)

B6:

- **A — take a valid answer at the `any` wait (picked).** In `answerWaitingRun` `case 'any'`, when
  the run is held at `email_collect` / `phone_collect` (the question still on), her text goes
  through the usual check (`saveQuestionAnswer`); a valid answer is taken by the usual path
  (`recordAcceptedAnswer`, then on to the next stage) — the question is not asked again. Invalid
  text keeps today's D17 re-ask. Good: same check and save, small, no new state. Bad: none known.
- **B — mark the `unknown` row `sent` first, then let the run wait for her answer.** Needs a new
  engine-to-channel port call; her current message would still have to be taken as the answer.
- **C — keep the re-ask, but also save her answer.** She gets the question again although she
  answered — confusing, and still a second DM.

B5:

- **A — the fence-off echo match also finds her re-opened row (picked):** a `waiting` row with
  `asks > 0` (re-opened), no Meta id, changed within the window. Exactly one candidate → it becomes
  `sent` with the echo's id (`markWaitingSent`, guarded by `waiting`) and is reported proved sent
  like any late proof (its run hears `sent`, her thread copy, `dms_sent`) → `confirmed`. The
  re-ask is never sent. A re-opened row among several candidates → `in_flight` (ours, unclear
  which: nothing is stored, nothing taken over). Fence on: unchanged — the fingerprint match holds
  the echo and duplicate net 3 (`settleProvenResend`) settles the re-ask before it goes.
- **B — only never answer `none` while such a row exists.** No takeover, but the re-ask is sent: a
  duplicate question.
- **C — ignore every echo while her run waits for `any`.** Hides real owner messages.

## Pick (step 3)

B6 **A** and B5 **A**. With B6 fixed the TB-39 timeline has no re-ask at all (her answer moves the
run on; the echo then proves the still-`unknown` row as today). B5 is still needed for every other
re-ask (her unrelated text, or invalid text, while the run waits for `any`, then the late echo).

## Before / after (step 4)

| Moment | Before | After |
| --- | --- | --- |
| Her valid email / phone while the run waits for `any` after the question's `unknown` | question asked again; her answer lost | taken: saved on her contact, `email_received` / `phone_received`, the run goes on |
| Her invalid text while the run waits for `any` | question asked again (D17) | unchanged |
| The question's late echo after her answer was taken (row still `unknown`) | (n/a — the re-ask happened) | the row is proved `sent` (as today); the run, already on, does not move |
| The late echo after a re-ask re-opened the row to `waiting` (fence off) | `none` → owner message; conversation taken by the Instagram app for 24 h | the row settles `sent` with the echo's id, the re-ask is not sent, the run hears `sent`; no owner message, no takeover |
| The same with the fence on | echo held; net 3 settles the re-ask at its claim | unchanged |
| An echo with no candidate (the owner really typed) | owner message, takeover | unchanged |

## Affected screens, entities and routes

- Screens: none
- Entities: `app.instagram_outgoing_messages` (read and status update only), `app.automation_runs`,
  `app.automation_run_events`, `app.automation_comment_logs`, `app.contacts`,
  `app.instagram_conversation_messages` — no schema change, no migration
- Routes: none

## Rules

- B6: only a run waiting for `any` held at `email_collect` / `phone_collect`, with that question on,
  and only text that passes the usual check. The re-ask rules and `AUTOMATION_RUN_ASK_MAX_COUNT`
  are unchanged.
- B5: only a re-opened `waiting` row (`asks > 0`) without Meta's id, changed within the echo window
  counted back from the echo's own time; exactly one candidate settles it; the settle is guarded by
  `waiting` (a claim that won first → `in_flight`, nothing stored). A never-sent `waiting` row
  (`asks` 0) is not a candidate.
- One proof report per row (the guarded write), as for every late proof.

## Acceptance criteria

- [ ] B6: her valid phone (and email) while the run waits for `any` after the question's `unknown`
      is taken: `run_continued`, saved once, the run goes on; the question is not saved again; a
      later `sent` for the question changes nothing. Red today, green with the fix.
- [ ] B6: invalid text while waiting for `any` re-asks as today.
- [ ] B5: fence off — the echo of a re-opened `waiting` row is `confirmed`: the row `sent` with the
      echo's id, the run told `sent` once, one thread copy; never `none`. Red today, green with
      the fix. Fence on — `held`, then net 3 settles it. A never-sent `waiting` row is still
      `none`.
- [ ] lint, typecheck, tsdoc, markdownlint, the one-options-object rule, and the automation-run,
      outgoing-message, sending, webhook intake and conversation tests pass.

## Out of scope

Data repair of run 129788 / row 288424 / the taken conversation in `meepzo_ti`; a re-ask already
sent with its own id before the old echo comes (fence off); any migration, route or screen.

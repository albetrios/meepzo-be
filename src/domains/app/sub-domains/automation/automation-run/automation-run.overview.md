`src/domains/app/sub-domains/automation/automation-run/`

# Automation run

Parent: [Automation](../automation.overview.md)

## Purpose

What happens when an automation runs for a person (feat-instagram-dm-sending routes-final § 4.B, ROUTE
row R14): the run (`app.automation_runs`), its history (`app.automation_run_events`), the per-comment
step log (`app.automation_comment_logs`), the open-run keys (`app.automation_run_open_keys`) and the run
engine that writes them. Shared by every channel (P48). No routes: the channel's intake calls the
engine's entry points per event (the inbound seam), the channel's sending sub-domain reports each
message's result back (`recordMessageResult`, the outbound seam), and the engine registers its steps
with the automation delete and the contact erase and pause.

**The engine decides; it never sends** (AU24, WC-9 removed): every step is one waiting message saved
through the account's channel's `ChannelSendingPort` (`app.channel-ports.ts`, AU35) — content by
reference (the `steps` path and upload public ids, never text). Instagram's port is sub-domain 6's
message service (`InstagramOutgoingMessageService`, wired in `app.container.ts` since ROUTE row R19); a
channel without a port makes its event throw. `listContactRunEvents` is route 24's run-history
reader (the contact's "what happened").

## Layout

| File | Role |
| --- | --- |
| `automation-run.schema.ts` | runs, split by month of `started_at` (P96, AU36); keys carry the split key |
| `automation-run-event.schema.ts` | run events, split by their run's start month (`automation_run_started_at`) |
| `automation-comment-log.schema.ts` | comment logs, split by month of `created_at` (a comment no automation matched is logged `nothing_matched` with no automation — feat-never-silent TR3); the run is a copy, no reference |
| `automation-run-open-key.schema.ts` | the open-run key table (AU37, P100), plain |
| `automation-run.repository.ts`, `automation-run-event.repository.ts`, `automation-comment-log.repository.ts`, `automation-run-open-key.repository.ts` | Drizzle access; every statement names the organization |
| `automation-run.service.ts` | the engine: entry points, steps, results, cancels, the open-key repair |
| `automation-run-matching.util.ts` | which automation an event starts (plan §4.3, §4.4) and the keyword matcher route 35 shares |
| `automation-run-step.util.ts` | once keys (AU22), PRO switches (AU26), versions and wordings (AU27) |
| `automation-run-button-payload.util.ts` | `<aut_…>::<run_…>::<igm_…>` — the payload our buttons carry back (the message part since R44; a two-part one still reads) |
| `automation-run.constants.ts`, `automation-run.types.ts` | value lists (mirror the CHECKs) and the seam's input shapes |
| `workers/automation-run-wait-expiry.*` | WC-45 — the hourly 7-day wait cancel (off with `SCALED_SWEEPS_ENABLED`); `runAutomationRunWaitExpiryDuty` — the every-minute `repair-run-wait-expiry` on `instagram-sending-repair` (fix-dm-engine-hardening R13, WC-13): a due-date queue (`due-date-queue.util.ts`) over the runs past their 7 days by the database's clock, each organization's piece through `expireWaitingRuns` |
| `workers/automation-run-open-key-repair.processor.ts` | WC-67 — the every-minute open-run key repair on `instagram-sending-repair` (R47; each piece in an `instagram-database` limiter slot): `repairOpenRunKeys` in pieces of 500 until its 40 s budget |
| `seed/` | demo runs in every status with their events, logs and open keys |

## Key invariants

- **One unit of work per event**: the account and the plan's PRO switches are read once; then her
  contact is locked (`lockLiveContact`, `FOR KEY SHARE`), the automations of her open runs and the
  chosen one `FOR KEY SHARE` (D47), the runs `FOR UPDATE`. The run, its key, events, comment log, counts,
  contact changes and the waiting messages commit together — a retried event finds its work done
  (`last_instagram_event_key`, or the comment's logs in the last two month parts).
- **The once rule** (AU22, D13, D65): each way to start has its once key (`buildOnceKey`); a DM already
  sent for (automation, person, key) → `ignored`, named for the way to start (`onceReasonOf`,
  fix-instagram-automation-test-run AR4): `once_per_post` (comment, ad comment, Live, shared post),
  `once_per_story` (story reply, mention, repost), `once_per_day` (keyword DM, starter question, link,
  default reply), `once_per_mention`, `once_per_ad`, `once_per_person`, `once_per_tag_event`. The
  account's "once per person per post" switch off keys by the event's own id.
- **Why nothing started is handed back** (AR4): every `ignored` answer, and a comment logged without
  a run, carries `ignoredReason` (one of `AUTOMATION_RUN_IGNORED_REASONS` — the once rules, the holds
  `run_in_progress`, `contact_excluded`, `opted_out`, `contact_deleted`, `automation_not_live`, the
  comment gates, and the tap / tag / mention cases); the webhook intake stores it as the event's
  `ignored_reason`. `nothing_matched` and a started or moved run carry `null`. The comment log keeps
  its own list: a held comment is logged `once_per_post` (or `run_in_progress`).
- **One open run per automation and person** (AU23, AU37, P100): the open key's insert is the guard; it
  is deleted in the commit that ends the run. An allowed comment (another post, or "every time")
  replaces her open run (`cancelled` · `replaced`, its waiting messages skipped through the port) in the
  same commit (P35); every other start while it is open is `run_in_progress`.
- **Results** (AU25, AU35): `sent` moves the run on; `unknown` is never sent again by itself — the run
  waits for `any` and only her next message or tap sends that step once more; `failed` fails the run;
  `skipped` cancels it with its reason (`window_closed`, `expired`, …) or fails it.
- **The comment log's skip reasons** (fix-instagram-automation-test-run AR3): a public reply skipped with a
  reason of `AUTOMATION_PUBLIC_REPLY_SKIP_REASONS` (every reason a waiting reply can end `skipped`
  with) keeps `skipped` and that reason; a hide the same with `AUTOMATION_HIDE_SKIP_REASONS` and
  `hide_skip_reason` (`chk_automation_comment_logs_hide_skipped`, one-way); an expiry (`expired`,
  `plan_downgrade`, `reply_too_old`) is `expired`; any other skip and every `failed` is `failed` with
  no reason. `plan_limit` (the 7-day expiry behind the month limit) stays `skipped` · `plan_limit` (D22)
  — history only since change-flowdm-no-limits (D21): nothing writes it, and the trace gives it no fix.
- **Reply and hide results whatever the run's state** (AR1, AR2): a `public_reply` / `hide_comment`
  result reaches the comment log for any run that still exists — open, completed, cancelled, failed or
  expired — before the open-run check every other step keeps; a late result writes the log only and
  never moves the run. A `sent` reply writes `public_reply_at` and `public_reply_text` — the text exactly
  as it was sent, which the channel passes with the result (`ChannelMessageResultInput.text`; a reply
  proved sent late carries none, so the column stays empty).
- **A run cancel ends the waiting reply and hide** (fix-comment-log-run-cancel R1, R2): every cancel —
  the bulk ones (her pause `contact_excluded`, her stop `opted_out`, her erase `contact_deleted`, the
  automation delete, the hourly 7-day cancel) through `markRunsCancelled`, and a single run's end
  (`replaced`, one run's `wait_expired`, a step skip that cancels) through `cancelledCommentLogChanges` —
  ends a reply or hide the log still has `waiting`, in the same statement: `skipped` with the cancel's
  reason when the step's skip-reason list has it, `expired` for `wait_expired` / `expired`, unchanged
  otherwise (`unsent`, and `window_closed` for a hide). A step already `sent`, `skipped`, `failed`,
  `expired` or `off` never changes; a late `sent` result still overwrites a `skipped` (AR1). A completed
  run leaves its waiting reply to go out.
- **An automation hide marks the comment hidden** (AR6): a `sent` hide — open run or ended — also calls the
  channel's comment inbox (`ChannelCommentHidePort.recordAutomationHide`, Instagram's comment service, IA1)
  with the run's trigger comment id, in the same commit; a comment not in the inbox changes nothing, and the
  team's unhide (route 178) then works as for any hidden comment.
- **Counts** (AU27, AC-6.22): `runs_started` at the start, a hello tap `taps`, her first text while the
  run waits for the hello's tap `typed_answers` — per hello version — in the event's commit, through
  `AutomationCountService.increment`; they have no key to a run, so they outlive the part drops.
- **A tap that overtakes the hello's result** (P263): a hello tap taken in while the hello's result is
  still pending is kept as the run's `hello_tapped` event (`tap_kept`); the hello's `sent` result takes
  it once — `taps` counted, the run on, no wait and no nudge. A second early tap keeps nothing more.
- **A tap that overtakes the follow ask's result** (fix-loose-ends R5, P264): every follow ask saved is
  counted in `version_numbers.follow_asks`, and a follow tap records the ask it answers in
  `follow_tapped_ask`. A tap on a `running` run at `follow_check` whose ask is not yet tapped is kept
  (`follow_tapped`, `tap_kept`); the ask's `sent` result then saves the follow check at once instead of
  waiting. A tap while the check after her tap is pending, or a second early tap, is `tap_already_kept`;
  with no ask out yet it stays `run_not_waiting`. A new ask after a "not following" check waits for a
  new tap.
- **An email or phone answer that overtakes its question's result** (fix-early-question-answer): when
  no waiting run takes her message and her run is still `running` at `email_collect` / `phone_collect`
  (the ask out or being sent, its result not yet saved), a valid answer is taken at once as the
  waiting path takes it (her contact, `email_received` / `phone_received`, the day count, the log) and
  the ask it answers is kept in `version_numbers.email_answered_ask` / `phone_answered_ask`
  (`answer_kept`); the ask's `sent` result then goes on to the next stage instead of waiting. Invalid
  text is not kept (no ask again for text that may predate the question); a second early message for
  the same ask is not kept; a new ask after a wrong answer starts afresh.
- **An `unknown` result with a kept tap or answer** (fix-loose-ends R5, fix-early-question-answer): a
  button tap or her answer proves its message reached her, so a hello, follow, email or phone result
  `unknown` with her input already kept goes on as `sent` — never a wait for `any` with an input she
  already gave.
- **Her answer at the wait for `any` after an `unknown` question** (fix-unknown-question-reask B6): when the
  run waits for `any` held at `email_collect` / `phone_collect` (that question on), her message is first read
  as the question's answer with the usual check; a valid answer proves the question reached her and is taken as
  the waiting path takes it (her contact, `email_received` / `phone_received`, the day count, the log), and the
  run goes on — the question is not asked again (TB-39). Invalid text keeps the D17 re-ask; the question's late
  `sent` then finds the run past that step and changes nothing.
- **PRO at run time** (AU26, D57): without the plan's switch the email and phone asks are skipped,
  "Reply like a person" works as off, only version 1 is picked.
- **List message versions** (feat-automation-messages AMC7, M-D6): at the run's start each list message
  with 2+ versions draws one (`pickVersions`, plan-gated as above) into `version_numbers.messages["<n>"]`;
  its saved message carries that `version_number`, so a retry sends the same version.
- **`replied` moves on** (AS7, ASC6): a `no_reply` message skipped `replied` (she answered since the
  previous message) counts as that message and goes to the next, or completes the run — never a failure.
- **The hello wait** (AM6): `steps.hello.wait` `human` (30–90 s) or `slow` (5 min) is added to the hello's
  `not_before`; `now` adds nothing.
- **Live scopes** (AMC8): `any_live` matches every Live of the account; `next_live` locks to the first
  Live commented after go-live (`linkNextPost`) and matches nothing after it.
- **One end path** (fix-dm-engine-hardening AU1, F31): `endRun` is the only writer of a run's ended
  status — one locked run, or the bulk ends of the automation delete, the contact erase / pause and
  the hourly expiry — with its event, comment log, open-key delete and the end hook in one commit;
  with `SCALED_SWEEPS_ENABLED` the bulk ends fire the hook too (once per contact). The repository's
  plain `update` refuses an ended status; `automation-run-end-path.global.test.ts` pins the writers.
- **The 7-day expiry** (AU2–AU4, `SCALED_SWEEPS_ENABLED`): a run waiting past `waiting_since_at + 7
  days` by the database's `now()` is ended `wait_expired` — by the every-minute duty (her contact →
  the automation → the run `FOR UPDATE SKIP LOCKED`), or first thing when intake takes in an event of
  hers (the expiry on read, so the event is taken as new). An answer of hers that happened by the
  deadline is honoured: the event being taken in, or one still waiting in the channel's intake
  (`ChannelInboundBacklogPort`, Instagram's stored webhook events), keeps the run waiting.
- **Channel-neutral** (AUC13): no import of an `instagram-*` folder — the account and its rules come from
  `ChannelAccountService.readAutomationRunAccount`, the sending through the port
  (`automation-channel-neutral.policy.unit.test.ts`).

## Lifecycle

`running` (a step's message waits for its channel) ⇄ `waiting` (for her tap, `any`, a follow, an email
or a phone) → `completed` (tags added, D45) · `failed` · `cancelled` (`automation_deleted`,
`wait_expired`, `contact_deleted`, `contact_excluded`, `opted_out`, `expired`, `window_closed`,
`replaced`). Step order: hello → (comments: public reply, then hide, after the first DM is `sent`) → her
tap or any text (a nudge after 60 min when she messaged first) → follow check → follow ask → email →
phone → messages 1–N (`not_before` = its wait) → tags. The follow check asks Meta every run — the
contact's saved answer never skips it (D5) — and its real answer (`following` / `not_following`) is
saved on her contact (`recordContactProfile`, `follow_checked_at` = the result's time) in the
result's unit; a check that could not read the follow saves nothing (fix-instagram-automation-test-run
AR5).

## Events

None on the in-process bus. Run events are rows (`app.automation_run_events`).

## Failure modes

- A database error propagates: the intake retries the event; nothing of it was written.
- A channel without a wired sending port throws (`no sending port wired`).
- A result for a settled message or a run that moved on does nothing — except a public reply's or hide's,
  which still writes the comment log (AR1); an erased contact's result writes nothing.

## Policy constants

`AUTOMATION_RUN_KEEP_DAYS` (90), `AUTOMATION_RUN_PART_DROP_AFTER_DAYS` (98),
`AUTOMATION_RUN_WAIT_MAX_DAYS` (7), `AUTOMATION_RUN_ASK_MAX_COUNT` (3),
`AUTOMATION_PUBLIC_REPLY_CHANCE_PERCENT` (80), `AUTOMATION_TAG_CHAIN_MAX` (3) in
`automation-run.constants.ts` — rationale in [`src/POLICIES.md`](../../../../../POLICIES.md).

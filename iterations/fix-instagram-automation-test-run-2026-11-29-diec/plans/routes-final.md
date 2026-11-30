# meepzo-be API — final routes, sub-domain by sub-domain (fix-instagram-automation-test-run)

**Route review final — 2026-11-29.** Every sub-domain is confirmed (D10–D14). Backend only, so there is no frontend kickoff signal; meepzo-fe reads the changed outputs (RC-1, RC-2, RC-7, RC-8) from `frontend-route-map.md` later.

Started from `feat/instagram-automation` at `8465c3ed`. This is a bug fix from a real test run plus a sweep of the newly
merged code, so the sub-domains change **behaviour, not routes**: 10 routes change behaviour or output, none are added
or removed. Every section is kept; "None" means nothing changes there. Decisions D1–D9: [`decisions.md`](decisions.md).

## File header — legend

Paths are under `/api/v1`. `{x_id}` is a public id. **Gate** is the permission the caller needs. **Idem** `req` means the
`X-Idempotency-Key` header is required. Finding ids come from the brief: `T1`–`T7` (the test run), `N1`–`N10` (the sweep).
Decision ids per sub-domain: `SN` sending and broadcast · `AR` automation run · `WH` webhook · `IA` Instagram account,
comments, conversations and the Meta client · `CT` contact · `K` cross-cutting. Code-change ids add `C` (`SNC1`).

## File header — sub-domains (in build order)

| # | Sub-domain | Folder (`src/domains/app/sub-domains/…`) | Paths | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Instagram sending and broadcast | `instagram-sending/` (+ `instagram-outgoing-message/`), `broadcast/` (+ `broadcast-recipient/`) | `app/automations/{automation_id}/failed-messages/retry`, `app/contacts/{contact_id}/failed-messages/retry` (behaviour) | 2 (RC-9, RC-10) | — | **final (rev 1, confirmed 2026-11-29)** |
| 2 | Automation run | `automation/automation-run/` | — | 0 | 1, 4 (IA1) | **final (rev 1, confirmed 2026-11-29)** |
| 3 | Instagram webhook | `instagram-webhook/` (+ `instagram-webhook-event/`) | `app/social/instagram/webhook-events` | 1 (RC-1) | 1, 2 | **final (rev 1, confirmed 2026-11-29)** |
| 4 | Instagram account, comments, conversations, Meta client | `instagram-account/` (+ `instagram-comment/`, `instagram-mention/`), `instagram-conversation/`, `channel-connection/channel-connection-meta/` | comments list, unhide, conversation release / change, message-access check | 5 (RC-2–RC-6) | 1, 2 | **final (rev 1, confirmed 2026-11-29)** |
| 5 | Contact | `contact/` | `app/contact-tags`, `app/contacts` | 2 (RC-7, RC-8) | 2 | **final (rev 1, confirmed 2026-11-29)** |

Domain total: **10 routes changed, 0 added, 0 removed**: two retries (1), one webhook-event output (3), five comment,
conversation and account behaviours (4), two contact outputs (5).

## File header — code layout and tables without routes

No new table, folder or route file. Two existing tables change in place (sub-domains 2 and 3); each stays where it lives.

| Sub-domain | Table | Lives in | Change |
| --- | --- | --- | --- |
| 2 | `app.automation_comment_logs` | `automation/automation-run/` | `hide_skip_reason` added; `public_reply_skip_reason` widened; `public_reply_text` written |
| 3 | `app.instagram_webhook_events` | `instagram-webhook/instagram-webhook-event/` | `ignored_reason` added (D4) |

## File header — rules for every sub-domain (K)

| # | Rule | Today | After | Decision |
| --- | --- | --- | --- | --- |
| K1 | No bug fix depends on a default-off flag | T2's job id works only with `SEND_FENCE_ENABLED`; a lost first audience add is recovered only with `RESUME_SWEEPS_ENABLED` | the three narrow fixes (T2's id, N10's id, the audience recovery) work whatever the flags say; the subsystems stay behind their flags | D2, D8 |
| K2 | Flag-off tests | `src/tests/setup.ts` turns all 7 hardening flags on; most flags have flag-off unit tests, `RESUME_SWEEPS_ENABLED` has none of its user-visible path | each flag has a flag-off test of its user-visible path; every fix here is tested flag-off **and** flag-on | D8 |
| K3 | Reuse before create | — | the existing helpers: `wakeLaneTurns`, `addMissingInstagramSendFastMessages`, `recordContactProfile`, `recordBroadcastMessageResult`, `recordConversationMessage`, `InstagramCommentRepository.update`; a new helper only where none fits (SN1) | CLAUDE.md |
| K4 | Prove it on the real account | the test run's raw recordings (2026-11-27) | the brief's re-test checklist re-run at production defaults and at `.env.example` | `BRIEF.md:61` |

## File header — connections

```text
WHAT ONE ACTION SETS OFF (same transaction unless marked worker)

  a slow / reply message is saved ──► 1 its idle lane is marked due → the turn ticket          [worker: the lane turn]
  a question is asked again ───────► 1 a fast ticket with a new id                             [worker: the fast send]
  the owner retries ───────────────► 1 asks + 1 → fast tickets + lane turns                    [worker: the retry task]
  a DM is proved sent late ────────► 1 → broadcast recipient · inbox thread · day counts
  a reply / hide result arrives ───► 2 the comment log (any run state) · 4 the comment's hidden state
  a held DM / story event ─────────► 3 ignored_reason on the event
  a skipped event from her ────────► 3 → 1 broadcast reply / tap / chat-open still recorded
  a conversation is released ──────► 4 → 1 the held DMs woken (fast promoted, lanes woken)
  route 154 answers on ────────────► 4 → 1 the lanes' turn tickets
  a profile read / follow check ───► 5 the contact's follow answer
```

---

## 1. Instagram sending and broadcast — final (rev 1, confirmed 2026-11-29)

Code: `app/sub-domains/instagram-sending/` (the lanes, the fast queue, the repair), its nested
`instagram-outgoing-message/` (the message rows, the reopen, the retry, the proved-sent report), and
`app/sub-domains/broadcast/` (+ `broadcast-recipient/`) for the audience build and a message's result.
What it is: every message that is saved or reopened gets woken the moment it is due, never only by the 1-minute repair,
and a message proved sent late reaches everyone that counts it.

### 1.1 Decisions (whole sub-domain)

| # | Decision | Today | After |
| --- | --- | --- | --- |
| SN1 | **T1: wake an idle slow / reply lane when a message is saved** | `addFastTicketAfterCommit` returns for every lane but `fast` (`instagram-outgoing-message.service.ts:371`); an empty lane turn ends with no `next_run_at` (`instagram-send-core.service.ts`), so only the repair's late-lane duty (`lateTurnMilliseconds` 60 s, every minute) wakes it: 7–61 s, at `:00` | after the save's commit, a lane that is **idle** (`ready`, no `next_run_at`, no stop) is marked due at the message's `not_before`, and its turn ticket is added (job ids dedupe). A `sleeping` or `working` lane is left alone: it already has a ticket at its `next_run_at`, and the turn applies the 1.5 s slow gap and the 20 s reply gap. Other option: call `wakeLaneTurns` as it is. It forces sleeping lanes to run now (`instagram-send-lane.repository.ts:154`), so every save adds a turn that only re-checks the pace |
| SN2 | **T2: the re-ask job id, whatever the flag** (D2) | the reopen counter is in the fast job id only when `SEND_FENCE_ENABLED` (`queues/instagram-send-fast.queue.ts:69`); flag off, `asks` goes up only for a *sent* question asked again (`instagram-outgoing-message.repository.ts:390`), so an `unknown` reopen keeps the first ask's id and BullMQ drops it | every reopen adds 1 to `asks` whatever the flag (`asks` is read only to build job ids); the id is `fast-<igm>-r<asks>-<tries>` whenever `asks > 0`. The after-commit add, the fast processor, the slow lane and the repair already pass `reopenCount`, so they all compute the same id. Clearing Meta's old id on reopen stays fenced-only |
| SN3 | **N10: the owner's retry sends at once** | the retry SQL sets `tries = 0` and keeps `asks` (`instagram-outgoing-message.repository.ts:1174`), so the fast id repeats the first try's; the retry task calls only `wakeLanes` (`workers/instagram-retry-failed.processor.ts:53`): fast messages wait for the repair, lanes get no ticket (60–120 s) | the retry adds 1 to `asks` (a new fast id, SN2), then after each piece's commit adds the fast tickets through `addMissingInstagramSendFastMessages` and the lane tickets through `wakeLaneTurns` (its own docstring already names the owner's retry as a caller) |
| SN4 | **N1: a DM proved sent late reaches its broadcast, the inbox and the day counts** | `reportProvedSent` returns when the message has no run (`instagram-outgoing-message.service.ts:1184`), so a broadcast message moved `unknown → sent` adds no `sent` and never saves message 2; `recordConversationMessage` runs only in `saveSendResult` on `sent` (`:1366`), so the inbox thread and `dms_sent` miss it, and the past-days fill cannot rebuild it | the proved-sent path (echo, Meta id, a tap) reports a broadcast message through the existing broadcast result (`recordBroadcastMessageResult`, `sent`; the recipient's `unknown` is accepted as well as `waiting`), and records the conversation message and its day count once. Never twice: the conversation write is keyed by the message, the broadcast result by the recipient's status |
| SN5 | **K1: a lost first audience add is recovered with `RESUME_SWEEPS_ENABLED` off** (D8) | route 75 adds the audience job "quietly" (`app.tasks.ts:272` logs and drops a Redis error); flag off, the resume duty returns at once (`broadcast-audience-resume.processor.ts:91`), so the broadcast stays `sending` with no audience for good | flag off, the resume duty still re-adds the first audience piece of a `sending` broadcast whose audience was never started, after the same wait as flag on. The rest of the resume behaviour (cursors, bulk actions) stays behind the flag |
| SN6 | **T3 leftover: the wrong-email copy** | `invalidEmail` (en, es) says "Use the button below to share your email"; Meta disabled that button on 5 Oct 2026 (fix-meta-unified-login F2) | the copy asks her to type her email again; no button named (be-i18n-message-guard, en first) |
| SN7 | **N7's helper: promote a held fast ticket** | a fast DM refused with `conversation_taken` is moved to `delayed` for 5 min (`instagram-send-core.service.ts:1113`); nothing can bring it forward | one helper here, "wake a contact's held messages": its waiting fast tickets are promoted and its account's lanes get their tickets. Sub-domain 4 calls it on a release (4.1) |

### 1.2 Open questions

None. D2 and D8 decided the flag rules.

### 1.3 Tables and relations

No table change. `app.instagram_outgoing_messages.asks` already exists (`smallint`, `>= 0`); only when it is added to
changes (SN2, SN3). `app.instagram_send_lanes` keeps its shape; SN1 adds one guarded "mark an idle lane due" write.

### 1.4 Permissions

Unchanged. The two retries keep `automation:update` and `contact:update`.

### 1.5 Common to every route

Unchanged. Both retries keep `X-Idempotency-Key` required.

### 1.6 Objects returned

Unchanged.

### 1.7 Routes

| # | Method | Path | Gate | Idem | Change |
| --- | --- | --- | --- | --- | --- |
| RC-9 | POST | `/app/automations/{automation_id}/failed-messages/retry` | `automation:update` | req | behaviour: the retried messages leave at once (SN3) |
| RC-10 | POST | `/app/contacts/{contact_id}/failed-messages/retry` | `contact:update` | req | the same (SN3) |

### 1.8 Request details

Unchanged.

### 1.9 Errors

Unchanged.

### 1.10 Rules worth knowing

- A duplicate ticket is harmless: a ticket only sends what it can claim, and the claim takes a `waiting` row once. So
  a ticket under the old id format, still queued when this ships, does no harm beside a new-format one. Kickoff
  proves this with a test (two tickets, one send).
- SN1 never wakes a lane early. Pacing (the box, the gaps, an error stop) stays the turn's job.
- Every wake is after the commit and never fails the caller: a failed add is logged, and the repair is still the
  safety net (K3).
- `wakeLaneTurns` marks an idle lane due now with SN1's write and adds its turn ticket; it never wakes a sleeping or
  working lane early ([D18](decisions.md)).

### 1.11 Code changes (whole sub-domain)

| # | Change | Decisions |
| --- | --- | --- |
| SNC1 | Lane repository: "mark an idle lane due at a time" (guarded: `ready`, no `next_run_at`, no stop). Outgoing-message service: after the commit of a `slow` / `reply` save, mark the lane due, then add its turn ticket. Tests: a comment start's first DM and public reply leave without the repair; a sleeping lane is not woken | SN1 |
| SNC2 | Fast job id: drop the flag condition; reopen repository: `asks + 1` on every reopen. Tests: the id for a reopened `sent` and a reopened `unknown` row, flag off and on; the after-commit add and the repair compute the same id | SN2 |
| SNC3 | Retry SQL: `asks + 1`; the retry task adds the fast tickets and the lane tickets after each piece. Tests: a retried fast and a retried slow message leave without the repair, flag off and on | SN3 |
| SNC4 | Proved-sent: report a broadcast message's `sent`; record the conversation message and the day count once. Tests: a broadcast message `unknown → sent` by echo adds to `sent` and saves message 2; an automation DM proved late appears in the thread and in `dms_sent`; a second proof changes nothing | SN4 |
| SNC5 | The audience resume: the lost-first-piece recovery runs flag off. Test: a failed first add, flag off, recovered by the duty | SN5 |
| SNC6 | `invalidEmail` copy in `en` then `es` | SN6 |
| SNC7 | "Wake a contact's held messages" helper (promote the waiting fast tickets, the lane tickets) + unit test | SN7 |
| SNC8 | TSDoc `@remarks` on every changed export; `instagram-sending.overview.md` and `instagram-outgoing-message.overview.md` updated | — |

### 1.12 Nested sub-domains

`instagram-outgoing-message/` holds SN2–SN4's row changes. `broadcast-recipient/` takes SN4's result. Neither gets a
section of its own: no table, route or permission changes there.

---

## 2. Automation run — final (rev 1, confirmed 2026-11-29)

Code: `app/sub-domains/automation/automation-run/` (the run engine, the comment logs).
What it is: the engine keeps every fact a result or a hold gives it: the reply that was sent, the hide, the skip
reason, the follow answer, and why a start was held, named for the start type.

### 2.1 Decisions (whole sub-domain)

| # | Decision | Today | After |
| --- | --- | --- | --- |
| AR1 | **T6: a reply's or hide's result is written whatever the run's state** | the result entry returns for a run not `running` / `waiting` (`automation-run.service.ts:672`) before `applyResult` (`:2089`), so a result after the run ended is dropped (C03, C08) | `public_reply` and `hide_comment` results go to the comment log before that check, for any run that still exists (completed, cancelled, failed or expired). Every other step keeps the open-run check |
| AR2 | **T6: the reply's text is saved** | `public_reply_text` is written by no production code, only the seed; the inbox reads it (`instagram-comment.repository.ts:57`) | on `sent`, the comment log gets the reply exactly as it was sent: the sender passes the composed text with the result (the result input gains an optional `text`). Other option: rebuild it from the automation's `public_reply_texts` and the row's wording number, which is wrong if the owner edited the texts after the send |
| AR3 | **N4: a reply skip keeps `skipped` and its reason; a hide skip keeps its reason** | any skip reason outside `duplicate`, `random`, `hour_limit`, `deleted_comment` is stored `failed` with no reason (`replyLogChanges`, `automation-run.constants.ts:190`); the hide has no reason column | the allowed public-reply skip reasons become every reason a waiting reply can be skipped with (the sending reasons a reply can get: plan feature off, contact excluded, opted out, live ended, cancelled by the owner, expired, …; kickoff lists them from the code); a new `hide_skip_reason` with the hide's reasons. A real failure stays `failed` |
| AR4 | **T7: a held start's reason is named for the start type and handed back** | a held start always says `once_per_post` (`:2031`, `:2122`) and the engine returns only `ignored` (`automation-run.types.ts:176`), so the intake has nothing to store | a new list of run-start hold reasons: `once_per_day` (DM keyword), `once_per_story` (story reply), `once_per_post` (comment), plus the other holds (`run_in_progress`, `already_waiting`, `waiting_for_other_email`, `contact_excluded`, …). The handling result gains an `ignored_reason`. The comment log keeps its own list (comments only, still `once_per_post`) |
| AR5 | **T5: the follow answer is saved, and the run still checks live** (D5) | the follow check's answer goes to the run only (`applyFollowCheckResult`); the follow step skips when `contact.is_following_account === true` (`:2231`), which would skip it for good once the value is saved | the follow check's real answer (`following` / `not_following`) is written to the contact through `ContactService.recordContactProfile` in the same unit; a check that could not read the follow writes nothing. The follow step no longer reads the saved value, so it checks Meta every run, as today |
| AR6 | **N2: a hide sent by the automation marks the comment hidden** | the hide step writes only the comment log's `hide_status` / `hidden_at` (`:2623`); `instagram_comments.is_hidden` changes only through routes 177 / 178 | on `hide_comment` `sent`, the comment is also marked hidden, through the comment service's hidden-state write (§ 4, IA1) in the same unit, matched by the run's comment id. A comment not in the inbox (older than 90 days) changes nothing |

### 2.2 Open questions

None. D4 and D5 decided the reason's home and the follow rule.

### 2.3 Tables and relations

`app.automation_comment_logs` (no new relation):

- `public_reply_text`: unchanged shape, now written (AR2).
- `public_reply_skip_reason`: its allowed values widened in a migration (AR3).
- `hide_skip_reason`: **added**, text with its allowed values, set only when `hide_status = skipped` (AR3).

The run engine writes `app.contacts` (AR5) and `app.instagram_comments` (AR6) through their services only.

### 2.4 Permissions

Unchanged. No routes.

### 2.5 Common to every route

None. No routes.

### 2.6 Objects returned

None of its own. The comment inbox (§ 4, RC-2) shows the reply text, the hidden state and the skip reason.

### 2.7 Routes

None.

### 2.8 Request details

None.

### 2.9 Errors

None.

### 2.10 Rules worth knowing

- AR1 never revives a run. A late result writes the log only and never moves the run.
- AR4's reasons are lowercase snake_case without digits and stored as text with a CHECK (be-sql-design-guard), the same
  pattern as the comment log.
- AR6 builds on § 4's IA1 write, so its ROUTE row comes after IA1's.

### 2.11 Code changes (whole sub-domain)

| # | Change | Decisions |
| --- | --- | --- |
| ARC1 | The result entry: apply `public_reply` / `hide_comment` before the open-run check. Test: C03's case, a reply sent after the run completed, fills the log | AR1 |
| ARC2 | The result input's optional `text`; the comment log's `public_reply_text` on `sent`. Test: the text equals the sent reply | AR2 |
| ARC3 | Migration: widen `public_reply_skip_reason`, add `hide_skip_reason` (be-db-migration-maintainer); `replyLogChanges` keeps `skipped` + reason. Tests: each reason stored; a real failure still `failed` | AR3 |
| ARC4 | The run-start hold reasons and `ignored_reason` on the handling result. Tests: DK08 (`once_per_day`), SR08 (`once_per_story`), a comment (`once_per_post`) | AR4 |
| ARC5 | Follow check → contact; drop the saved-value skip. Tests: DK02 (not following → following) saves `true` and its time; a run for a contact saved `true` still checks Meta | AR5 |
| ARC6 | Hide `sent` → the comment's hidden state (through IA1). Test: an automation hide shows `is_hidden: true` | AR6 |
| ARC7 | TSDoc `@remarks`; `automation-run` overview; seeds keep writing valid reasons (be-seed-maintainer) | — |

### 2.12 Nested sub-domains

None.

---

## 3. Instagram webhook — final (rev 1, confirmed 2026-11-29)

Code: `app/sub-domains/instagram-webhook/` (the intake worker) and its nested `instagram-webhook-event/` (the event rows,
route 62). What it is: the event row says why an event started nothing; a skipped event from the person still counts for
her broadcast; a mention whose text Meta did not give is not stored as read.

### 3.1 Decisions (whole sub-domain)

| # | Decision | Today | After |
| --- | --- | --- | --- |
| WH1 | **T7: the event keeps why it started no run** (D4) | a held start ends the event `processed` with no reason (`markProcessed`, `instagram-webhook-event.repository.ts:724`); the worker log only says `handling: ignored`; `skip_reason` (`schema.ts:164`) allows intake reasons only, and `status = skipped` ⇔ reason | the event gains `ignored_reason`, set when the engine hands back a hold (§ 2 AR4) and the status stays `processed`. Allowed values: AR4's run-start hold reasons. `skip_reason` keeps meaning "never processed". A CHECK keeps `ignored_reason` only on `processed` rows |
| WH2 | **RC-1: the webhook-events list shows it** | the serializer gives `skip_reason` only (`instagram-webhook-event.serializer.ts:58`) | each event gains `ignored_reason` (snake_case, null when a run started or nothing matched). No new filter. Other option: an `ignored_reason` filter, which is easy to add later and asked for by no one today |
| WH3 | **N3: a skipped event from her still counts for her broadcast** (D6) | `decideAfterContact` returns at `decision.status === 'skipped'` (`instagram-webhook-intake.processor.ts:1027`), before the tap proof, `recordBroadcastTap`, `recordContactReply` and `handleChatOpened` (`:1047–1064`) | the broadcast block (the tap's `unknown → sent` proof, the tap, the reply, chat-opened) runs before that return when the skip reason is `automation_disabled`, `flood` or `account_disconnected`. It never runs for `erased`, `unsent` or `own_comment`; `edit` and `unsupported` are not replies or taps, so the block's own kind checks pass them by. The run engine is still skipped. Order and once-only are as today: each write is keyed by the recipient |
| WH4 | **N5: a mention without Meta's text is not "read"** | `isTextRead: read !== null` (`:1683`), and the two readers never return `null` (an absent `mentioned_media` / `mentioned_comment` gives an all-null object) | the readers answer `null` when Meta's field is absent (§ 4 IA5), so `is_text_read` is `false` and `text` stays null. The mention's username fallback and the `mention` trigger are unchanged: no username, no contact, as today, and the event keeps `ignored_reason` = null (nothing matched) |

### 3.2 Open questions

None. D4 and D6 decided them.

### 3.3 Tables and relations

`app.instagram_webhook_events` (split by day, no new relation):

- `ignored_reason`: **added**, text with its allowed values, null by default.
- CHECK: `ignored_reason IS NULL OR status = 'processed'`. The migration adds the column and its CHECK on the parent
  table (the parts inherit them); existing rows stay null.

### 3.4 Permissions

Unchanged: route 62 keeps `instagram-webhook-event:read`.

### 3.5 Common to every route

Unchanged.

### 3.6 Objects returned

**Webhook event** (RC-1): adds `ignored_reason` (string or null), beside `status` and `skip_reason`.

### 3.7 Routes

| # | Method | Path | Gate | Idem | Change |
| --- | --- | --- | --- | --- | --- |
| RC-1 | GET | `/app/social/instagram/webhook-events` | `instagram-webhook-event:read` | — | output: `ignored_reason` (WH1, WH2) |

### 3.8 Request details

Unchanged. No new query parameter.

### 3.9 Errors

Unchanged.

### 3.10 Rules worth knowing

- WH1 is additive on the wire: a new nullable field, the same major version (`docs/reference/api/api-versioning.md`).
- WH3 changes no run: the automation switch still stops every automation start. Only broadcast bookkeeping moves.
- The OpenAPI description of route 62 and its multilingual copy name the new field (be-route-schema-doc-guard,
  be-openapi-multilingual).

### 3.11 Code changes (whole sub-domain)

| # | Change | Decisions |
| --- | --- | --- |
| WHC1 | Migration + schema: `ignored_reason` and its two CHECKs (be-schema-generator → be-sql-design-guard → be-db-migration-maintainer → be-rls-tenant-isolation-guard: the table's policies are unchanged) | WH1 |
| WHC2 | `markProcessed` takes the reason; the intake passes the engine's `ignored_reason`. Tests: DK08's second `dk08` → `ignored_reason = once_per_day`; SR08 → `once_per_story` | WH1 |
| WHC3 | Serializer + route 62's schema and OpenAPI copy; the e2e asserts the field | WH2 |
| WHC4 | The broadcast block before the skip return, by the reason list. Tests: automations off → her reply, tap and chat-open recorded, no run started; `erased` / `unsent` → nothing recorded | WH3 |
| WHC5 | `isTextRead` from the reader's `null` (with IA5). Test: Meta's answer without the field → `is_text_read: false` | WH4 |
| WHC6 | TSDoc `@remarks`; `instagram-webhook.overview.md`; the seed's events stay valid (be-seed-maintainer) | — |

### 3.12 Nested sub-domains

`instagram-webhook-event/` holds WH1's column and WH2's output. It gets no section of its own, because its only change
is this one column.

---

## 4. Instagram account, comments, conversations, Meta client — final (rev 1, confirmed 2026-11-29)

Code: `app/sub-domains/instagram-account/` (route 154's message-access check at the folder root; nested
`instagram-comment/` routes 175–179 and `instagram-mention/`), `app/sub-domains/instagram-conversation/` (routes 159,
161 and the upkeep duty), and `app/sub-domains/channel-connection/channel-connection-meta/` (the one Meta client).
What it is: what the owner sees and does in the inbox matches what happened on Instagram, held DMs go as soon as
their hold ends, and every Meta answer the code reads is checked against Meta's real shape.

### 4.1 Decisions (whole sub-domain)

| # | Decision | Today | After |
| --- | --- | --- | --- |
| IA1 | **N2: the comment service records an automation's hide** | `instagram_comments.is_hidden` is written only by routes 177 / 178 (`instagram-comment.service.ts:279`, `:302`); route 178 checks `isAlreadyDone: !comment.is_hidden` (`:300`), so for an automation-hidden comment it answers `changed: false` and never calls Meta | a new write on the comment service, "the automation hid this comment": by channel account + Meta's comment id it sets `is_hidden` and `hidden_at`, in the caller's unit (§ 2 AR6). A comment not in the inbox (gone after 90 days, or never stored) changes nothing. Route 178 then unhides it on Meta as for any hidden comment |
| IA2 | **N7: a released conversation wakes the held DMs** | route 161 release (`instagram-conversation.service.ts:555`), route 159 unassign / close (`:425`) and the 24-hour idle release (`instagram-conversation-upkeep.repository.ts:76` via `workers/instagram-conversation-upkeep.processor.ts`) clear `taken_by` and wake nothing; a fast DM refused with `conversation_taken` waits its 5-min delay, slow / broadcast ones wait for the repair | after each release's commit, the contact's held messages are woken through § 1 SN7 (fast tickets promoted, the account's lanes woken). It never fails the route: a failed wake is logged and the delay or the repair still sends them |
| IA3 | **N8: route 154 answering `on` starts the lanes' turn** | `endLaneStops` + `wakeLanes` (rows only, `instagram-account-message-access.service.ts:290`); the slow / reply / broadcast lanes wait 60–120 s for the repair | `wakeLaneTurns` with the account's public id the route already holds (the lane port's `Pick` gains it), so the tickets are added after the commit. The fast lane keeps its intended 5-minute spread |
| IA4 | **T4: our app is found in Meta's subscription answer** | `meta-graph.client.ts:1234` matches `entry.id`; Meta's `GET /{ig_user_id}/subscribed_apps` entries carry `app_id` (the test run: `{"data":[{"app_id":"…","subscribed_fields":[…6 fields]}]}`), so nothing matches → "all 6 missing", the `webhook_subscription_lost` alarm and a `POST subscribed_apps` every 10 min | match `entry.app_id`, then `entry.id` as a fallback (`readAnswerId` for both). A unit test with the exact answer from the test run, and the contract test's fixture updated to Meta's shape |
| IA5 | **N5: the mention readers say when Meta gave nothing** | `readInstagramMentionedMedia` (`meta-graph.client.ts:1006`) and `readInstagramMentionedComment` (`:1043`) answer an all-null object when `mentioned_media` / `mentioned_comment` is absent | both answer `null` when the field is absent, so the intake stores `is_text_read: false` (§ 3 WH4) |
| IA6 | **N6: every Meta reader the code relies on has a fixture of Meta's real answer** | no contract fixture for `listInstagramMediaComments` (`:630`), `readInstagramCommentTime` (`:707`), `readInstagramComment` (`hidden`, `:747`), `listInstagramLiveMedia` (`:1354`), `probeInstagramMessageAccess` (code 200 / 10 + 2534077, `:1753`), `readMetaAdInstagramMediaId` (`creative.effective_instagram_media_id`, `:2352`); the insight readers use fixtures their own authors wrote | each reader gets a contract fixture copied from Meta's current documentation (cited with its page and date in the fixture), plus the subscription answer of IA4. Where Meta's docs do not show a field the code reads (for example whether `mentioned_comment` returns `username`), the fixture and the reader's TSDoc say **unverified**, and the re-test on the real account (K4) settles it |

### 4.2 Open questions

None. IA6's "unverified" fields are settled by the real-account re-test, not by a question.

### 4.3 Tables and relations

No table change. `app.instagram_comments` (`is_hidden`, `hidden_at`) and `app.instagram_mentions` (`is_text_read`) are
written as they are.

### 4.4 Permissions

Unchanged: comments `instagram-account:read` / `instagram-comment:manage`; conversations `contact:update`; route 154
`instagram-account:manage`.

### 4.5 Common to every route

Unchanged.

### 4.6 Objects returned

**Comment** (RC-2): `is_hidden` is true for an automation-hidden comment, and the automation reply's `text`, status and
skip reason are filled (from § 2). Shape unchanged.

### 4.7 Routes

| # | Method | Path | Gate | Idem | Change |
| --- | --- | --- | --- | --- | --- |
| RC-2 | GET | `/app/social/instagram/accounts/{channel_account_id}/comments` | `instagram-account:read` | — | output values (IA1, § 2) |
| RC-3 | POST | `/app/social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/unhide` | `instagram-comment:manage` | — | behaviour: unhides an automation-hidden comment (IA1) |
| RC-4 | POST | `/app/social/instagram/conversations/{instagram_conversation_id}/release` | `contact:update` | — | behaviour: wakes the held DMs (IA2) |
| RC-5 | PATCH | `/app/social/instagram/conversations/{instagram_conversation_id}` | `contact:update` | — | behaviour: unassign / close wakes the held DMs (IA2) |
| RC-6 | POST | `/app/social/instagram/accounts/{channel_account_id}/message-access-checks` | `instagram-account:manage` | — | behaviour: an `on` answer starts the lanes' turn (IA3) |

### 4.8 Request details

Unchanged.

### 4.9 Errors

Unchanged.

### 4.10 Rules worth knowing

- IA2's wake is after the commit and outside the route's answer: the route answers as today, and a lost wake costs only
  time.
- IA4 changes the subscription check only. It still re-subscribes when a field is really missing.
- IA6 adds no network call to the tests: fixtures are nock answers (`src/tests/contract/`, be-contract-test-maintainer).

### 4.11 Code changes (whole sub-domain)

| # | Change | Decisions |
| --- | --- | --- |
| IAC1 | Comment service + repository: "the automation hid this comment" by Meta's id. Tests: the write; then route 178 calls Meta and answers `changed: true` | IA1 |
| IAC2 | The three releases call SN7 after their commit. Tests: a fast DM held by `conversation_taken` leaves within its lane's time after route 161, after a `PATCH` close and after the idle release | IA2 |
| IAC3 | Route 154's `on` path uses `wakeLaneTurns`. Test: a slow lane's ticket is added at once | IA3 |
| IAC4 | Subscription match on `app_id`; unit test with the test run's answer; contract fixture | IA4 |
| IAC5 | Mention readers answer `null` without the field; unit tests | IA5 |
| IAC6 | Contract fixtures for the six readers and the insight readers, each citing Meta's page and date; "unverified" marked where Meta does not document it | IA6 |
| IAC7 | TSDoc `@remarks`; the `instagram-comment`, `instagram-conversation` and `channel-connection` overviews; route schemas' descriptions where behaviour changed (RC-3–RC-6) | — |

### 4.12 Nested sub-domains

`instagram-comment/` (IA1, RC-2, RC-3) and `instagram-mention/` (IA5's effect) change behaviour only. They get no
separate section: no table, permission or route shape changes.

---

## 5. Contact — final (rev 1, confirmed 2026-11-29)

Code: `app/sub-domains/contact/` (routes 18–23, the tag counts and their deltas), plus the profile-read worker that
writes a contact's profile (`instagram-webhook/workers/instagram-contact-profile-read.processor.ts`).
What it is: the contact list's follow column and filter show Meta's last answer, and tag counts are current the moment a
tag changes.

### 5.1 Decisions (whole sub-domain)

| # | Decision | Today | After |
| --- | --- | --- | --- |
| CT1 | **T5: the profile read saves the follow answer** (D5) | `toContactProfile` (`instagram-contact-profile-read.processor.ts:64`) passes username, name, picture and follower count, and drops `isUserFollowingBusiness`; `ContactService.recordContactProfile` already writes `is_following_account` + `follow_checked_at` when given `isFollowingAccount` (`contact.service.ts`) | the mapper passes `isFollowingAccount` when Meta said `true` / `false`; `null` (Meta did not say) passes nothing, so a known answer is never blanked. The follow check's write is § 2 AR5; both go through the same service write |
| CT2 | **RC-8: the contact list's follow column and filter work** | `is_following_account` is null on every contact, so `is_following_account=true/false` matches nobody | no code change on the route: the values arrive (CT1, AR5); the e2e proves the filter on a contact checked `true` and one checked `false`. A never-checked contact still matches neither (as documented) |
| CT3 | **N9: tag counts include the deltas not yet folded** (D7) | with `BILLING_PERIOD_COUNTERS_ENABLED` on, a tag change only appends to `contact_tag_count_deltas`; `listTagCounts` (`contact.repository.ts:1101`) reads `contact_tag_counts` alone, so route 22 lags the 1-minute fold and misses a new tag | `listTagCounts` adds each tag's pending deltas (the sum of `change`) to its folded count, includes a tag that has only deltas, and leaves out a tag whose total is 0; same order (most first, then A → Z) and limit. Flag off there are no deltas, so the read gives today's answer. The `(organization_id, channel_account_id)` index on the deltas serves it |

### 5.2 Open questions

None. D5 and D7 decided them.

### 5.3 Tables and relations

No table change. `app.contacts` (`is_following_account`, `follow_checked_at`; their CHECK "both or neither" already
holds) and `app.contact_tag_count_deltas` are read or written as they are.

### 5.4 Permissions

Unchanged: `contact:read` on both routes.

### 5.5 Common to every route

Unchanged.

### 5.6 Objects returned

**Contact** (RC-8): `is_following_account` and `follow_checked_at` now carry values. **Tag with count** (RC-7): `contact_count`
is current. Shapes unchanged.

### 5.7 Routes

| # | Method | Path | Gate | Idem | Change |
| --- | --- | --- | --- | --- | --- |
| RC-7 | GET | `/app/contact-tags` | `contact:read` | — | output: current counts, new tags shown (CT3) |
| RC-8 | GET | `/app/contacts` | `contact:read` | — | output values and the `is_following_account` filter (CT1, CT2) |

### 5.8 Request details

Unchanged.

### 5.9 Errors

Unchanged.

### 5.10 Rules worth knowing

- CT3 only reads. The fold still owns `contact_tag_counts`. The read takes the counts and the pending deltas in one
  statement (one snapshot), and the fold moves a delta into its count in one transaction (`DELETE … RETURNING`,
  hardening K11), so a read sees each change exactly once, before or after the fold. Kickoff proves it with a test.
- CT1 never overwrites a known answer with "unknown".

### 5.11 Code changes (whole sub-domain)

| # | Change | Decisions |
| --- | --- | --- |
| CTC1 | `toContactProfile` passes `isFollowingAccount`. Tests: `true`, `false`, and Meta saying nothing (unchanged) | CT1 |
| CTC2 | Contact e2e: the `is_following_account` filter on checked contacts | CT2 |
| CTC3 | `listTagCounts` with pending deltas. Tests: a tag added and not yet folded is listed with its count, flag on; a removal not yet folded lowers it; flag off gives today's answer; a read during a fold counts each change once | CT3 |
| CTC4 | TSDoc `@remarks`; `contact.overview.md` | — |

### 5.12 Nested sub-domains

None changed.

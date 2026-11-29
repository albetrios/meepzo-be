# Brief — Fix what the 2026-11-27 real Instagram test run found, and the same kinds of bugs in the newly merged code

<!-- Source: the real test run on 2026-11-27 (local Meepzo, the real Instagram account, 25 cases:
P00, C01–C08, DK01–DK08, SR01–SR08; raw recordings in raw/<case>-<time>/), re-verified on 2026-11-29 against
feat/instagram-automation at 8465c3ed (203 commits newer than the run's 2909391), plus two read-only sweeps of
those 203 commits for the same bug classes. Backend only. Every finding names the code that causes it;
"confirmed" = traced end to end in code, "plausible" = the code path is real but its trigger is not proven. -->

## What changes

No screen changes. Instagram automations and the inbox behave as the plan already says, in four groups.

### A. The test-run findings still open on the latest code

| # | Problem (test run) | Latest-code status | Cause on 8465c3ed |
| --- | --- | --- | --- |
| T1 | Comment start: the first DM and the public reply wait for the `:00` repair (7–36 s, 59–61 s) | **open** | `instagram-outgoing-message.service.ts:371` `addFastTicketAfterCommit` returns for every lane but `fast`; an empty `slow` / `reply` lane turn ends with `next_run_at = null`, so only the 1-minute repair (`lateTurnMilliseconds: 60_000`) wakes it. `InstagramSendLaneService.wakeLaneTurns` (`instagram-send-lane.service.ts:198`) exists and is never called on save. |
| T2 | Every re-ask waits 60–120 s | **fixed only with `SEND_FENCE_ENABLED=true`** (schema default `false`) | `queues/instagram-send-fast.queue.ts:69` adds the reopen count to the job id only under the flag; with it off, `fast-<igm>-0` collides with the first ask's completed job (kept 7 days) and BullMQ drops the add. **Decision (user, 2026-11-29): fix it without the flag.** |
| T3 | Email / phone quick reply refused (400, subcode 2534015) | **fixed** (fix-meta-unified-login F2: plain text since Meta disabled them on 5 Oct 2026) | Leftover: `invalidEmail` copy (`src/shared/locales/en/common.json:80`, `es`) still says "Use the button below to share your email" — there is no button. |
| T4 | False "webhook subscription lost" every 10 min | **open** | `meta-graph.client.ts:1234` matches `entry.id`; Meta's `subscribed_apps` entries carry `app_id`. |
| T5 | Contact follow status never saved | **open** | `instagram-contact-profile-read.processor.ts:64` `toContactProfile` drops `isUserFollowingBusiness`; the follow check (`instagram-fast-lane.service.ts`) → `applyFollowCheckResult` never writes the contact. `contact.service.ts` already writes both columns when `isFollowingAccount` is passed. |
| T6 | Comment log misses the public reply when the run ended first | **open, and wider** | `automation-run.service.ts:672` returns for a run not `running` / `waiting` before `applyResult`, so a late `public_reply` / `hide_comment` result is dropped. Also: `automation_comment_logs.public_reply_text` is written by no production code (seed only), and the new inbox reads it (`instagram-comment.repository.ts:57`) → the inbox never shows the reply text. |
| T7 | Reason for an ignored DM / story reply not saved | **open** | `automation-run.service.ts:2031`, `:2122` answer `once_per_post` for every start type; the webhook event's `skip_reason` CHECK (`instagram-webhook-event.schema.ts:164`) has no run-level reason; a held run ends the event `processed` with `handling: ignored`. |

### B. The same kinds of bugs in the newly merged code (sweep of 29093918..8465c3ed)

| # | Problem | Confidence | Cause |
| --- | --- | --- | --- |
| N1 | A DM first saved `unknown`, later proved `sent` (echo / Meta id), never reaches its broadcast (no `sent` count, message 2 never saved), the team inbox thread or `dms_sent` (analytics, insights "DMs started from this post") | confirmed | `instagram-outgoing-message.service.ts:1184` `reportProvedSent` returns when `automation_run_id` is null; `recordConversationMessage` is called only from `saveSendResult` on `sent` (`:1366`); the past-days fill rebuilds from conversation messages, so it cannot repair it. |
| N2 | A comment hidden by an automation shows as visible in the comment inbox, and unhide answers `changed: false` without calling Meta | confirmed | the hide step writes only `automation_comment_logs.hide_status` / `hidden_at`; `instagram_comments.is_hidden` is written only by routes 177 / 178 (`instagram-comment.service.ts:279`, `:302`); unhide checks `!comment.is_hidden`. |
| N3 | A skipped webhook event (automations switched off → `automation_disabled`, or `flood`) drops broadcast bookkeeping: her reply sets no `replied_at` / `replies`, a tap is not counted, a "when her chat opens" broadcast never picks her up | confirmed (code); **product decision** whether the automation switch should gate broadcasts | `instagram-webhook-intake.processor.ts:1027` returns on `decision.status === 'skipped'` before `recordBroadcastTap` / `recordContactReply` / `handleChatOpened` (`:1047–1064`). |
| N4 | A public reply skipped for any reason outside `duplicate`, `random`, `hour_limit`, `deleted_comment` (e.g. `plan_feature_off`, `contact_excluded`, `opted_out`, `cancelled_by_owner`) is stored `failed` with no reason; a hide skip keeps no reason at all | confirmed (code) | `automation-run.service.ts` `replyLogChanges` + `AUTOMATION_PUBLIC_REPLY_SKIP_REASONS` (`automation-run.constants.ts:190`); no `hide_skip_reason` column. |
| N5 | A mention whose Meta answer lacks `mentioned_media` / `mentioned_comment` is stored `is_text_read: true` with `text: null`; no contact is linked and the `mention` automation never starts, with no reason kept | confirmed (code); trigger unverified against Meta | `readInstagramMentionedMedia` / `readInstagramMentionedComment` (`meta-graph.client.ts`) answer an all-null object, never `null`; `instagram-webhook-intake.processor.ts:1683` `isTextRead: read !== null`. Unverified: whether Meta's `mentioned_comment` returns `username` at all. |
| N6 | Meta Graph readers whose answer shape no contract fixture covers: `listInstagramMediaComments`, `readInstagramCommentTime`, `readInstagramComment` (`hidden`), `listInstagramLiveMedia`, `probeInstagramMessageAccess` (code 200 / 10 + 2534077), `readMetaAdInstagramMediaId`; insight readers tested only with self-written fixtures | untested shape | T4 is exactly this class — a field name never checked against a real answer. |

### C. Queue, wake and flag sweep (29093918..8465c3ed)

No new job-id collision in the new code (insight snapshot, analytics fill, inbound file copy, resume, bulk and audience pieces, missed-comment windows, token-check and lane-turn ids are all bucketed, cursor-keyed or only increasing). Four places where work is saved but nothing wakes the sender:

| # | Problem | Confidence | Cause |
| --- | --- | --- | --- |
| N7 | Releasing a taken conversation (route 161, route 159 unassign / close, the 24-hour idle release) wakes no sender: a fast DM refused with `conversation_taken` sits `delayed` up to 5 min after the release; slow / broadcast DMs wait for the repair | confirmed | `instagram-conversation.service.ts:555`, `:425`, `instagram-conversation-upkeep.repository.ts:76` clear `taken_by` and enqueue nothing; `instagram-send-core.service.ts:1113` delays the ticket by `INSTAGRAM_CONVERSATION_HOLD_RETRY_MILLISECONDS`; the repair counts a `delayed` ticket as present. |
| N8 | Route 154 "check message access" answering `on` ends the lane stops but the slow / reply / broadcast lanes wait 60–120 s for the repair | confirmed | `instagram-account-message-access.service.ts:290` calls `endLaneStops` + `wakeLanes` (rows only), never `wakeLaneTurns`. |
| N9 | With `BILLING_PERIOD_COUNTERS_ENABLED=true`, route 22's tag counts lag every tag change, and a brand-new tag is missing, until the 1-minute fold | confirmed | `contact.repository.ts:1029` appends to `contact_tag_count_deltas`; `listTagCounts` (`:1101`) reads `contact_tag_counts` alone. |
| N10 | The owner's retry (routes 26 / 37) waits 60–120 s, and its fast job id repeats the first try's | confirmed | `instagram-outgoing-message.repository.ts:1174` sets `tries = 0` and leaves `asks`; `instagram-retry-failed.processor.ts:53` only calls `wakeLanes`, though `wakeLaneTurns`' own docstring names the owner's retry as its caller. |

**Fixes behind default-off flags.** Every DM-engine hardening flag defaults to `false` in `env-schema.ts:347–400`, while `.env.example` (`:1100–1112`) and `src/tests/setup.ts:59–65` set it `true`. So the suite proves the ON path, and production keeps the old behaviour until each flag is turned on:

| Flag | User-visible fix it gates | Flag-off tests |
| --- | --- | --- |
| `SEND_FENCE_ENABLED` | T2's reopen job id; the duplicate-send nets | yes |
| `RESUME_SWEEPS_ENABLED` | resuming broadcasts and bulk actions — **flag off, a Redis blip on route 75's first audience add leaves the broadcast `sending` with `audience_built_at` null for good** (`app.tasks.ts:272` drops it; `broadcast-audience-resume.processor.ts:91` returns) | no test of that loss |
| `BILLING_PERIOD_COUNTERS_ENABLED` | billing-period quota, delta counters (N9 is its downside) | yes |
| `SCALED_SWEEPS_ENABLED` | budgeted expiry, due-date comment sweep, webhook hygiene | yes |
| `FAIR_SENDING_ENABLED` | per-conversation intake, jittered backoff | yes |
| `META_CALLBACK_VERIFY_ENABLED` | verify before revoke | yes |
| `BACKLOG_ALERTS_ENABLED` | canary and age alerts | yes |

**Decision (user, 2026-11-29): a bug fix must not depend on a flag that is off by default.** For T2 this means the reopen-count job id is used always. For the rest, planning decides, flag by flag, which narrow fix leaves the flag (proposed: T2's job id, N10's retry id, and the broadcast-audience loss under `RESUME_SWEEPS_ENABLED`). The hardening iteration kept the subsystems themselves behind flags on purpose (an incompatible settings release with a rollback runbook), so they stay behind flags.

### D. Prove it on the real account

Re-run the test-run cases that proved each finding (the re-test checklist below) with the flags at their
production defaults **and** at the `.env.example` values.

## Why

The real test run showed the person waiting 1–2 minutes for a re-ask and 20–60 s for a comment's first DM,
the owner seeing an error alarm every 10 minutes that is false, and the owner's logs and filters missing
facts the engine already had. The sweep shows the same patterns in the newly merged inbox, broadcast,
mention and insights code: work saved but woken only by a repair, a fix live only behind a flag that is off
by default, a Meta answer read by a field name nobody checked, and bookkeeping dropped by an unrelated
status guard.

## Affected screens, entities and routes

- Screens: none (the frontend already reads every field this fills).
- Entities: `instagram_outgoing_messages`, `automation_comment_logs`, `contacts`, `instagram_webhook_events`, `automation_runs`, `instagram_comments`, `instagram_mentions`, `broadcast_recipients`, `broadcasts`, `instagram_conversations`, `contact_tag_counts` / `contact_tag_count_deltas`, the conversation messages and day counts.
- Routes: none new. Route 178 (unhide) behaves correctly once N2 is fixed; routes 182–187 (insights) and the inbox comment routes show correct data.

## Rules

- **Reuse before create:** T1, N7, N8 and N10 reuse `wakeLaneTurns` (N10 also `addMissingInstagramSendFastMessages`); T5 reuses `recordContactProfile` / `toContactProfileValues`; N1 reuses `recordBroadcastMessageResult` and `recordConversationMessage`; N2 reuses `InstagramCommentRepository.update`.
- **T2 without a flag:** the reopen-count job id is used whatever `SEND_FENCE_ENABLED` says, by the after-commit add **and** the repair, so both compute the same id (a mismatch would let the repair add a second ticket).
- **T1 keeps the lanes' pacing:** a slow / reply message leaves at its planned time (`not_before`, the slow lane's 1.5 s gap, the reply lane's 20 s "Reply like a person" gap), never later than that, and never waiting for the next `:00`. "≤ 3 s" holds only where no gap applies.
- **T6 / N2 / N4:** a reply's or hide's result is written by comment id whatever the run's status.
- **T7 / N4:** a reason names the real case (`once_per_day` for a DM keyword, `once_per_story` for a story reply, `once_per_post` for a comment); a widened reason list changes its CHECK in a migration.
- **T5:** a follow answer written to the contact must not let a stale "following" skip a later follow ask without a fresh check (`automation-run.service.ts` reads `contact.is_following_account`) — the freshness rule is a planning decision.
- **Every env flag this touches** keeps its static production-safe default; a bug fix must not depend on a flag that is off by default (the user's rule from T2), and tests cover the flag-off path.

## Acceptance criteria

- [ ] T1: C01 and C03 re-run — the first DM leaves at its planned time (≤ 3 s after the comment when no gap applies); the public reply leaves at its planned time; no send clusters at `:00`.
- [ ] T2: DK05, C02, SR02 re-run with `SEND_FENCE_ENABLED=false` **and** `true` — each re-ask ≤ 3 s after it is ready; in Redis the re-ask is a new job id added at reopen time; a unit test pins the id for a reopened row with the flag off.
- [ ] T3: the `invalidEmail` copy no longer mentions a button (en and es).
- [ ] T4: two 10-minute checks show no `webhook_subscription_lost` and no `POST subscribed_apps`; a unit test uses Meta's exact `subscribed_apps` answer.
- [ ] T5: DK02 re-run — the contact ends with `is_following_account = true` and `follow_checked_at` = the last read; the profile read also saves it.
- [ ] T6: the C03 repro — the comment log has `public_reply_text` and `public_reply_at` though the run is `completed`; the inbox shows the reply text.
- [ ] T7: DK08, SR08 — the ignored event keeps a visible reason named by start type.
- [ ] N1: a broadcast message proved `sent` after `unknown` adds to the broadcast's `sent`, saves message 2, appears in the inbox thread and in `dms_sent`.
- [ ] N2: an automation-hidden comment shows `is_hidden: true` and route 178 unhides it on Meta.
- [ ] N3: per the product decision, a broadcast reply / tap / chat-open is counted while automations are switched off.
- [ ] N4: each public-reply skip keeps `skipped` with its reason; a hide skip keeps its reason.
- [ ] N5: a mention without the field is stored `is_text_read: false`.
- [ ] N7: after a conversation release the held DM leaves within its lane's normal time, not 5 min / the next repair.
- [ ] N8: after route 154 answers `on`, the slow / reply / broadcast lanes take their next turn at once.
- [ ] N9: route 22 shows a tag change and a new tag at once with `BILLING_PERIOD_COUNTERS_ENABLED` on and off.
- [ ] N10: an owner's retry leaves at once on every lane; its fast job id differs from the first try's.
- [ ] Flags: every fix this iteration lands works with every hardening flag at its schema default (`false`), and a test runs each one flag-off.
- [ ] N6: each listed reader has a contract fixture of Meta's real answer shape (the shapes cited from Meta's docs with their date; any shape not confirmed is marked unverified).
- [ ] `pnpm ci:local` green; `pnpm test:rls-role` green for the touched domains.

## Out of scope

- The product questions from the test run (wrong-email wording, a [Skip] button, confirming `stop`, `stop` cancelling a waiting public reply, the 7-day open run, re-asking email / phone next day, "we can't see your follow yet") — listed for the owner, not built.
- Turning `SEND_FENCE_ENABLED` or any other hardening flag on in production (a release decision).
- `main`'s four commits not on this branch (clinic-code removal, unrelated).
- The small notes (empty `template` card, `trigger_instagram_media_id` on story runs, the `comment_reply` step name, Stripe test-key log noise).
